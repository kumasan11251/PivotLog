import { ja } from '../i18n/messages';
import AsyncStorage from '@react-native-async-storage/async-storage';
/**
 * 写真を選ぶ・縮める・端末に置く・クラウドと同期する
 * 日記の「今日の1枚」（album: diary）と、叶えたいことの表紙（album: noteCover）で共通に使う
 *
 * - 端末が正の置き場所。クラウド（Firebase Storage）には、端末に置いたあとで上げる
 * - 上げられなかったら同期キュー（uploadDiaryPhoto）で再送。消せなかったら deleteDiaryPhoto で再送
 * - 別の端末では、端末に無ければクラウドから落として置く（小さい版は端末で作り直す）
 * - 縮めるときに作り直すので、位置情報などの撮影データ（EXIF）は残らない
 */
import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Directory, File, Paths } from 'expo-file-system';
import { getStorage, ref, putFile, writeToFile, deleteObject } from '@react-native-firebase/storage';
import { getCurrentUser } from './firebase/auth';
import { enqueueChanges, sendQueued } from '../utils/syncQueue';
import {
  DIARY_PHOTO_MAX_EDGE,
  DIARY_PHOTO_QUALITY,
  DIARY_PHOTO_THUMB_EDGE,
  type DiaryPhoto,
} from '../types/diaryPhoto';

export type DiaryPhotoSource = 'library' | 'camera';

/** 写真の置き場所の種類。diary: 日記の今日の1枚 / noteCover: 叶えたいことの表紙 */
export type PhotoAlbum = 'diary' | 'noteCover';

/** 端末のフォルダ名（documentDirectory の下）と、Storage のフォルダ名（users/{uid}/ の下） */
const ALBUMS: Record<PhotoAlbum, { dir: string; storage: string }> = {
  diary: { dir: 'diary-photos', storage: 'diaryPhotos' },
  noteCover: { dir: 'note-covers', storage: 'noteCovers' },
};

const photoFolder = (album: PhotoAlbum, uid?: string) =>
  new Directory(Paths.document, ALBUMS[album].dir, uid ? `user-${encodeURIComponent(uid)}` : 'guest');

// UID 別のキャッシュか再送待ちに記録された写真だけ旧共有フォルダから移す。
const migrated = new Set<string>();
const migratePhotos = async (uid: string): Promise<void> => {
  if (migrated.has(uid)) return;
  const keys = [`@pivot_log_cache_${uid}_diaries`, `@pivot_log_notes_cache_${uid}`, `@pivot_log_sync_queue_${uid}`];
  const [diaries, notes, queue] = await Promise.all(keys.map(async key => JSON.parse(await AsyncStorage.getItem(key) ?? 'null')));
  const move = (album: PhotoAlbum, id?: string) => {
    if (!id || !/^[a-z0-9]{8,40}$/.test(id)) return;
    for (const suffix of ['.jpg', '_thumb.jpg']) {
      const file = new File(Paths.document, ALBUMS[album].dir, id + suffix);
      if (!file.exists) continue;
      const folder = photoFolder(album, uid);
      if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
      const target = new File(folder, id + suffix);
      if (!target.exists) file.move(target);
    }
  };
  for (const entry of diaries ?? []) move('diary', entry.photo?.id);
  for (const note of Object.values<{ cover?: DiaryPhoto }>(notes ?? {})) move('noteCover', note.cover?.id);
  for (const op of queue ?? []) {
    if (op.type === 'uploadDiaryPhoto' || op.type === 'deleteDiaryPhoto') {
      move(op.data?.album === 'noteCover' ? 'noteCover' : 'diary', op.targetId);
    }
  }
  migrated.add(uid);
};

const getPhotoDir = (album: PhotoAlbum): Directory => {
  const dir = photoFolder(album, getCurrentUser()?.uid);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};

const getPhotoFile = (album: PhotoAlbum, photoId: string, thumb = false): File =>
  new File(getPhotoDir(album), thumb ? `${photoId}_thumb.jpg` : `${photoId}.jpg`);

const getStoragePath = (album: PhotoAlbum, uid: string, photoId: string) =>
  `users/${uid}/${ALBUMS[album].storage}/${photoId}.jpg`;

// RNFB の putFile / writeToFile は file:// の付かない端末のパスを受け取る
const toNativePath = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

const createPhotoId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** 長辺を maxEdge に収める（小さい写真は大きくしない） */
const resizeAction = (width: number, height: number, maxEdge: number) => {
  if (Math.max(width, height) <= maxEdge) return null;
  return width >= height ? { width: maxEdge } : { height: maxEdge };
};

