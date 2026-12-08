import React, { useMemo } from 'react';
import { Text, StyleSheet, Animated, Pressable, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface LifeCardVeilProps {
  /** ぼかしの濃さ（1=ぼかし、0=晴れた） */
  progress: Animated.Value;
  /** タップでめくれる状態か（読み込み中・晴れていく途中は案内を出さず、タップも受けない） */
  isVeiled: boolean;
  /** 案内の1行 */
  hint: string;
  onReveal: () => void;
}

/** ぼかしの最大の強さ。数字の形がうっすら分かるくらい */
const MAX_INTENSITY = 45;
/** ぼかしの上に重ねるカード色の濃さ */
const CARD_TINT_OPACITY = 0.45;

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

/**
 * 「残りの時間」「人生の進捗」の中身に重ねるぼかし
 * その日最初だけ重ね、タップでめくる（`useLifeCardsVeil`）
 */
const LifeCardVeil: React.FC<LifeCardVeilProps> = ({ progress, isVeiled, hint, onReveal }) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const intensity = useMemo(
    () => progress.interpolate({ inputRange: [0, 1], outputRange: [0, MAX_INTENSITY] }),
    [progress],
  );
  const cardTintOpacity = useMemo(
    () => progress.interpolate({ inputRange: [0, 1], outputRange: [0, CARD_TINT_OPACITY] }),
    [progress],
  );

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onReveal();
  };

  return (
    <Pressable
      style={styles.container}
      onPress={handlePress}
      disabled={!isVeiled}
      accessibilityRole="button"
      accessibilityLabel={hint}
      accessibilityElementsHidden={!isVeiled}
      importantForAccessibility={isVeiled ? 'auto' : 'no-hide-descendants'}
    >
      <AnimatedBlurView
        style={StyleSheet.absoluteFill}
        intensity={intensity}
        tint={isDark ? 'dark' : 'light'}
        experimentalBlurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
      />
      {/* ぼかしの色味がカードから浮いて四角く見えないよう、カードの色をうっすら重ねる */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: themeColors.card, opacity: cardTintOpacity }]}
      />
      {isVeiled && (
        <Animated.View style={[styles.hint, { opacity: progress }]}>
          <Ionicons name="eye-outline" size={20} color={themeColors.text.secondary} />
          <Text style={[styles.hintText, { color: themeColors.text.secondary }]}>{hint}</Text>
        </Animated.View>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: spacing.borderRadius.medium,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  hintText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    ...textBase,
  },
});

export default LifeCardVeil;
