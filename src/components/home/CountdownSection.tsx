import React, { useMemo } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import CountdownDisplay from './CountdownDisplay';
import SectionHeader from './SectionHeader';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import type { CountdownMode } from '../../hooks/useDisplaySettings';
import type { TimeLeft } from '../../utils/timeCalculations';

interface CountdownSectionProps {
  /** 残り時間データ */
  timeLeft: TimeLeft;
  /** 表示モード */
  countdownMode: CountdownMode;
  /** 表示モード切替ハンドラ */
  onToggleMode: () => void;
  /** コンテンツ部分の透明度（アニメーション用） */
  contentOpacity?: Animated.Value;
  /** 前回からの差分の1行（演出中だけ） */
  gapCaption?: string | null;
  /** 差分の1行の表示（0→1→0）。透明度と高さに使う */
  gapCaptionProgress?: Animated.Value;
}

/** 差分の1行ぶんの高さ（出るときにカードがなめらかに伸びる） */
const GAP_CAPTION_HEIGHT = 22;

/**
 * カウントダウン表示セクション
 * 残り時間の表示と表示モード切替を担当
 */
const CountdownSection: React.FC<CountdownSectionProps> = ({
  timeLeft,
  countdownMode,
  onToggleMode,
  contentOpacity,
  gapCaption,
  gapCaptionProgress,
}) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  const ContentWrapper = contentOpacity ? Animated.View : View;
  const contentStyle = contentOpacity
    ? [styles.contentContainer, { opacity: contentOpacity }]
    : styles.contentContainer;

  return (
    <View style={[styles.container, { backgroundColor: themeColors.card, borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0, 0, 0, 0.04)' }]}>
      <SectionHeader
        title="残りの時間"
        onToggle={onToggleMode}
        icon="hourglass"
      />
      <ContentWrapper style={contentStyle}>
        <CountdownDisplay timeLeft={timeLeft} mode={countdownMode} />
      </ContentWrapper>
      {gapCaption && gapCaptionProgress && (
        <Animated.View
          style={[
            styles.gapCaptionContainer,
            {
              height: gapCaptionProgress.interpolate({ inputRange: [0, 1], outputRange: [0, GAP_CAPTION_HEIGHT] }),
              opacity: gapCaptionProgress,
            },
          ]}
        >
          <Text style={[styles.gapCaption, { color: themeColors.text.secondary }]} numberOfLines={1}>
            {gapCaption}
          </Text>
        </Animated.View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: spacing.borderRadius.large,
    padding: spacing.lg,
    borderWidth: 1,
    // iOS shadow
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    // Android shadow
    elevation: 4,
  },
  contentContainer: {
    width: '100%',
    height: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gapCaptionContainer: {
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  gapCaption: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    ...textBase,
  },
});

export default CountdownSection;
