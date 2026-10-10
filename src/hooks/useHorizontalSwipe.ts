/* eslint-disable react-hooks/refs */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Animated, PanResponder, type GestureResponderHandlers } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useReduceMotion } from './useReduceMotion';

// 横スワイプによる前後移動の判定・演出パラメータ
const SWIPE_TRIGGER_DISTANCE = 50;
const SWIPE_TRIGGER_VELOCITY = 0.3;
const SLIDE_DISTANCE = 60;
const DRAG_DAMPING = 0.4;

/**
 * 画面左端の「戻る」帯の幅(px)。
 * 画面全体をスワイプ対象にするとき、この帯から始まった触れ方は前後移動として扱わない
 * （iOSのエッジスワイプで戻る操作・日記入力画面の左端帯と同じ幅）
 */
export const SCREEN_EDGE_BACK_WIDTH = 20;

interface UseHorizontalSwipeOptions {
  /** 右へ払ったとき（前へ） */
  onPrevious: () => void;
  /** 左へ払ったとき（次へ） */
  onNext: () => void;
  /** 横スワイプ中は親ScrollViewの縦スクロールを止めるための通知 */
  onSwipeActiveChange?: (isSwiping: boolean) => void;
  /** false を返すとスワイプを開始しない（入力中など） */
  canStart?: () => boolean;
  /** false のとき「前へ」は動かさず元の位置に戻すだけ（先頭にいるときなど） */
  canGoPrevious?: boolean;
  /** false のとき「次へ」は動かさず元の位置に戻すだけ（今週が上限のときなど） */
  canGoNext?: boolean;
  /**
   * 画面左端からこの幅(px)以内で触れ始めたスワイプは受け付けない。
   * 画面全体をスワイプ対象にする画面で、iOSの「戻る」エッジスワイプと取り合わないために使う
   */
  startEdgeInset?: number;
}

export interface HorizontalSwipeResult {
  /** スワイプを受け付けるビューに展開する */
  panHandlers: GestureResponderHandlers;
  /** 同じビューに当てる。ドラッグ追従と、スライドアウト/インの演出 */
  animatedStyle: {
    transform: { translateX: Animated.Value }[];
    opacity: Animated.AnimatedInterpolation<number>;
  };
  /** スワイプと同じ演出で前へ移動（矢印ボタンなどから） */
  goPrevious: () => void;
  /** スワイプと同じ演出で次へ移動 */
  goNext: () => void;
}

/**
 * 左右スワイプで前後へ移動するための共通ロジック
 *
 * - 指の動きに少し追従 → しきい値を越えたらスライドアウト → 内容を切り替え → 反対側からスライドイン
 * - 左に払う＝次へ、右に払う＝前へ（カレンダーと習慣カードで同じ約束にする）
 * - 「視差効果を減らす」が有効なときはスライド演出を省き、即座に切り替える
 */
