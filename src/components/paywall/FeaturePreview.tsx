import { useCopy } from '../../i18n';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { PaywallFeatureKey } from '../../constants/paywall';
import { useTheme } from '../../contexts/ThemeContext';
import { fonts, getColors, textBase } from '../../theme';

const sunset = require('../../../assets/paywall/river-evening.jpg');

export function FeaturePreview({ feature }: { feature?: PaywallFeatureKey }) {
  const { t } = useCopy();
  // 作例は固定。ペイウォールの表示で日記の読み込みやAIへの送信は行わない。
  const examples = {
    reflection: {
      label: t('payToday'), icon: 'sparkles-outline',
      lines: [[t('payJournal'), t('payWalk')], [t('payInsight'), t('payWalkInsight')]],
    },
    regenerate: {
      label: t('payAngle'), icon: 'refresh-outline',
      lines: [[t('payFirst'), t('payFresh')], [t('payOther'), t('paySunset')]],
    },
    weekly: {
      label: t('payWeek'), icon: 'calendar-outline',
      lines: [[t('thisWeek'), t('payLunch')], [t('upcomingWeek'), t('payNextWalk')]],
    },
    monthly: {
      label: t('payMonth'), icon: 'moon-outline',
      lines: [[t('payEarly'), t('payRush')], [t('payMid'), t('payClothes')], [t('payLate'), t('payCoffee')]],
    },
  } as const;

  const { isDark } = useTheme();
  const colors = getColors(isDark);
  const accent = isDark ? colors.primary : '#47654F';
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];
  const body = [styles.body, { color: colors.text.primary }];
  const label = [styles.label, { color: accent }];
  if (feature === 'photo') {
    return (
      <View style={card}>
        <Image style={styles.photo} source={sunset} contentFit="cover" accessible accessibilityLabel={t('payPhotoAlt')} />
        <View style={styles.caption}>
          <Ionicons name="camera-outline" size={17} color={accent} />
          <Text style={label}>{t('payEntryExample')}</Text>
          <Text style={[body, styles.flex]}>{t('payDetour')}</Text>
        </View>
      </View>
    );
  }

  if (feature === 'reflection' || feature === 'regenerate' || feature === 'weekly' || feature === 'monthly') {
    const example = examples[feature];
    return (
      <View style={[card, styles.example]}>
        <View style={styles.row}>
          <Ionicons name={example.icon} size={17} color={accent} />
          <Text style={[label, styles.flex]}>{example.label}</Text>
          <Text style={[styles.label, { color: colors.text.secondary }]}>{t('payExample')}</Text>
        </View>
        {example.lines.map(([name, text]) => (
          <View key={name} style={styles.line}>
            <Text style={[label, styles.key]}>{name}</Text>
            <Text style={[body, styles.flex]}>{text}</Text>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={[card, styles.overview]}>
      <Image source={sunset} style={styles.thumbnail} contentFit="cover" />
      <View style={[styles.flex, styles.benefits]}>
        {([['camera-outline', t('payPhoto')], ['sparkles-outline', t('payAI')], ['book-outline', t('payNotes')]] as const).map(([icon, text]) => (
          <View key={icon} style={styles.row}>
            <Ionicons name={icon} color={accent} size={17} />
            <Text style={[body, styles.flex]}>{text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, marginBottom: 18 },
  photo: { width: '100%', aspectRatio: 3 },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 15, paddingVertical: 12 },
  label: { ...textBase, fontFamily: fonts.family.bold, fontSize: 12, lineHeight: 21 },
  body: { ...textBase, fontFamily: fonts.family.regular, fontSize: 14, lineHeight: 21 },
  example: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  line: { flexDirection: 'row', gap: 8 },
  key: { minWidth: 48, maxWidth: '32%' },
  flex: { flex: 1 },
  overview: { flexDirection: 'row' },
  thumbnail: { width: '28%', minHeight: 128 },
  benefits: { padding: 14, gap: 12, justifyContent: 'center' },
});
