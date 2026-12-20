import { useCopy } from '../../i18n';
/**
 * 叶えたいことの表紙の写真（編集シートの上に横長に出す）
 *
 * 写真そのものは切らず、枠に合わせて見せる位置だけを変える。
 * - ふだん: 押すと「位置を調整・変える・外す」を選べる
 * - adjusting: 指でずらして見せる位置を決める。動かしたらすぐ反映し、「決定」は終えるだけ
 */
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View, type GestureResponderEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useDiaryPhotoUri } from '../../hooks/useDiaryPhotoUri';
import { COVER_ASPECT, getFocusPosition, moveFocus, type PhotoFocus } from '../../utils/photoFrame';
import type { DiaryPhoto } from '../../types/diaryPhoto';
import { fonts, getColors, spacing, textBase } from '../../theme';

interface NoteCoverProps {
  cover: DiaryPhoto;
  processing: boolean;
  themeColors: ReturnType<typeof getColors>;
  onPress: () => void;
  adjusting: boolean;
  onFocusChange: (focus: PhotoFocus) => void;
  onFinishAdjust: () => void;
}

/** 読み上げの操作（上下のスワイプ）1回でずらす割合（枠の高さ・幅に対して） */
const ACCESSIBILITY_STEP = 0.2;

const NoteCover: React.FC<NoteCoverProps> = ({
  cover,
  processing,
  themeColors,
  onPress,
  adjusting,
  onFocusChange,
  onFinishAdjust,
}) => {
  const { t } = useCopy();
  const uriState = useDiaryPhotoUri(cover, false, 'noteCover');
  const uri = uriState.status === 'ready' ? uriState.uri : null;
  const source = useMemo(() => (uri ? { uri } : null), [uri]);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  // 指を動かしている間の位置。シート全体を描き直さないよう、離したときだけ親に渡す
  const [dragFocus, setDragFocus] = useState<PhotoFocus | null>(null);

  // 動かし始めた指の位置と、そのときの写真の位置。2本指で触れている間は null（指が入れ替わって写真が飛ばないように）
  const dragBase = useRef<{ x: number; y: number; focus: PhotoFocus | undefined } | null>(null);
  const startDrag = ({ nativeEvent }: GestureResponderEvent) => {
    dragBase.current =
      nativeEvent.touches.length > 1
        ? null
        : { x: nativeEvent.pageX, y: nativeEvent.pageY, focus: dragFocus ?? cover.focus };
  };
  const moveDrag = (event: GestureResponderEvent) => {
    const { pageX, pageY, touches } = event.nativeEvent;
    // 2本指になった・1本に戻った: いまの写真の位置から数え直す
    if (touches.length > 1 || !dragBase.current) {
      startDrag(event);
      return;
    }
    const { x, y, focus } = dragBase.current;
    setDragFocus(moveFocus(cover, focus, { dx: pageX - x, dy: pageY - y }, frame));
  };
  const finishDrag = () => {
    if (dragFocus) onFocusChange(dragFocus);
    setDragFocus(null);
  };

  const nudge = (direction: 1 | -1) =>
    onFocusChange(
      moveFocus(
        cover,
        cover.focus,
        { dx: -direction * frame.width * ACCESSIBILITY_STEP, dy: -direction * frame.height * ACCESSIBILITY_STEP },
        frame
      )
    );

  const photo = source ? (
    <Image
      source={source}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      contentPosition={getFocusPosition({ ...cover, focus: dragFocus ?? cover.focus }, COVER_ASPECT)}
      transition={150}
    />
  ) : uriState.status === 'missing' ? (
    <Ionicons name="cloud-offline-outline" size={24} color={themeColors.text.secondary} />
  ) : (
    <ActivityIndicator color={themeColors.primary} />
  );

  return (
    <View style={styles.container}>
      <View
        style={[styles.frame, { backgroundColor: themeColors.border }]}
        onLayout={({ nativeEvent: { layout } }) => setFrame({ width: layout.width, height: layout.height })}
      >
        {photo}
        {adjusting ? (
          <View
            onStartShouldSetResponder={() => true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={startDrag}
            onResponderMove={moveDrag}
            onResponderRelease={finishDrag}
            onResponderTerminate={finishDrag}
            style={[StyleSheet.absoluteFill, styles.adjustFrame, { borderColor: themeColors.primary }]}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={t('noteCoverPosition')}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={({ nativeEvent }) => nudge(nativeEvent.actionName === 'increment' ? 1 : -1)}
          />
        ) : (
          <TouchableOpacity
            onPress={onPress}
            disabled={processing}
            style={StyleSheet.absoluteFill}
            accessibilityRole="imagebutton"
            accessibilityLabel={t('noteCoverOptions')}
          />
        )}
        {processing && (
          <View style={[StyleSheet.absoluteFill, styles.processing]}>
            <ActivityIndicator color="#FFFFFF" />
          </View>
        )}
      </View>
      {adjusting && (
        <View style={styles.adjustRow}>
          <Text style={[styles.adjustHint, { color: themeColors.text.secondary }]}>{t('noteCoverMove')}</Text>
          <TouchableOpacity
            onPress={onFinishAdjust}
            style={[styles.adjustButton, { backgroundColor: themeColors.primary }]}
            hitSlop={8}
            accessibilityRole="button"
            activeOpacity={0.7}
          >
            <Text style={[styles.adjustButtonText, { color: themeColors.text.inverse }]}>{t('noteCoverDone')}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: spacing.xs,
    gap: spacing.sm,
  },
  frame: {
    width: '100%',
    aspectRatio: COVER_ASPECT,
    borderRadius: spacing.borderRadius.medium,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adjustFrame: {
    borderWidth: 2,
    borderRadius: spacing.borderRadius.medium,
  },
  processing: {
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adjustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  adjustHint: {
    flex: 1,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  adjustButton: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 999,
  },
  adjustButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
});

export default NoteCover;
