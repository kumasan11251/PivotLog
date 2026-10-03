import React, { useState, useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import type { NativeSyntheticEvent, TextLayoutEventData } from 'react-native';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { containsPreviousFocus, type PreviousFocusResult } from '../../utils/previousFocus';

interface PreviousDayFocusHintProps {
  /** 前日の「明日、大切にしたいこと」(tomorrow)。null/空なら何も表示しない */
  text: string | null;
  /** 今日の答え（null＝未回答） */
  result: PreviousFocusResult | null;
  /** 今日の「明日、大切にしたいこと」欄の内容（「また明日」の言葉が入っているかの判定用） */
  todayTomorrow: string;
  /** 答えを選んだ（同じものをもう一度押したら取り消し。判断は呼び出し側） */
  onSelect: (result: PreviousFocusResult) => void;
  /** 「また明日」で欄に書いてあったときの「足す」／「できた」のあとの「明日も続ける」 */
  onAppend: () => void;
}

const RESULT_OPTIONS: { value: PreviousFocusResult; label: string }[] = [
  { value: 'done', label: 'できた' },
  { value: 'carried', label: 'また明日' },
];

// 折りたたみ時に見せる最大行数。これを超える長文のときだけタップで全文表示できる
const COLLAPSED_LINES = 3;

/**
 * 昨日の自分が書いた「明日、大切にしたいこと」を、今日の振り返りの入り口としてそっと差し出すメモ。
 *
 * - 「できた」「また明日」を答えられる（2026-09-26〜）。答えなくてもよく、未回答の印も出さない。
 *   「できなかった」「やめる」は置かない（押さない＝手放す。自分で諦めを認めさせない）
 * - 「また明日」は今日の「明日、大切にしたいこと」欄へ持ち越す（空欄のときだけ入れ、書いてあれば「足す」を出す）
 * - 「できた」のあとに「明日も続ける」を出し、押すと言葉を今日の「明日」欄へ入れる（2026-10-03〜）。
 *   答えは done のまま（「また明日」＝持ち越しと混ぜない。AIが「できなかった」と受け取らないように）
 * - 下に続く3つの入力欄と見た目を揃えない（枠線なし・淡い塗り・大きめの角丸）ことで、
 *   「4つ目の入力項目」に見えないようにする
 * - 最初から言葉が見えている状態。長文（3行超）のときだけ省略し、タップで全文を開ける
 * - text が null/空、または過去日で前日エントリが無い場合は黙って消える
 */
const PreviousDayFocusHint: React.FC<PreviousDayFocusHintProps> = ({
  text,
  result,
  todayTomorrow,
  onSelect,
  onAppend,
}) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  // 展開状態・計測結果はテキストに紐づけて持つ。別日付へ移動して text が変わると
  // 自動的に「未展開・未計測」に戻るので、effect でのリセットが不要になる
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const [measured, setMeasured] = useState<{ text: string; lines: number } | null>(null);

  if (!text) {
    return null;
  }

  const quote = `「${text}」`;
  const expanded = expandedFor === text;
  // 省略なしで描画した場合の総行数（非表示の計測用Textから取得）
  const totalLines = measured?.text === text ? measured.lines : null;
  const isTruncatable = (totalLines ?? 0) > COLLAPSED_LINES;
  const showCollapsed = isTruncatable && !expanded;

  const handleMeasure = (event: NativeSyntheticEvent<TextLayoutEventData>) => {
    setMeasured({ text, lines: event.nativeEvent.lines.length });
  };

  const isCarriedIn = containsPreviousFocus(todayTomorrow, text);

  return (
    <View style={[styles.container, { backgroundColor: `${themeColors.primary}20` }]}>
      <Pressable
        onPress={() => setExpandedFor(expanded ? null : text)}
        disabled={!isTruncatable}
        accessibilityRole={isTruncatable ? 'button' : 'text'}
        accessibilityLabel={`昨日のあなたの言葉。${text}`}
        accessibilityHint={
          isTruncatable ? (expanded ? 'タップで折りたたむ' : 'タップで全文を表示') : undefined
        }
      >
        <Text style={[styles.label, { color: themeColors.text.secondary }]}>
          昨日のあなたの言葉
        </Text>
        <View style={styles.bodyWrapper}>
          <Text
            style={[styles.body, { color: themeColors.text.primary }]}
            numberOfLines={showCollapsed ? COLLAPSED_LINES : undefined}
          >
            {quote}
          </Text>
          {/* 総行数を知るための非表示コピー。レイアウトには影響させない */}
          <Text
            style={[styles.body, styles.measure]}
            onTextLayout={handleMeasure}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {quote}
          </Text>
        </View>
        {isTruncatable && (
          <Text style={[styles.more, { color: themeColors.primaryDark }]}>
            {expanded ? '閉じる' : 'つづきを読む'}
          </Text>
        )}
      </Pressable>
      <View style={styles.options}>
        {RESULT_OPTIONS.map(option => {
          const selected = result === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
              style={[
                styles.option,
                { borderColor: themeColors.primaryDark },
                selected && { backgroundColor: themeColors.primaryDark },
              ]}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityHint={selected ? 'もう一度押すと取り消します' : undefined}
            >
              <Text
                style={[
                  styles.optionText,
                  { color: selected ? themeColors.text.inverse : themeColors.primaryDark },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {result === 'done' && (isCarriedIn ? (
        <Text style={[styles.note, { color: themeColors.text.secondary }]}>
          昨日の言葉が、今日につながりましたね。明日の欄にも入っています
        </Text>
      ) : (
        <View style={styles.appendRow}>
          <Text style={[styles.note, styles.appendText, { color: themeColors.text.secondary }]}>
            昨日の言葉が、今日につながりましたね
          </Text>
          <Pressable
            onPress={onAppend}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="昨日の言葉を、明日も続ける"
          >
            <Text style={[styles.appendAction, { color: themeColors.primaryDark }]}>明日も続ける</Text>
          </Pressable>
        </View>
      ))}
      {result === 'carried' && (isCarriedIn ? (
        <Text style={[styles.note, { color: themeColors.text.secondary }]}>
          今日の「明日、大切にしたいこと」に入れておきました
        </Text>
      ) : (
        <View style={styles.appendRow}>
          <Text style={[styles.note, styles.appendText, { color: themeColors.text.secondary }]}>
            今日の欄には、もう書いてあります
          </Text>
          <Pressable
            onPress={onAppend}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="昨日の言葉を、今日の欄に足す"
          >
            <Text style={[styles.appendAction, { color: themeColors.primaryDark }]}>足す</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginHorizontal: spacing.padding.screen,
    // DateNavigator の marginBottom: xxl(48) が直前にあるため、間隔が空きすぎないよう詰める
    marginTop: -spacing.xl,
    // 入力欄の並びとは別物だと分かるよう、最初の質問との間は少し広めに空ける
    marginBottom: spacing.xl + spacing.sm,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderRadius: spacing.borderRadius.large,
  },
  label: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginBottom: spacing.xs,
    ...textBase,
  },
  bodyWrapper: {
    position: 'relative',
  },
  body: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 24,
    ...textBase,
  },
  measure: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
  },
  options: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  option: {
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.lg,
    borderRadius: spacing.borderRadius.large,
    borderWidth: 1,
  },
  optionText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  note: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginTop: spacing.sm,
    ...textBase,
  },
  appendRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.md,
  },
  appendText: {
    flexShrink: 1,
  },
  appendAction: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    marginTop: spacing.sm,
    ...textBase,
  },
  more: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginTop: spacing.sm,
    alignSelf: 'flex-end',
    ...textBase,
  },
});

export default PreviousDayFocusHint;
