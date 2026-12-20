import { useCopy } from '../../i18n';
/**
 * AchievementEffects - やりたいことを「達成した」にしたときの演出
 *
 * - DoneCheck: 書くシートのチェック。印を付けた瞬間にポンと弾み、まわりに小さな粒が散る
 * - WishAchievedOverlay: 「完了」で保存したあとに出す、画面いっぱいのお祝い（タップか約2.6秒で閉じる）
 *
 * 「視差効果を減らす」がオンの人には、動きを止めて表示だけにする。
 * Animated（useNativeDriver）だけで作り、ネイティブの追加ライブラリは使わない。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getColors, fonts, spacing, textBase } from '../../theme';

type ThemeColors = ReturnType<typeof getColors>;

/** 「視差効果を減らす」の設定（変わったら追う） */
const useReduceMotion = (): boolean => {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReduceMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
};

// =============== 書くシートのチェック ===============

const BURST_COUNT = 8;
const BURST_DISTANCE = 26;

interface DoneCheckProps {
  done: boolean;
  /** 印を付けるたびに増える数。0 のあいだ（開いた直後）は弾ませない */
  burstKey: number;
  themeColors: ThemeColors;
  /** 印と粒の色（緑で塗ったボタンの上では白にする）。省くとテーマの緑 */
  color?: string;
  /** 印を付ける前のアイコン。省くと空の丸 */
  idleIcon?: React.ComponentProps<typeof Ionicons>['name'];
}

export const DoneCheck: React.FC<DoneCheckProps> = ({ done, burstKey, themeColors, color, idleIcon }) => {
  const tint = color ?? themeColors.primary;
  const reduceMotion = useReduceMotion();
  const scale = useState(() => new Animated.Value(1))[0];
  const burst = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    if (burstKey === 0 || reduceMotion) return;
    scale.setValue(0.4);
    burst.setValue(0);
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, friction: 3.5, tension: 160, useNativeDriver: true }),
      Animated.timing(burst, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [burstKey, reduceMotion, scale, burst]);

  const particles = useMemo(
    () =>
      Array.from({ length: BURST_COUNT }, (_, i) => {
        const angle = (Math.PI * 2 * i) / BURST_COUNT;
        return { dx: Math.cos(angle) * BURST_DISTANCE, dy: Math.sin(angle) * BURST_DISTANCE };
      }),
    []
  );

  return (
    <View style={styles.checkBox}>
      {burstKey > 0 &&
        !reduceMotion &&
        particles.map((p, i) => (
          <Animated.View
            key={i}
            pointerEvents="none"
            style={[
              styles.particle,
              {
                backgroundColor: i % 2 === 0 ? tint : `${tint}80`,
                opacity: burst.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 0] }),
                transform: [
                  { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dx] }) },
                  { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dy] }) },
                  { scale: burst.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }) },
                ],
              },
            ]}
          />
        ))}
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons
          name={done ? 'checkmark-circle' : (idleIcon ?? 'ellipse-outline')}
          size={24}
          color={done ? tint : idleIcon ? tint : themeColors.text.placeholder}
        />
      </Animated.View>
    </View>
  );
};

// =============== 保存したあとのお祝い ===============

const CONFETTI_COUNT = 18;
const AUTO_CLOSE_MS = 2600;

interface WishAchievedOverlayProps {
  /** 達成したやりたいこと（null のあいだは出さない） */
  title: string | null;
  /** そのやりたいことに記録した一歩の数（0なら出さない） */
  stepCount?: number;
  themeColors: ThemeColors;
  onClose: () => void;
}

export const WishAchievedOverlay: React.FC<WishAchievedOverlayProps> = ({
  title,
  stepCount = 0,
  themeColors,
  onClose,
}) => {
  const { t } = useCopy();
  const reduceMotion = useReduceMotion();
  const appear = useState(() => new Animated.Value(0))[0];
  const confetti = useState(() => new Animated.Value(0))[0];
  const visible = title !== null;

  // 紙吹雪の散り方は開くたびに少し変える
  const pieces = useMemo(
    () =>
      Array.from({ length: CONFETTI_COUNT }, (_, i) => ({
        left: `${(i / CONFETTI_COUNT) * 100 + Math.random() * 4}%` as const,
        drift: (Math.random() - 0.5) * 60,
        fall: 220 + Math.random() * 180,
        delay: Math.random() * 0.25,
        rotate: `${(Math.random() - 0.5) * 540}deg`,
        size: 6 + Math.random() * 5,
        tone: i % 3,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開くたびに作り直す
    [visible]
  );

  useEffect(() => {
    if (!visible) return;
    appear.setValue(0);
    confetti.setValue(0);
    if (reduceMotion) {
      appear.setValue(1);
    } else {
      Animated.parallel([
        Animated.spring(appear, { toValue: 1, friction: 6, tension: 80, useNativeDriver: true }),
        Animated.timing(confetti, {
          toValue: 1,
          duration: 1800,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start();
    }
    const timer = setTimeout(onClose, AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [visible, reduceMotion, appear, confetti, onClose]);

  if (!visible) return null;

  const toneColors = [themeColors.primary, '#E8C77A', '#E9A99B'];

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.overlay} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('close')}>
        {!reduceMotion &&
          pieces.map((piece, i) => (
            <Animated.View
              key={i}
              pointerEvents="none"
              style={[
                styles.confetti,
                {
                  left: piece.left,
                  width: piece.size,
                  height: piece.size * 1.6,
                  backgroundColor: toneColors[piece.tone],
                  opacity: confetti.interpolate({
                    inputRange: [0, piece.delay, piece.delay + 0.1, 0.85, 1],
                    outputRange: [0, 0, 1, 1, 0],
                  }),
                  transform: [
                    {
                      translateY: confetti.interpolate({
                        inputRange: [0, piece.delay, 1],
                        outputRange: [0, 0, piece.fall],
                      }),
                    },
                    { translateX: confetti.interpolate({ inputRange: [0, 1], outputRange: [0, piece.drift] }) },
                    { rotate: confetti.interpolate({ inputRange: [0, 1], outputRange: ['0deg', piece.rotate] }) },
                  ],
                },
              ]}
            />
          ))}

        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: themeColors.surface,
              opacity: appear,
              transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }],
            },
          ]}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={t('noteCongratsTitle', { title })}
        >
          <View style={[styles.badge, { backgroundColor: `${themeColors.primary}20` }]}>
            <Ionicons name="trophy" size={34} color={themeColors.primary} />
          </View>
          <Text style={[styles.heading, { color: themeColors.primary }]}>{t('noteCongrats')}</Text>
          <Text style={[styles.title, { color: themeColors.text.primary }]} numberOfLines={3}>
            {title}
          </Text>
          {stepCount > 0 && (
            <Text style={[styles.stepCount, { color: themeColors.text.secondary }]}>{t('noteStepsDone', { n: stepCount })}</Text>
          )}
        </Animated.View>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  checkBox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  particle: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    padding: spacing.xl,
  },
  confetti: {
    position: 'absolute',
    top: '22%',
    borderRadius: 2,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    borderRadius: spacing.borderRadius.large,
    paddingVertical: spacing.xl + spacing.sm,
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  badge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  stepCount: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  heading: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  title: {
    fontSize: fonts.size.body + 4,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
    lineHeight: 30,
    ...textBase,
  },
});
