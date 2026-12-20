import { useCopy } from '../../i18n';
/**
 * NoteCard - 人生ノートの中身の画面に並べる1件のカード
 *
 * - 気づき: 本文（8行まで）。絵文字を選んでいれば左に添える
 * - やりたいこと: 言葉・「◯歳までに・あと◯年」（または達成した日）・メモ。表紙の写真があれば右に小さく出す。
 *   できた印は書くシートで付ける
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Sortable from 'react-native-sortables';
import DiaryPhotoThumb from '../diary/DiaryPhotoThumb';
import { formatWishDoneDate, getWishTimeLeft } from '../../utils/lifeNotes';
import type { LifeNotesProfile } from '../../hooks/useLifeNotes';
import type { Note } from '../../types/note';
import { getColors, fonts, spacing, textBase } from '../../theme';

interface NoteCardProps {
  note: Note;
  profile: LifeNotesProfile | null;
  themeColors: ReturnType<typeof getColors>;
  onPress: () => void;
  /** やりたいことで「◯歳までに」を出すか（タイムラインでは区切りの見出しに出すので false） */
  showTargetAge?: boolean;
  /** 長押しで並び替える一覧の中に置くとき。タップはドラッグと取り合わない Sortable.Touchable で受ける */
  sortable?: boolean;
}

/** 一覧のカードに出す表紙の小さい版の大きさ */
const COVER_THUMB_SIZE = 56;

const NoteCard: React.FC<NoteCardProps> = ({ note, profile, themeColors, onPress, showTargetAge = true, sortable = false }) => {
  const { t, english } = useCopy();
  const cardStyle = [styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }];

  if (note.kind === 'insight') {
    const insightContent = (
      <View style={styles.insightRow}>
        {!!note.icon && <Text style={styles.insightIcon}>{note.icon}</Text>}
        <Text style={[styles.insightBody, { color: themeColors.text.primary }]} numberOfLines={8}>
          {note.body}
        </Text>
      </View>
    );
    return sortable ? (
      <Sortable.Touchable
        onTap={onPress}
        style={cardStyle}
        accessibilityRole="button"
        accessibilityLabel={note.body}
        accessibilityHint={t('reorderNotes')}
      >
        {insightContent}
      </Sortable.Touchable>
    ) : (
      <TouchableOpacity style={cardStyle} onPress={onPress} activeOpacity={0.7}>
        {insightContent}
      </TouchableOpacity>
    );
  }

  // やりたいこと
  const done = !!note.doneAt;
  const timeLeft =
    !done && profile && note.targetAge !== undefined ? getWishTimeLeft(profile.birthday, note.targetAge, new Date(), english) : null;
  const ageLine = (() => {
    if (done) return t('noteAchievedDate', { date: formatWishDoneDate(note.doneAt!, new Date(), english) });
    if (note.targetAge === undefined || !showTargetAge) return null;
    // 期限を過ぎても「期限切れ」とは言わない。年齢だけを落ち着いた色で出す
    const age = t('noteByAge', { age: note.targetAge });
    if (!timeLeft || timeLeft.status === 'passed') return age;
    return `${age}${english ? ' · ' : '・'}${timeLeft.label}`;
  })();
  const ageColor = !done && timeLeft?.status === 'remaining' ? themeColors.primary : themeColors.text.secondary;

  const content = (
    <View style={styles.wishRow}>
        <View style={styles.wishMain}>
          <Text style={[styles.cardTitle, { color: done ? themeColors.text.secondary : themeColors.text.primary }]}>
            {note.title}
          </Text>
          {ageLine && (
            <View style={styles.metaRow}>
              {done && <Ionicons name="checkmark-circle" size={14} color={themeColors.primary} />}
              <Text style={[styles.metaText, styles.metaTextInRow, { color: done ? themeColors.primary : ageColor }]}>
                {ageLine}
              </Text>
            </View>
          )}
          {!done && !!note.nextStep && (
            <View style={[styles.nextStep, { backgroundColor: `${themeColors.primary}14` }]}>
              <Ionicons name="footsteps-outline" size={14} color={themeColors.primary} />
              <Text style={[styles.nextStepText, { color: themeColors.text.primary }]} numberOfLines={2}>
                {note.nextStep}
              </Text>
            </View>
          )}
          {!!note.body && (
            <Text style={[styles.cardSub, { color: themeColors.text.secondary }]} numberOfLines={2}>
              {note.body}
            </Text>
          )}
        </View>
        {note.cover && <DiaryPhotoThumb photo={note.cover} size={COVER_THUMB_SIZE} album="noteCover" />}
    </View>
  );
  if (sortable) {
    return (
      <Sortable.Touchable
        onTap={onPress}
        style={cardStyle}
        accessibilityRole="button"
        accessibilityLabel={note.title}
        accessibilityHint={t('reorderNotes')}
      >
        {content}
      </Sortable.Touchable>
    );
  }
  return (
    <TouchableOpacity style={cardStyle} onPress={onPress} activeOpacity={0.7}>
      {content}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    padding: spacing.lg,
    paddingVertical: spacing.lg + spacing.xs,
  },
  insightRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  insightIcon: {
    fontSize: 20,
    lineHeight: 24,
  },
  insightBody: {
    flex: 1,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 24,
    ...textBase,
  },
  metaText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginTop: 2,
    ...textBase,
  },
  cardTitle: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    lineHeight: 24,
    ...textBase,
  },
  cardSub: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 20,
    marginTop: spacing.sm,
    ...textBase,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  nextStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
    borderRadius: spacing.borderRadius.small,
  },
  nextStepText: {
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  metaTextInRow: {
    marginTop: 0,
  },
  wishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  wishMain: {
    flex: 1,
  },
});

export default NoteCard;
