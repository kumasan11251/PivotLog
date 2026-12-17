import { useEffect, useState } from 'react';
import { resolveDiaryPhotoUri, type PhotoAlbum } from '../services/diaryPhoto';
import type { DiaryPhoto } from '../types/diaryPhoto';

export type DiaryPhotoUriState =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'ready'; uri: string }
  /** 端末にもクラウドにも見つからない（別の端末で付けて、まだ上がっていない等） */
  | { status: 'missing' };

/** 写真の表示に使う端末の URI。端末に無ければクラウドから落とす */
export const useDiaryPhotoUri = (
  photo: DiaryPhoto | null | undefined,
  thumb = false,
  album: PhotoAlbum = 'diary'
): DiaryPhotoUriState => {
  const photoId = photo?.id;
  const [state, setState] = useState<DiaryPhotoUriState>(photoId ? { status: 'loading' } : { status: 'none' });

  useEffect(() => {
    if (!photo) {
      setState({ status: 'none' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    void resolveDiaryPhotoUri(photo, thumb, album).then(uri => {
      if (cancelled) return;
      setState(uri ? { status: 'ready', uri } : { status: 'missing' });
    });
    return () => {
      cancelled = true;
    };
    // 写真は ID で見分ける（同じ ID なら中身も同じ）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoId, thumb, album]);

  return state;
};