export const useHorizontalSwipe = ({
  onPrevious,
  onNext,
  onSwipeActiveChange,
  canStart,
  canGoPrevious = true,
  canGoNext = true,
  startEdgeInset = 0,
}: UseHorizontalSwipeOptions): HorizontalSwipeResult => {
  const reduceMotion = useReduceMotion();
  const swipeAnim = useMemo(() => new Animated.Value(0), []);
  const isTransitioningRef = useRef(false);

  // PanResponder コールバックから最新のpropsを参照するためのref
  const onPreviousRef = useRef(onPrevious);
  const onNextRef = useRef(onNext);
  const onSwipeActiveChangeRef = useRef(onSwipeActiveChange);
  const canStartRef = useRef(canStart);
  const canGoPreviousRef = useRef(canGoPrevious);
  const canGoNextRef = useRef(canGoNext);
  const startEdgeInsetRef = useRef(startEdgeInset);
  const reduceMotionRef = useRef(reduceMotion);
  useEffect(() => {
    onPreviousRef.current = onPrevious;
    onNextRef.current = onNext;
    onSwipeActiveChangeRef.current = onSwipeActiveChange;
    canStartRef.current = canStart;
    canGoPreviousRef.current = canGoPrevious;
    canGoNextRef.current = canGoNext;
    startEdgeInsetRef.current = startEdgeInset;
    reduceMotionRef.current = reduceMotion;
  }, [onPrevious, onNext, onSwipeActiveChange, canStart, canGoPrevious, canGoNext, startEdgeInset, reduceMotion]);

  // アンマウント時に親ScrollViewのスクロールを必ず戻す
  useEffect(
    () => () => {
      onSwipeActiveChangeRef.current?.(false);
    },
    []
  );

  const resetSwipePosition = useCallback(() => {
    Animated.spring(swipeAnim, { toValue: 0, useNativeDriver: true, damping: 20, stiffness: 200 }).start();
  }, [swipeAnim]);

  // スライドアウト → 切り替え → 反対側からスライドイン
  // 進めない方向なら演出を走らせず、元の位置に戻すだけ
  const runTransition = useCallback(
    (direction: 'previous' | 'next') => {
      if (isTransitioningRef.current) return;
      const canGo = direction === 'next' ? canGoNextRef.current : canGoPreviousRef.current;
      if (!canGo) {
        resetSwipePosition();
        return;
      }
      const action = direction === 'next' ? onNextRef.current : onPreviousRef.current;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      if (reduceMotionRef.current) {
        swipeAnim.setValue(0);
        action();
        return;
      }

      isTransitioningRef.current = true;
      const outValue = direction === 'next' ? -SLIDE_DISTANCE : SLIDE_DISTANCE;
      Animated.timing(swipeAnim, { toValue: outValue, duration: 100, useNativeDriver: true }).start(() => {
        action();
        swipeAnim.setValue(-outValue);
        Animated.timing(swipeAnim, { toValue: 0, duration: 130, useNativeDriver: true }).start(() => {
          isTransitioningRef.current = false;
        });
      });
    },
    [swipeAnim, resetSwipePosition]
  );

  // 触れ始めた位置が左端の「戻る」帯より内側か
  // gestureState.x0 はレスポンダーになった後にしか入らないので、開始判定では現在位置から移動量を引いて求める
  const isStartedOutsideEdge = useCallback(
    (moveX: number, dx: number) => moveX - dx >= startEdgeInsetRef.current,
    []
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, { dx, dy, moveX }) =>
          !isTransitioningRef.current &&
          isStartedOutsideEdge(moveX, dx) &&
          (canStartRef.current?.() ?? true) &&
          Math.abs(dx) > Math.abs(dy) &&
          Math.abs(dx) > 10,
        onMoveShouldSetPanResponderCapture: (_, { dx, dy, moveX }) =>
          !isTransitioningRef.current &&
          isStartedOutsideEdge(moveX, dx) &&
          (canStartRef.current?.() ?? true) &&
          Math.abs(dx) > Math.abs(dy) * 1.5 &&
          Math.abs(dx) > 15,
        onPanResponderTerminationRequest: () => false,
        onPanResponderReject: () => {
          // Grant のあとに今のレスポンダー（タッチを譲らない TextInput など）に断られた。
          // Release/Terminate は来ないので、ここで戻さないと親ScrollViewの縦スクロールが止まったままになる
          onSwipeActiveChangeRef.current?.(false);
        },
        onPanResponderGrant: () => {
          // 横スワイプ中は親ScrollViewの縦スクロールを止めて上下の揺れを防ぐ
          onSwipeActiveChangeRef.current?.(true);
        },
        onPanResponderMove: (_, { dx }) => {
          if (reduceMotionRef.current) return;
          swipeAnim.setValue(dx * DRAG_DAMPING);
        },
        onPanResponderRelease: (_, { dx, vx }) => {
          onSwipeActiveChangeRef.current?.(false);
          if (dx < 0 && (dx < -SWIPE_TRIGGER_DISTANCE || vx < -SWIPE_TRIGGER_VELOCITY)) {
            runTransition('next');
          } else if (dx > 0 && (dx > SWIPE_TRIGGER_DISTANCE || vx > SWIPE_TRIGGER_VELOCITY)) {
            runTransition('previous');
          } else {
            resetSwipePosition();
          }
        },
        onPanResponderTerminate: () => {
          onSwipeActiveChangeRef.current?.(false);
          resetSwipePosition();
        },
      }),
    [swipeAnim, runTransition, resetSwipePosition, isStartedOutsideEdge]
  );

  const swipeOpacity = useMemo(
    () =>
      swipeAnim.interpolate({
        inputRange: [-SLIDE_DISTANCE, 0, SLIDE_DISTANCE],
        outputRange: [0.3, 1, 0.3],
        extrapolate: 'clamp',
      }),
    [swipeAnim]
  );

  const animatedStyle = useMemo(
    () => ({ transform: [{ translateX: swipeAnim }], opacity: swipeOpacity }),
    [swipeAnim, swipeOpacity]
  );

  const goPrevious = useCallback(() => runTransition('previous'), [runTransition]);
  const goNext = useCallback(() => runTransition('next'), [runTransition]);

  return { panHandlers: panResponder.panHandlers, animatedStyle, goPrevious, goNext };
};
