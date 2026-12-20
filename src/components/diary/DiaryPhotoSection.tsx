import { useCopy } from '../../i18n';
/**
 * 日記画面の「今日の1枚」の欄
 *
 * - プレミアム: 空の枠を押すと「写真を選ぶ／撮る」。付けたあとは押すと大きく開き、変える・外すができる
 * - 無料: 枠は出すが、押すとペイウォール（source: diary_photo）。付けた写真があれば（解約後など）見る・外すはできる
 * - 写真は切り取らずに全体を見せる（とても縦長の写真は幅を細くして中央に置く）
 * - 付けたあとだけ、すぐ下に「ひとこと」を添えられる。変えても残り、外すと一緒に消える
 * - 写真は添えるもの。アプリから「撮りましょう」とは促さない
 */
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useDiaryPhotoUri } from '../../hooks/useDiaryPhotoUri';
import { chooseDiaryPhotoSource, pickDiaryPhoto, uploadDiaryPhoto } from '../../services/diaryPhoto';
import { logAnalyticsEvent } from '../../services/firebase';
import { formatDateToString, parseLocalDateString } from '../../utils/dateUtils';
import { getDiaryPhotoFrame } from '../../utils/photoFrame';
import type { DiaryPhoto } from '../../types/diaryPhoto';
import DiaryPhotoCaption from './DiaryPhotoCaption';
import type { DiaryInputFieldRef } from './DiaryInputField';
import { fonts, getColors, spacing, textBase } from '../../theme';

interface Props {
  dateString: string;
  photo: DiaryPhoto | null | undefined;
  isPremium: boolean;
  disabled: boolean;
  onChange: (photo: DiaryPhoto | null) => void;
  onLockedPress: () => void;
  onCaptionChange: (caption: string) => void;
  onCaptionFocus: () => void;
  captionRef: React.RefObject<DiaryInputFieldRef | null>;
  captionContainerRef: React.RefObject<View | null>;
}

const daysAgo = (dateString: string): number => {
  const date = parseLocalDateString(dateString);
  const today = parseLocalDateString(formatDateToString(new Date()));
  if (!date || !today) return 0;
  return Math.max(0, Math.round((today.getTime() - date.getTime()) / 86400000));
};

