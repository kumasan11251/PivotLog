import { useCopy } from '../../i18n';
/**
 * WishTimeline - やりたいことを「◯歳までに」ごとの年表で見せる
 *
 * 左に縦の線を1本引き、いちばん上に今の年齢、その下に年齢の点を近い順に並べる。
 * やりたいことは、その年齢の点の「上」（ひとつ前の点との間）に置く。線を上からたどると、
 * やりたいことを通ってその年齢に着く＝「◯歳までに」が位置で伝わるので、点には年齢だけを書く。
 * 達成したものは線の外の「達成したこと」にまとめる（年齢のない古いノートは線の下に「いつか」として出す）。
 *
 * カードは長押しでドラッグして並び替えられる（react-native-sortables）。年齢の点もグリッドの1行として並べ、
 * 点はドラッグできない（押しのけられるだけ）ので、点どうしの順は崩れない。離したら、カードは
 * すぐ下の点の年齢になる（resolveWishTimelineOrder）。
 * 期限を過ぎた区切りも「期限切れ」とは言わず、年齢だけを落ち着いた色で出す。
 */
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AnimatedRef } from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Sortable, { type SortableGridDragEndParams, type SortableGridRenderItem } from 'react-native-sortables';
import NoteCard from './NoteCard';
import {
  getFullAge,
  getWishTimeLeft,
  groupWishesForTimeline,
  resolveWishTimelineOrder,
  type WishTimelineRow,
} from '../../utils/lifeNotes';
import type { LifeNotesProfile } from '../../hooks/useLifeNotes';
import type { Note } from '../../types/note';
import { getColors, fonts, spacing, textBase } from '../../theme';

interface WishTimelineProps {
  notes: Note[];
  profile: LifeNotesProfile | null;
  themeColors: ReturnType<typeof getColors>;
  onPressNote: (note: Note) => void;
  /** 並び替えたとき。カードごとの新しい年齢と順番 */
  onReorder: (updates: Array<{ note: Note; targetAge: number; sortOrder: number }>) => void;
  /** ドラッグ中に画面の端で自動スクロールさせるための、外側の ScrollView */
  scrollableRef?: AnimatedRef<Animated.ScrollView>;
}

type Row = { type: 'card'; note: Note } | { type: 'age'; age: number };
const rowKey = (row: Row) => (row.type === 'card' ? `n:${row.note.id}` : `a:${row.age}`);

const RAIL_WIDTH = 20;
const DOT_SIZE = 12;
/** 年齢の点（区切り）は今の点より少し大きくする */
const AGE_DOT_SIZE = 16;

