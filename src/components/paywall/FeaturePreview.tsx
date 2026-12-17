import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { PaywallFeatureKey } from '../../constants/paywall';
import { useTheme } from '../../contexts/ThemeContext';
import { fonts, getColors, textBase } from '../../theme';

const sunset = require('../../../assets/paywall/river-evening.jpg');

// 作例は固定。ペイウォールの表示で日記の読み込みやAIへの送信は行わない。
const examples = {
  reflection: {
    label: '今日の気づき', icon: 'sparkles-outline',
    lines: [['日記', '一駅歩いたら仕事のことを忘れた。'], ['気づき', '歩く時間が、仕事と家の切り替えになったのかもしれません。']],
  },
  regenerate: {
    label: '同じ日記を別の視点で', icon: 'refresh-outline',
    lines: [['最初の案', '散歩が気分転換になりましたね。'], ['別の視点', '夕焼けに気づけたのは、ゆっくり帰れたからかもしれません。']],
  },
  weekly: {
    label: '週間ふりかえり', icon: 'calendar-outline',
    lines: [['今週', '昼休みに外へ出た日は、午後の仕事に集中できました。'], ['来週', 'お昼を食べたら、まずは5分だけ外を歩いてみる。']],
  },
  monthly: {
    label: '月間ふりかえり', icon: 'moon-outline',
    lines: [['月初', '朝はいつも支度で精いっぱい。'], ['月中', '前の晩に、翌日の服を選ぶように。'], ['月末', '朝のコーヒーが日課に。']],
  },
} as const;

export function FeaturePreview({ feature }: { feature?: PaywallFeatureKey }) {
  const { isDark } = useTheme();
  const colors = getColors(isDark);
  const accent = isDark ? colors.primary : '#47654F';
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];
  const body = [styles.body, { color: colors.text.primary }];
  const label = [styles.label, { color: accent }];
  if (feature === 'photo') {
    return (
      <View style={card}>
        <Image style={styles.photo} source={sunset} contentFit="cover" accessible accessibilityLabel="夕焼けに染まる川沿いの道" />
        <View style={styles.caption}>
          <Ionicons name="camera-outline" size={17} color={accent} />
          <Text style={label}>日記の例</Text>
          <Text style={[body, styles.flex]}>少し遠回りしてよかった。</Text>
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
          <Text style={[styles.label, { color: colors.text.secondary }]}>表示例</Text>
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
        {([['camera-outline', '日記に毎日1枚の写真'], ['sparkles-outline', '日・週・月のAI振り返り'], ['book-outline', '人生ノートの件数が無制限']] as const).map(([icon, text]) => (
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