const DiaryPhotoSection: React.FC<Props> = ({
  dateString,
  photo,
  isPremium,
  disabled,
  onChange,
  onLockedPress,
  onCaptionChange,
  onCaptionFocus,
  captionRef,
  captionContainerRef,
}) => {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const uriState = useDiaryPhotoUri(photo);
  const [processing, setProcessing] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  const pick = useCallback(async () => {
    const source = await chooseDiaryPhotoSource(photo ? t('replacePhoto') : t('photo'), undefined, t);
    if (!source) return;
    setProcessing(true);
    try {
      const next = await pickDiaryPhoto(source, 'diary', t);
      if (!next) return;
      const replaced = !!photo;
      onChange(next);
      setViewerOpen(false);
      logAnalyticsEvent('diary_photo_added', { source, replaced: replaced ? 1 : 0 });
      void uploadDiaryPhoto(next.id);
    } catch (error) {
      console.error('[DiaryPhotoSection] 写真を付けられませんでした', error);
      Alert.alert(t('photoFailed'), t('tryLater'));
    } finally {
      setProcessing(false);
    }
  }, [onChange, photo, t]);

  const caption = photo?.caption?.trim() ?? '';

  const remove = useCallback(() => {
    const message = caption
      ? t('removeCaption')
      : t('removeWarning');
    Alert.alert(t('removeTitle'), message, [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('remove'),
        style: 'destructive',
        onPress: () => {
          setViewerOpen(false);
          onChange(null);
          logAnalyticsEvent('diary_photo_removed');
        },
      },
    ]);
  }, [caption, onChange, t]);

  const handleEmptyPress = useCallback(() => {
    if (!isPremium) {
      logAnalyticsEvent('diary_photo_locked_tapped');
      onLockedPress();
      return;
    }
    void pick();
  }, [isPremium, onLockedPress, pick]);

  const openViewer = useCallback(() => {
    setViewerOpen(true);
    logAnalyticsEvent('diary_photo_viewed', { days_ago: daysAgo(dateString) });
  }, [dateString]);

  return (
    <View style={styles.container}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: themeColors.text.primary }]}>{t('photo')}</Text>
        {!isPremium && !photo && (
          <View style={[styles.badge, { backgroundColor: themeColors.primary }]}>
            <Text style={styles.badgeText}>{t('premium')}</Text>
          </View>
        )}
      </View>

      {photo ? (
        <>
          <Pressable
            onPress={openViewer}
            disabled={disabled}
            accessibilityRole="imagebutton"
            accessibilityLabel={t('expandPhoto')}
            style={[
              styles.photoFrame,
              // 読み込めないときは説明の文が入るので、細い枠にしない
              uriState.status === 'missing' ? styles.missingFrame : getDiaryPhotoFrame(photo),
              { backgroundColor: themeColors.surface, borderColor: themeColors.border },
            ]}
          >
            {uriState.status === 'ready' ? (
              <Image source={{ uri: uriState.uri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={150} />
            ) : uriState.status === 'missing' ? (
              <View style={styles.centered}>
                <Ionicons name="cloud-offline-outline" size={28} color={themeColors.text.secondary} />
                <Text style={[styles.missingText, { color: themeColors.text.secondary }]}>
                  {t('photoMissing')}{'\n'}{t('photoSync')}
                </Text>
              </View>
            ) : (
              <View style={styles.centered}>
                <ActivityIndicator color={themeColors.primary} />
              </View>
            )}
            {processing && (
              <View style={[styles.centered, styles.processingOverlay]}>
                <ActivityIndicator color="#FFFFFF" />
              </View>
            )}
          </Pressable>
          <View ref={captionContainerRef}>
            <DiaryPhotoCaption
              ref={captionRef}
              value={photo.caption ?? ''}
              disabled={disabled}
              onChangeText={onCaptionChange}
              onFocus={onCaptionFocus}
            />
          </View>
        </>
      ) : (
        <Pressable
          onPress={handleEmptyPress}
          disabled={disabled || processing}
          accessibilityRole="button"
          accessibilityLabel={english ? (isPremium ? 'Add a photo' : 'Add a daily photo with Premium') : isPremium ? '今日の1枚を残す' : '今日の1枚を残す（プレミアム）'}
          style={({ pressed }) => [
            styles.emptyFrame,
            { borderColor: themeColors.border, backgroundColor: themeColors.surface },
            pressed && styles.pressed,
          ]}
        >
          {processing ? (
            <ActivityIndicator color={themeColors.primary} />
          ) : (
            <>
              <Ionicons
                name={isPremium ? 'camera-outline' : 'lock-closed-outline'}
                size={24}
                color={themeColors.primary}
              />
              <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
                {english ? (isPremium ? 'Add a photo' : 'Add a daily photo with Premium') : isPremium ? '写真を残す' : 'プレミアムで、その日の写真を1枚残せます'}
              </Text>
            </>
          )}
        </Pressable>
      )}

      {/* transparent にする：不透明の全画面 Modal だと iOS で下の PagerView が外れ、閉じたあと日記ページが上にずれたままになる */}
      <Modal
        visible={viewerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setViewerOpen(false)}
        statusBarTranslucent
      >
        {/* Modal の中の SafeAreaView は余白が 0 になり、✕ がステータスバーの下に隠れて押せなくなる。余白は画面側の値を使う */}
        <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.viewerHeader}>
            <Pressable
              onPress={() => setViewerOpen(false)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t('close')}
            >
              <Ionicons name="close" size={28} color="#FFFFFF" />
            </Pressable>
          </View>
          <View style={styles.viewerBody}>
            {uriState.status === 'ready' && (
              <Image source={{ uri: uriState.uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
            )}
            {processing && <ActivityIndicator color="#FFFFFF" />}
          </View>
          {!!caption && <Text style={styles.viewerCaption}>{caption}</Text>}
          <View style={styles.viewerActions}>
            {isPremium && (
              <Pressable onPress={() => void pick()} disabled={processing} style={styles.viewerButton} accessibilityRole="button">
                <Ionicons name="images-outline" size={20} color="#FFFFFF" />
                <Text style={styles.viewerButtonText}>{t('change')}</Text>
              </Pressable>
            )}
            <Pressable onPress={remove} disabled={processing} style={styles.viewerButton} accessibilityRole="button">
              <Ionicons name="trash-outline" size={20} color="#FFFFFF" />
              <Text style={styles.viewerButtonText}>{t('remove')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.padding.screen,
    marginBottom: 32,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  label: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  badge: {
    marginLeft: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: fonts.size.labelSmall - 1,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  emptyFrame: {
    borderRadius: spacing.borderRadius.medium,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  pressed: { opacity: 0.7 },
  emptyText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    ...textBase,
  },
  photoFrame: {
    alignSelf: 'center',
    borderRadius: spacing.borderRadius.medium,
    borderWidth: spacing.borderWidth,
    overflow: 'hidden',
  },
  missingFrame: { width: '100%', aspectRatio: 4 / 3 },
  centered: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  processingOverlay: { backgroundColor: 'rgba(0,0,0,0.35)' },
  missingText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    lineHeight: 18,
    ...textBase,
  },
  viewer: { flex: 1, backgroundColor: '#000000' },
  viewerHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  viewerBody: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewerCaption: {
    color: '#FFFFFF',
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    ...textBase,
  },
  viewerActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xl,
    paddingVertical: spacing.lg,
  },
  viewerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  viewerButtonText: {
    color: '#FFFFFF',
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default DiaryPhotoSection;
