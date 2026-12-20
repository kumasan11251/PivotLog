import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

const EmptyList: React.FC = () => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: themeColors.text.primary }]}>{t('emptyMonth')}</Text>
      <Text style={[styles.description, { color: themeColors.text.secondary }]}>
        {t('startWriting')}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl * 2,
  },
  title: {
    fontSize: fonts.size.body,
    fontWeight: fonts.weight.semibold,
    fontFamily: fonts.family.bold,
    marginBottom: spacing.sm,
    ...textBase,
  },
  description: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    ...textBase,
  },
});

export default EmptyList;
