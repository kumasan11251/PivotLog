import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, StyleSheet, Animated } from 'react-native';
import CountdownDisplay from './CountdownDisplay';
import SectionHeader from './SectionHeader';
import { getColors, spacing } from '../../theme';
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
  /** 中身の上に重ねるもの（その日最初のぼかしなど） */
  overlay?: React.ReactNode;
}

/**
 * カウントダウン表示セクション
 * 残り時間の表示と表示モード切替を担当
 */
const CountdownSection: React.FC<CountdownSectionProps> = ({
  timeLeft,
  countdownMode,
  onToggleMode,
  contentOpacity,
  overlay,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  const ContentWrapper = contentOpacity ? Animated.View : View;
  const contentStyle = contentOpacity
    ? [styles.contentContainer, { opacity: contentOpacity }]
    : styles.contentContainer;

  return (
    <View style={[styles.container, { backgroundColor: themeColors.card, borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0, 0, 0, 0.04)' }]}>
      <SectionHeader
        title={t('timeLeft')}
        onToggle={onToggleMode}
        icon="hourglass"
      />
      <View>
        <ContentWrapper style={contentStyle}>
          <CountdownDisplay timeLeft={timeLeft} mode={countdownMode} />
        </ContentWrapper>
        {overlay}
      </View>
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
});

export default CountdownSection;
