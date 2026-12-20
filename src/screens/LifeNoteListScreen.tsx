import { useCopy } from '../i18n';
/**
 * LifeNoteListScreen - 人生ノートの1冊（気づき／やりたいこと）の中身（設計: plans/notes-feature-design.md）
 *
 * 人生ノートタブのTOPでノートを選ぶと、タブバーの上に重ねてこの画面を開く。
 * 無料は FREE_NOTE_LIMITS 件まで。上限に当たったら書くシートの代わりに上限カードを出す。
 * 解約後に上限を超えていても、書いたものは読む・直す・消す・できた印を付けるができる（足せないだけ）。
 * 気づきは長押しで並び替えられ、上の「今日の視点に出す」をオンにすると、毎日ひとつがホームの「今日の視点」に出る
 * （プレミアムだけ。無料はスイッチを押すとペイウォール）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Sortable from 'react-native-sortables';
import Animated, { useAnimatedRef } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import ScreenHeader from '../components/common/ScreenHeader';
import WelcomeOfferNotice from '../components/common/WelcomeOfferNotice';
import NoteCard from '../components/notes/NoteCard';
import { WishAchievedOverlay } from '../components/notes/AchievementEffects';
import NoteEditorModal, { type NoteEditorResult } from '../components/notes/NoteEditorModal';
import NoteLimitModal from '../components/notes/NoteLimitModal';
import WishTimeline from '../components/notes/WishTimeline';
import { useTheme } from '../contexts/ThemeContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { useLifeNotes } from '../hooks/useLifeNotes';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { getNoteQuota, sortNotesForDisplay } from '../utils/lifeNotes';
import { loadInsightPerspectiveState, setInsightPerspectiveEnabled } from '../utils/insightPerspectiveStorage';
import type { LifeNoteListScreenNavigationProp, RootStackParamList } from '../types/navigation';
import type { Note } from '../types/note';
import { getColors, fonts, spacing, textBase } from '../theme';

const FAB_SIZE = 60;

type LifeNoteListRoute = RouteProp<RootStackParamList, 'LifeNoteList'>;

const LifeNoteListScreen: React.FC = () => {
  const navigation = useNavigation<LifeNoteListScreenNavigationProp>();
  const { kind } = useRoute<LifeNoteListRoute>().params;
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const { isPremium, isLoading: isSubscriptionLoading } = useSubscription();
  const { notes, isLoading, profile, addNote, updateNote, reorderWishes, reorderInsights, removeNote } = useLifeNotes();
  // やりたいことのドラッグ中に、画面の端で自動スクロールさせる
  const scrollRef = useAnimatedRef<Animated.ScrollView>();

  // editor: undefined=閉じている / null=新しく書く / Note=直す
  const [editingNote, setEditingNote] = useState<Note | null | undefined>(undefined);
  const [isLimitVisible, setLimitVisible] = useState(false);

  // 判定が確定するまで新規追加とプレミアムへの案内を待つ
  const quota = getNoteQuota(notes, kind, isPremium || isSubscriptionLoading);
  const visibleNotes = useMemo(() => sortNotesForDisplay(notes, kind), [notes, kind]);
  // 気づきを「今日の視点」に出すか（端末の設定。プレミアムでないときはオフとして見せる）
  const [perspectiveEnabled, setPerspectiveEnabled] = useState(false);
  useEffect(() => {
    if (kind !== 'insight') return;
    void loadInsightPerspectiveState().then((state) => setPerspectiveEnabled(state.enabled));
  }, [kind]);
  const handleTogglePerspective = (value: boolean) => {
    if (!isPremium) {
      logAnalyticsEvent('insight_perspective_toggled', { enabled: 1, locked: 1 });
      navigation.navigate('Paywall', { source: 'insight_perspective' });
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setPerspectiveEnabled(value);
    void setInsightPerspectiveEnabled(value);
    logAnalyticsEvent('insight_perspective_toggled', { enabled: value ? 1 : 0, locked: 0 });
  };

  const label = t(kind === 'wish' ? 'noteWishes' : 'noteInsights');
  const emptyExample = t(kind === 'wish' ? 'noteWishExample' : 'noteInsightExample');

  const handleAdd = () => {
    if (!quota.canAdd) {
      setLimitVisible(true);
      return;
    }
    setEditingNote(null);
  };

  // 達成したときのお祝い（null=出さない）
  const [achieved, setAchieved] = useState<{ title: string; stepCount: number } | null>(null);
  const closeAchieved = useCallback(() => setAchieved(null), []);

  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const persist = async (write: () => Promise<void>) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    try {
      await write();
      setEditingNote(undefined);
      return true;
    } catch {
      Alert.alert(t('noteSaveError'), t('noteSaveHelp'));
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = async ({ input, targetAge, doneAt, nextStep, steps, cover }: NoteEditorResult) => {
    const note = editingNote;
    if (!note && !quota.canAdd) {
      Alert.alert(t('noteAtLimit'), t('noteAtLimitHelp'));
      return false;
    }
    return persist(async () => {
      if (note) {
        const plan = nextStep !== undefined && steps !== undefined ? { nextStep, steps } : undefined;
        if (await updateNote(note, input, targetAge, doneAt, plan, cover)) {
          logAnalyticsEvent('note_wish_done');
          const celebration = { title: input.title.trim(), stepCount: steps?.length ?? note.steps?.length ?? 0 };
          setTimeout(() => setAchieved(celebration), 450);
        }
        return;
      }
      await addNote(kind, input, { targetAge: targetAge ?? undefined, nextStep, steps, cover: cover ?? undefined });
      logAnalyticsEvent('note_created', { kind, from: 'notes_tab', note_count: quota.count + 1, is_premium: isPremium ? 1 : 0 });
    });
  };

  // 無料の人が表紙の「写真を追加」を押した: 書いていた内容は保存して閉じ、閉じきってからペイウォールへ
  const handleOpenCoverPaywall = async (result: NoteEditorResult | null) => {
    if (result) {
      if (await handleSubmit(result) === false) return;
    } else {
      setEditingNote(undefined);
    }
    setTimeout(() => navigation.navigate('Paywall', { source: 'note_cover' }), 450);
  };


  const handleUpgrade = () => {
    setLimitVisible(false);
    navigation.navigate('Paywall', { source: kind === 'wish' ? 'wish_limit' : 'notes_limit' });
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['top', 'left', 'right']}>
      <ScreenHeader title={label} leftAction={{ type: 'backIcon', onPress: () => navigation.goBack() }} />

      <Animated.ScrollView ref={scrollRef} style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
        {quota.limit !== null && (
          <Text style={[styles.quotaText, { color: themeColors.text.secondary }]}>
            {quota.count > quota.limit
              ? (english ? `Saved: ${quota.count} (free limit: ${quota.limit})` : `保存済み ${quota.count}件（無料枠は${quota.limit}件）`)
              : (english ? `Free plan: ${quota.count} / ${quota.limit}` : `無料枠  ${quota.count} / ${quota.limit}件`)}
          </Text>
        )}

        <WelcomeOfferNotice
          source={kind === 'wish' ? 'wish_limit' : 'notes_limit'}
          enabled={!isLoading && !quota.canAdd && editingNote === undefined}
        />

        {kind === 'insight' && (
          <View style={[styles.perspectiveRow, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
            <View style={styles.perspectiveText}>
              <View style={styles.perspectiveTitleRow}>
                <Text style={[styles.perspectiveTitle, { color: themeColors.text.primary }]}>{t('notePerspective')}</Text>
                {!isPremium && !isSubscriptionLoading && (
                  <Ionicons name="lock-closed-outline" size={14} color={themeColors.text.secondary} />
                )}
              </View>
              <Text style={[styles.perspectiveSub, { color: themeColors.text.secondary }]}>
                {t('notePerspectiveHelp')}
              </Text>
            </View>
            <Switch
              value={isPremium && perspectiveEnabled}
              disabled={isSubscriptionLoading}
              onValueChange={handleTogglePerspective}
              trackColor={{ false: themeColors.border, true: themeColors.primary }}
              thumbColor="#FFFFFF"
              accessibilityLabel={t('notePerspectiveA11y')}
            />
          </View>
        )}

        {!isLoading && visibleNotes.length === 0 && (
          <View style={styles.empty}>
            {/* 入力欄に見えないよう、枠を付けずに文字だけで例を出す */}
            <Text style={[styles.exampleLabel, { color: themeColors.text.secondary }]}>{t('noteExample')}</Text>
            <Text style={[styles.exampleText, { color: themeColors.text.secondary }]}>{english ? `“${emptyExample}”` : `「${emptyExample}」`}</Text>
          </View>
        )}

        {/* 読み込み前に描くと、空の一覧から中身に入れ替わる瞬間にカードが動いて見えるので、読み終えてから描く */}
        {isLoading ? null : kind === 'wish' ? (
          <WishTimeline
            notes={visibleNotes}
            profile={profile}
            themeColors={themeColors}
            onPressNote={setEditingNote}
            onReorder={(updates) => {
              void reorderWishes(updates);
              logAnalyticsEvent('wish_reordered', {
                age_changed: updates.some(({ note, targetAge }) => note.targetAge !== targetAge) ? 1 : 0,
              });
            }}
            scrollableRef={scrollRef}
          />
        ) : (
          <Sortable.Grid
            columns={1}
            data={visibleNotes}
            keyExtractor={(note) => note.id}
            renderItem={({ item }) => (
              <NoteCard
                note={item}
                profile={profile}
                themeColors={themeColors}
                onPress={() => setEditingNote(item)}
                sortable
              />
            )}
            rowGap={spacing.md}
            dragActivationDelay={300}
            activeItemScale={1.03}
            inactiveItemOpacity={1}
            itemEntering={null}
            itemsLayoutTransitionMode="reorder"
            overDrag="vertical"
            scrollableRef={scrollRef}
            autoScrollEnabled
            onDragStart={() => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
            onDragEnd={({ data, fromIndex, toIndex }) => {
              if (fromIndex === toIndex) return;
              void reorderInsights(data);
              logAnalyticsEvent('insight_reordered');
            }}
          />
        )}
      </Animated.ScrollView>

      <SafeAreaView edges={['bottom']} style={styles.fabWrapper} pointerEvents="box-none">
        <TouchableOpacity
          style={[styles.fab, { backgroundColor: themeColors.primary }]}
          disabled={isLoading || isSubscriptionLoading}
          onPress={handleAdd}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={(english ? `Add a note` : `${label}を書く`)}
        >
          <Ionicons name="add" size={34} color={themeColors.text.inverse} />
        </TouchableOpacity>
      </SafeAreaView>

      <NoteEditorModal
        saving={saving}
        visible={editingNote !== undefined}
        kind={kind}
        note={editingNote ?? null}
        profile={profile}
        onClose={() => setEditingNote(undefined)}
        onSubmit={(result) => void handleSubmit(result)}
        onDelete={editingNote ? () => persist(() => removeNote(editingNote)) : undefined}
        onOpenCoverPaywall={(result) => void handleOpenCoverPaywall(result)}
      />
      <NoteLimitModal kind={isLimitVisible ? kind : null} onClose={() => setLimitVisible(false)} onUpgrade={handleUpgrade} />
      <WishAchievedOverlay
        title={achieved?.title ?? null}
        stepCount={achieved?.stepCount ?? 0}
        themeColors={themeColors}
        onClose={closeAchieved}
      />
    </SafeAreaView>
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
    paddingBottom: FAB_SIZE + spacing.xxl * 2,
    gap: spacing.md,
  },
  quotaText: {
    alignSelf: 'flex-end',
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  perspectiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    padding: spacing.md,
    paddingLeft: spacing.lg,
  },
  perspectiveText: {
    flex: 1,
    gap: 2,
  },
  perspectiveTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  perspectiveTitle: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  perspectiveSub: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    ...textBase,
  },
  empty: {
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xxl,
  },
  exampleLabel: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  exampleText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    textAlign: 'center',
    ...textBase,
  },
  fabWrapper: {
    position: 'absolute',
    right: spacing.padding.screen,
    bottom: spacing.lg,
  },
  fab: {
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
});

export default LifeNoteListScreen;