const renderJpeg = async (uri: string, width: number, height: number, maxEdge: number, compress: number) => {
  const context = ImageManipulator.manipulate(uri);
  const resize = resizeAction(width, height, maxEdge);
  if (resize) context.resize(resize);
  const image = await context.renderAsync();
  return image.saveAsync({ compress, format: SaveFormat.JPEG });
};

const moveInto = (fromUri: string, to: File) => {
  if (to.exists) to.delete();
  new File(fromUri).move(to);
};

/** 選んだ・撮った写真を縮めて端末に置き、参照を返す */
const storeLocally = async (
  asset: { uri: string; width: number; height: number },
  album: PhotoAlbum
): Promise<DiaryPhoto> => {
  const owner = getCurrentUser()?.uid;
  const id = createPhotoId();
  const full = await renderJpeg(asset.uri, asset.width, asset.height, DIARY_PHOTO_MAX_EDGE, DIARY_PHOTO_QUALITY);
  const thumb = await renderJpeg(full.uri, full.width, full.height, DIARY_PHOTO_THUMB_EDGE, 0.8);
  if (owner !== getCurrentUser()?.uid) throw new Error('Account changed');
  moveInto(full.uri, getPhotoFile(album, id));
  moveInto(thumb.uri, getPhotoFile(album, id, true));
  return { id, width: full.width, height: full.height, updatedAt: new Date().toISOString() };
};

type PhotoTranslator = (key: keyof typeof ja) => string;
const japanese: PhotoTranslator = key => ja[key];

const showPermissionAlert = (t: PhotoTranslator) => {
  Alert.alert(
    t('cameraUnavailable'),
    t('enableCamera'),
    [
      { text: t('cancel'), style: 'cancel' },
      { text: t('openSettings'), onPress: () => { void Linking.openSettings(); } },
    ]
  );
};

/**
 * 写真を選ぶ（または撮る）→ 縮めて端末に置く。やめたら null
 * ライブラリは PHPicker / Photo Picker なので許可は求めない。カメラだけ許可を求める
 */
export const pickDiaryPhoto = async (
  source: DiaryPhotoSource,
  album: PhotoAlbum = 'diary',
  t: PhotoTranslator = japanese
): Promise<DiaryPhoto | null> => {
  const owner = getCurrentUser()?.uid;
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 1,
    exif: false,
  };
  let result: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      showPermissionAlert(t);
      return null;
    }
    result = await ImagePicker.launchCameraAsync(options);
  } else {
    result = await ImagePicker.launchImageLibraryAsync(options);
  }
  const asset = result.canceled ? null : result.assets[0];
  if (!asset || owner !== getCurrentUser()?.uid) return null;
  return storeLocally(asset, album);
};

/** 「写真を選ぶ」「写真を撮る」のシートを出し、選ばれたほうを返す */
export const chooseDiaryPhotoSource = (
  title?: string,
  message?: string,
  t: PhotoTranslator = japanese
): Promise<DiaryPhotoSource | null> =>
  new Promise(resolve => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title, options: [t('selectPhoto'), t('takePhoto'), t('cancel')], cancelButtonIndex: 2 },
        index => resolve(index === 0 ? 'library' : index === 1 ? 'camera' : null)
      );
      return;
    }
    Alert.alert(
      title ?? t('photo'),
      message ?? t('photoHelp'),
      [
        { text: t('selectPhoto'), onPress: () => resolve('library') },
        { text: t('takePhoto'), onPress: () => resolve('camera') },
        { text: t('cancel'), style: 'cancel', onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) }
    );
  });

/** クラウドへ上げる。失敗は投げる（同期キューから呼ぶため） */
export const uploadDiaryPhotoToStorage = async (photoId: string, album: PhotoAlbum = 'diary'): Promise<void> => {
  const user = getCurrentUser();
  if (!user) return;
  await migratePhotos(user.uid);
  if (getCurrentUser()?.uid !== user.uid) throw new Error('Account changed');
  const file = getPhotoFile(album, photoId);
  // 端末に無い（もう外した・消した）ものは上げようがないので終わりにする
  if (!file.exists) return;
  await putFile(ref(getStorage(), getStoragePath(album, user.uid, photoId)), toNativePath(file.uri), {
    contentType: 'image/jpeg',
  });
};

/** クラウドから消す。もう無いものは成功として扱う。失敗は投げる（同期キューから呼ぶため） */
export const deleteDiaryPhotoFromStorage = async (photoId: string, album: PhotoAlbum = 'diary'): Promise<void> => {
  const user = getCurrentUser();
  if (!user) return;
  try {
    await deleteObject(ref(getStorage(), getStoragePath(album, user.uid, photoId)));
  } catch (error) {
    if ((error as { code?: string }).code === 'storage/object-not-found') return;
    throw error;
  }
};