const WishTimeline: React.FC<WishTimelineProps> = ({
  notes,
  profile,
  themeColors,
  onPressNote,
  onReorder,
  scrollableRef,
}) => {
  const { t } = useCopy();
  const now = new Date();
  const sections = useMemo(() => groupWishesForTimeline(notes), [notes]);
  const ageSections = useMemo(
    () => sections.flatMap((section) => (section.type === 'age' ? [section] : [])),
    [sections]
  );
  const somedaySection = sections.find((section) => section.type === 'someday');
  const doneSection = sections.find((section) => section.type === 'done');

  // 並び替える行: 年齢ごとに「カード…→その年齢の点」
  const rows = useMemo<Row[]>(
    () =>
      ageSections.flatMap((section) => [
        ...section.notes.map((note): Row => ({ type: 'card', note })),
        { type: 'age', age: section.age } as Row,
      ]),
    [ageSections]
  );
  const lastAge = ageSections.length > 0 ? ageSections[ageSections.length - 1].age : null;

  const handleDragStart = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleDragEnd = useCallback(
    ({ data, fromIndex, toIndex }: SortableGridDragEndParams<Row>) => {
      if (fromIndex === toIndex) return;
      const resolved = resolveWishTimelineOrder(
        data.map((row): WishTimelineRow => (row.type === 'card' ? { type: 'card', id: row.note.id } : row))
      );
      const updates = data.flatMap((row) => {
        if (row.type !== 'card') return [];
        const next = resolved.get(row.note.id);
        return next ? [{ note: row.note, ...next }] : [];
      });
      onReorder(updates);
    },
    [onReorder]
  );

  const renderRow = useCallback<SortableGridRenderItem<Row>>(
    ({ item }) => {
      if (item.type === 'card') {
        return (
          <Sortable.Handle>
            <View style={[styles.row, styles.cardsRow]}>
              <View style={styles.rail} />
              <View style={styles.sectionBody}>
                <NoteCard
                  note={item.note}
                  profile={profile}
                  themeColors={themeColors}
                  onPress={() => onPressNote(item.note)}
                  showTargetAge={false}
                  sortable
                />
              </View>
            </View>
          </Sortable.Handle>
        );
      }
      const timeLeft = profile ? getWishTimeLeft(profile.birthday, item.age, new Date()) : null;
      const isRemaining = timeLeft?.status === 'remaining';
      const dotColor = isRemaining ? themeColors.primary : themeColors.text.placeholder;
      return (
        // 年齢の点はドラッグできない（カードに押しのけられるだけ）
        <Sortable.Handle mode="non-draggable">
          <View style={[styles.row, styles.ageRow]}>
            <View style={[styles.rail, styles.ageRail]}>
              <View style={[styles.ageDot, { backgroundColor: themeColors.surface, borderColor: dotColor }]}>
                <View style={[styles.ageDotCore, { backgroundColor: dotColor }]} />
              </View>
              {/* 最後の点では、点より下の線を背景色で隠して、線をここで終わらせる */}
              {item.age === lastAge && (
                <View style={[styles.lineCover, { backgroundColor: themeColors.background }]} />
              )}
            </View>
            <Text style={[styles.ageText, { color: isRemaining ? themeColors.text.primary : themeColors.text.secondary }]}>
              {t('noteAge', { age: item.age })}
            </Text>
          </View>
        </Sortable.Handle>
      );
    },
    [profile, themeColors, onPressNote, lastAge, t]
  );

  const renderCards = (list: Note[], showTargetAge: boolean) => (
    <View style={styles.cards}>
      {list.map((note) => (
        <NoteCard
          key={note.id}
          note={note}
          profile={profile}
          themeColors={themeColors}
          onPress={() => onPressNote(note)}
          showTargetAge={showTargetAge}
        />
      ))}
    </View>
  );

  return (
    <View>
      {ageSections.length > 0 && (
        <View>
          {/* 縦の線。いちばん上の「今」の点から、最後の年齢の点まで */}
          <View style={[styles.line, { backgroundColor: themeColors.border }]} />

          {profile && (
            <View style={styles.row}>
              <View style={styles.rail}>
                <View style={[styles.nowDot, { backgroundColor: themeColors.primary }]} />
              </View>
              <Text style={[styles.nowText, { color: themeColors.primary }]}>
                {t('noteAgeNow', { age: getFullAge(profile.birthday, now) })}
              </Text>
            </View>
          )}

          <Sortable.Grid
            columns={1}
            data={rows}
            keyExtractor={rowKey}
            renderItem={renderRow}
            customHandle
            dragActivationDelay={300}
            activeItemScale={1.03}
            inactiveItemOpacity={1}
            // 既定では項目が1つずつ拡大しながら現れ、高さが決まるたびに位置もアニメーションする。
            // 画面を開いた瞬間に一覧が動き回って見えるので、出てくる演出は付けず、位置の動きは並び替え中だけにする
            itemEntering={null}
            itemsLayoutTransitionMode="reorder"
            overDrag="vertical"
            scrollableRef={scrollableRef}
            autoScrollEnabled={!!scrollableRef}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          />
        </View>
      )}

      {somedaySection && (
        <View style={[styles.doneSection, ageSections.length > 0 && styles.doneSectionSpaced]}>
          <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>{t('noteSomeday')}</Text>
          {renderCards(somedaySection.notes, false)}
        </View>
      )}

      {doneSection && (
        <View style={[styles.doneSection, (ageSections.length > 0 || !!somedaySection) && styles.doneSectionSpaced]}>
          <View style={styles.doneHeader}>
            <Ionicons name="checkmark-circle" size={16} color={themeColors.primary} />
            <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>{t('noteAchieved')}</Text>
          </View>
          {renderCards(doneSection.notes, true)}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  line: {
    position: 'absolute',
    left: RAIL_WIDTH / 2 - 1,
    top: spacing.sm,
    bottom: 0,
    width: 2,
  },
  row: {
    flexDirection: 'row',
  },
  // 点とカードの間の余白は、カードの上も下も同じにそろえる
  cardsRow: {
    marginTop: spacing.lg,
  },
  ageRow: {
    marginTop: spacing.lg,
    alignItems: 'center',
  },
  rail: {
    width: RAIL_WIDTH,
    alignItems: 'center',
    marginRight: spacing.md,
  },
  nowDot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    marginTop: 4,
  },
  nowText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  ageRail: {
    alignSelf: 'stretch',
    justifyContent: 'center',
  },
  ageDot: {
    width: AGE_DOT_SIZE,
    height: AGE_DOT_SIZE,
    borderRadius: AGE_DOT_SIZE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  ageDotCore: {
    width: AGE_DOT_SIZE - 10,
    height: AGE_DOT_SIZE - 10,
    borderRadius: (AGE_DOT_SIZE - 10) / 2,
  },
  ageText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  lineCover: {
    position: 'absolute',
    top: '50%',
    marginTop: AGE_DOT_SIZE / 2,
    bottom: 0,
    width: RAIL_WIDTH,
  },
  sectionBody: {
    flex: 1,
  },
  sectionTitle: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  cards: {
    gap: spacing.md,
  },
  doneSection: {
    gap: spacing.md,
  },
  doneSectionSpaced: {
    marginTop: spacing.xxl,
  },
  doneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
});

export default WishTimeline;
