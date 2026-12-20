import { useCopy } from '../i18n';
/**
 * LifeNotesContent - 人生ノートタブのTOP（設計: plans/notes-feature-design.md）
 *
 * ノート（気づき・やりたいこと）をカードで並べ、タップでその中身の画面（LifeNoteList）を開く。
 * 将来ユーザーが項目を増やせるようにするため、区分の切り替えタブではなく一覧にしている。
 * カードはアイコンと名前だけ（件数や中身の1行は出さない）。
 * カードは長押しでドラッグして並び替えられる（react-native-sortables）。並び順はアカウントで同期する（notesLayoutStorage）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import Sortable, { type SortableGridDragEndParams, type SortableGridRenderItem } from 'react-native-sortables';
import ScreenHeader from './common/ScreenHeader';
import { useTheme } from '../contexts/ThemeContext';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { loadNoteKindOrder, saveNoteKindOrder, syncNoteKindOrder } from '../utils/notesLayoutStorage';
import { NOTE_KIND_ICONS } from '../constants/lifeNotes';
import type { HomeScreenNavigationProp } from '../types/navigation';
import type { NoteKind } from '../types/note';
import { getColors, fonts, spacing, textBase } from '../theme';

interface LifeNotesContentProps {
  /** タブが表示中かどうか（表示されたタイミングで再読み込みする） */
  isActive: boolean;
}

const LifeNotesContent: React.FC<LifeNotesContentProps> = ({ isActive }) => {
  const navigation = useNavigation<HomeScreenNavigationProp>();
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const [order, setOrder] = useState<NoteKind[] | null>(null);

  // 並び順: まず端末のキャッシュで出し、表示されるたびにサーバーとそろえる
  useEffect(() => {
    let cancelled = false;
    void loadNoteKindOrder().then((saved) => {
      if (!cancelled) setOrder((current) => current ?? saved);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    void syncNoteKindOrder().then((synced) => {
      if (!cancelled) setOrder(synced);
    });
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  const handleDragStart = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const handleDragEnd = useCallback(({ data, fromIndex, toIndex }: SortableGridDragEndParams<NoteKind>) => {
    if (fromIndex === toIndex) return;
    setOrder(data);
    void saveNoteKindOrder(data);
    logAnalyticsEvent('notes_reordered', { kind: data[toIndex] });
  }, []);

  const renderItem = useCallback<SortableGridRenderItem<NoteKind>>(
    ({ item: kind }) => (
      <NoteKindCard
        kind={kind}
        themeColors={themeColors}
        onPress={() => navigation.navigate('LifeNoteList', { kind })}
      />
    ),
    [themeColors, navigation]
  );

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background }]}>
      <ScreenHeader
        title={t('notes')}
        rightAction={{ type: 'settings', onPress: () => navigation.navigate('Settings') }}
      />

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
        {/* タブは display:none で隠しているので、見えない間に並び替えグリッドを作ると
            寸法が取れずジェスチャーが効かなくなる。表示中だけ作る */}
        {order && isActive && (
          <>
            <Sortable.Grid
              columns={1}
              data={order}
              keyExtractor={(kind) => kind}
              renderItem={renderItem}
              rowGap={spacing.md}
              dragActivationDelay={300}
              activeItemScale={1.03}
              inactiveItemOpacity={0.6}
              overDrag="vertical"
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            />
            <Text style={[styles.reorderHint, { color: themeColors.text.placeholder }]}>
              {t('reorderNotes')}
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
};

// =============== ノート1冊のカード ===============

interface NoteKindCardProps {
  kind: NoteKind;
  themeColors: ReturnType<typeof getColors>;
  onPress: () => void;
}

const NoteKindCard: React.FC<NoteKindCardProps> = ({ kind, themeColors, onPress }) => {
  const { t } = useCopy();
  const label = t(kind === 'wish' ? 'noteWishes' : 'noteInsights');
  return (
    // 長押しはドラッグに使うので、タップは Sortable.Touchable で受ける（TouchableOpacity だとドラッグと取り合う）
    <Sortable.Touchable
      onTap={onPress}
      style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('reorderNotes')}
    >
      <View style={[styles.iconCircle, { backgroundColor: `${themeColors.primary}20` }]}>
        <Ionicons name={NOTE_KIND_ICONS[kind]} size={22} color={themeColors.primary} />
      </View>
      <Text style={[styles.cardTitle, { color: themeColors.text.primary }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={20} color={themeColors.text.placeholder} />
    </Sortable.Touchable>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.padding.screen,
  },
  reorderHint: {
    marginTop: spacing.lg,
    textAlign: 'center',
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    flex: 1,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
});

export default LifeNotesContent;