/** 端末に置いたあとで呼ぶ。上げられなければ同期キューへ */
export const uploadDiaryPhoto = async (photoId: string, album: PhotoAlbum = 'diary'): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) return;
  const [operation] = await enqueueChanges(uid, [{
    type: 'uploadDiaryPhoto', targetId: photoId, data: { id: photoId, album },
  }]);
  await sendQueued(uid, operation);
};

/** 写真を端末とクラウドから消す（外した・変えた・日記やノートを消した） */
export const deleteDiaryPhoto = async (photoId: string, album: PhotoAlbum = 'diary'): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  for (const thumb of [false, true]) {
    try {
      const file = getPhotoFile(album, photoId, thumb);
      if (file.exists) file.delete();
    } catch (error) {
      console.warn('[diaryPhoto] 端末の写真を消せませんでした', error);
    }
  }
  if (!uid) return;
  const [operation] = await enqueueChanges(uid, [{
    type: 'deleteDiaryPhoto', targetId: photoId, data: { id: photoId, album },
  }]);
  await sendQueued(uid, operation);
};

// 同じ写真を何か所からも同時に落とさないよう、進行中のものを覚えておく
const downloads = new Map<string, Promise<boolean>>();

const downloadFromStorage = (photo: DiaryPhoto, album: PhotoAlbum): Promise<boolean> => {
  const key = `${getCurrentUser()?.uid}:${album}:${photo.id}`;
  const running = downloads.get(key);
  if (running) return running;
  const task = (async () => {
    const user = getCurrentUser();
    if (!user) return false;
    const full = getPhotoFile(album, photo.id);
    try {
      await writeToFile(ref(getStorage(), getStoragePath(album, user.uid, photo.id)), toNativePath(full.uri));
      const thumb = await renderJpeg(full.uri, photo.width, photo.height, DIARY_PHOTO_THUMB_EDGE, 0.8);
      if (user.uid !== getCurrentUser()?.uid) return false;
      moveInto(thumb.uri, getPhotoFile(album, photo.id, true));
      return true;
    } catch (error) {
      // まだ上がっていない（別の端末で付けたばかり）か、通信できない
      if ((error as { code?: string }).code !== 'storage/object-not-found') {
        console.warn('[diaryPhoto] 写真を落とせませんでした', error);
      }
      try {
        if (full.exists) full.delete();
      } catch {
        // 消せなくても次に開いたときに上書きされる
      }
      return false;
    }
  })();
  downloads.set(key, task);
  void task.finally(() => downloads.delete(key));
  return task;
};

/**
 * 表示に使う端末の URI を返す。端末に無ければクラウドから落とす。どこにも無ければ null
 * thumb: 一覧用の小さい版
 */
export const resolveDiaryPhotoUri = async (
  photo: DiaryPhoto,
  thumb = false,
  album: PhotoAlbum = 'diary'
): Promise<string | null> => {
  try {
    const uid = getCurrentUser()?.uid;
    if (uid) await migratePhotos(uid);
    if (getCurrentUser()?.uid !== uid) return null;
    const file = getPhotoFile(album, photo.id, thumb);
    if (file.exists) return file.uri;
    // 小さい版だけ無い（古い端末で落としたまま等）なら、大きいほうから作り直す
    const full = getPhotoFile(album, photo.id);
    if (thumb && full.exists) {
      const rendered = await renderJpeg(full.uri, photo.width, photo.height, DIARY_PHOTO_THUMB_EDGE, 0.8);
      moveInto(rendered.uri, file);
      return file.uri;
    }
    if (!(await downloadFromStorage(photo, album))) return null;
    const downloaded = getPhotoFile(album, photo.id, thumb);
    return downloaded.exists ? downloaded.uri : null;
  } catch (error) {
    console.warn('[diaryPhoto] 写真を読めませんでした', error);
    return null;
  }
};

/** 退会した本人の写真と表紙だけを消す。 */
export const clearLocalDiaryPhotos = async (uid: string): Promise<void> => {
  await migratePhotos(uid).catch(error => console.warn('[diaryPhoto] 旧写真の確認に失敗', error));
  migrated.delete(uid);
  for (const album of Object.keys(ALBUMS) as PhotoAlbum[]) {
    try {
      const dir = photoFolder(album, uid);
      if (dir.exists) dir.delete();
    } catch (error) {
      console.warn('[diaryPhoto] 端末の写真を消せませんでした', error);
    }
  }
};
