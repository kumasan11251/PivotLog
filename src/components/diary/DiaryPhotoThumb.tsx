import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { useDiaryPhotoUri } from '../../hooks/useDiaryPhotoUri';
import type { PhotoAlbum } from '../../services/diaryPhoto';
import type { DiaryPhoto } from '../../types/diaryPhoto';
import { getFocusPosition } from '../../utils/photoFrame';
import { getColors, spacing } from '../../theme';

interface Props {
  photo: DiaryPhoto;
  size: number;
  /** 置き場所の種類（叶えたいことの表紙は noteCover） */
  album?: PhotoAlbum;
}

/** 一覧のカードに出す写真の小さい版（記録一覧の今日の1枚・叶えたいことの表紙） */
const DiaryPhotoThumb: React.FC<Props> = ({ photo, size, album = 'diary' }) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const uriState = useDiaryPhotoUri(photo, true, album);

  return (
    <View
      style={[styles.frame, { width: size, height: size, backgroundColor: themeColors.background }]}
      accessibilityLabel={t('photo')}
    >
      {uriState.status === 'ready' ? (
        <Image
          source={{ uri: uriState.uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          contentPosition={getFocusPosition(photo, 1)}
          transition={120}
        />
      ) : (
        <Ionicons name="image-outline" size={20} color={themeColors.text.placeholder} />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  frame: {
    borderRadius: spacing.borderRadius.small,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default DiaryPhotoThumb;
