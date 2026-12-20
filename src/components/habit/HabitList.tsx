import { useCopy } from '../../i18n';
import React, { useState, useEffect, useMemo, useRef, forwardRef, useImperativeHandle } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, Alert, Keyboard, Animated, Easing } from 'react-native';
import { Ionicons, Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { MAX_HABIT_TITLE_LENGTH } from '../../types/habit';
import HabitCheckIcon from './HabitCheckIcon';
import HabitSuggestions from './HabitSuggestions';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

/** リストが扱う項目の最小の形（日次の HabitItem・週次の WeeklyGoal の両方が満たす） */
export interface HabitListItem {
  id: string;
  title: string;
  completed: boolean;
}

export interface HabitListHandle {
  /** 入力中・編集中の内容を確定して閉じる（日付切り替え前などに呼ぶ） */
  commitPending: () => void;
  /** 追加入力行を開いてフォーカスする（枠が埋まっているときは何もしない） */
  startAdding: () => void;
}

interface HabitListProps<T extends HabitListItem> {
  items: T[];
  canAdd: boolean;
  maxCount: number;
  /** 完了チェックできるか（未来の日・週では false） */
  canToggle: boolean;
  /** 追加入力欄のプレースホルダーの元になる語（例: やりとげたいこと） */
  itemNoun: string;
  /** 削除確認ダイアログで「〜から削除します」に入る語（例: 今日のやりとげたいこと） */
  removeContextLabel: string;
  /** 引き継ぎ候補（省略時は候補セクションを出さない） */
  suggestions?: T[];
  /** 引き継ぎ候補の見出し（例: 最近の項目から） */
  suggestionLabel?: string;
  onAdd: (title: string) => boolean;
  /** 候補の「すべて追加」。省略時はリンクを出さない */
  onAddMany?: (titles: string[]) => number;
  onToggle: (id: string) => void;
  onUpdateTitle: (id: string, title: string) => boolean;
  onRemove: (id: string) => void;
  /** ユーザーのチェック操作で全項目が完了した瞬間に呼ばれる（親側の演出用） */
  onAllCompleted?: () => void;
  /** カード上部に置く見出し（親が日付ラベルや達成数を組み立てて渡す） */
  header?: React.ReactNode;
  /** カード最下段（細線の下）に置く要素。週次の「先週の目標から／ふりかえりから」の候補など */
  footer?: React.ReactNode;
  /** カードに薄い primary の塗りを重ね、日次のカードより一段控えた見え方にする（週次用） */
  tinted?: boolean;
  /** 追加・編集の入力欄がフォーカスされたとき、その行の View を渡す（親がキーボードを避けてスクロールする用） */
  onInputFocus?: (rowRef: React.RefObject<View | null>) => void;
  /** 入力欄のフォーカスが外れたとき */
  onInputBlur?: () => void;
}

/**
 * 習慣項目のリスト（チェック・その場で編集・＋で追加・引き継ぎ候補）
 * 見出し・項目・追加行を1枚の白いカードにまとめ、項目は枠なしの行を細線で区切る（記録一覧のカードと同じ文法）。
 * 引き継ぎ候補はカードの中の最下段（細線の下）に置き、どのカードに入る候補なのかが見た目で迷わないようにする
 */
const HabitListInner = <T extends HabitListItem>(
  {
    items,
    canAdd,
    maxCount,
    canToggle,
    itemNoun,
    removeContextLabel,
    suggestions = [],
    suggestionLabel = '',
    onAdd,
    onAddMany,
    onToggle,
    onUpdateTitle,
    onRemove,
    onAllCompleted,
    header,
    footer,
    tinted = false,
    onInputFocus,
    onInputBlur,
  }: HabitListProps<T>,
  ref: React.ForwardedRef<HabitListHandle>
) => {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const reduceMotion = useReduceMotion();

  // 直前にユーザーがチェックした項目ID（その項目のチェックマークだけ弾ませる）
  // アイコン側は「未完了→完了」の遷移時にしか動かないので、初回表示や日付切り替えでは弾まない
  const [lastCheckedId, setLastCheckedId] = useState<string | null>(null);
  // 全項目完了時にリスト全体へ広がる淡い光
  const glowAnim = useMemo(() => new Animated.Value(0), []);

  const runCompletionGlow = () => {
    if (reduceMotion) return;
    glowAnim.setValue(0);
    Animated.sequence([
      Animated.timing(glowAnim, {
        toValue: 1,
        duration: 260,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(glowAnim, {
        toValue: 0,
        duration: 700,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  };

  // チェック操作: 完了にするときだけ軽い手触りを返し、全項目が揃った瞬間は少し大きめに喜ぶ
  const handleToggle = (item: T) => {
    Keyboard.dismiss();
    if (item.completed) {
      onToggle(item.id);
      return;
    }
    const willCompleteAll = items.every((other) => other.completed || other.id === item.id);
    setLastCheckedId(item.id);
    if (willCompleteAll) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      runCompletionGlow();
      onAllCompleted?.();
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    onToggle(item.id);
  };

  // 新規追加の状態（＋を押したときだけ入力行を表示する）
  const [isAdding, setIsAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const addInputRef = useRef<TextInput>(null);
  // 入力行の View（親がキーボードに隠れない位置までスクロールするために測る）
  const addRowRef = useRef<View>(null);
  // blur と完了キーが連続で発火しても二重追加しないよう、最新値を同期的に保持する
  const draftRef = useRef('');
  const updateDraft = (text: string) => {
    draftRef.current = text;
    setDraft(text);
  };

  // インライン編集の状態
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const editInputRef = useRef<TextInput>(null);
  const editRowRef = useRef<View>(null);

  // 編集対象が一覧に存在する場合のみ編集中とみなす（切り替え後の取り残しを防ぐ）
  const isEditing = editingId !== null && items.some((item) => item.id === editingId);

  useEffect(() => {
    if (editingId) {
      const timer = setTimeout(() => editInputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [editingId]);

  useEffect(() => {
    if (isAdding) {
      const timer = setTimeout(() => addInputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [isAdding]);

  const startAdding = () => {
    if (!canAdd) return;
    if (editingId) closeEditing();
    updateDraft('');
    setIsAdding(true);
  };

  // 入力行を閉じる。完了キーなどで閉じると、フォーカス中の TextInput がアンマウントされて
  // onBlur が届かないので、ここで必ず親へ「入力が終わった」と伝える（重複呼び出しは無害）
  // （伝え忘れると親の「入力中」判定が残り、カードの左右スワイプが効かなくなる）
  const closeAdding = () => {
    setIsAdding(false);
    onInputBlur?.();
  };

  // 入力内容を項目として確定（空なら何もしない）
  const commitDraft = (): boolean => {
    const text = draftRef.current;
    if (!text.trim()) return false;
    const added = onAdd(text);
    if (added) updateDraft('');
    return added;
  };

  // 完了キー: 追加して、まだ枠が残っていれば続けて入力できる状態を保つ
  const handleAddSubmit = () => {
    commitDraft();
    if (items.length + 1 >= maxCount) {
      closeAdding();
    }
  };

  // 入力エリア外のタップ（blur）: 追加して入力行を閉じる
  const handleAddBlur = () => {
    onInputBlur?.();
    commitDraft();
    closeAdding();
  };

  const startEditing = (item: T) => {
    if (isAdding) {
      commitDraft();
      closeAdding();
    }
    setEditingId(item.id);
    setEditDraft(item.title);
  };

  // 編集行を閉じる（closeAdding と同じ理由で onInputBlur を必ず呼ぶ）
  const closeEditing = () => {
    setEditingId(null);
    setEditDraft('');
    onInputBlur?.();
  };

  // 編集開始時は全選択ではなく文末にカーソルを置く（語尾の修正や追記が多いので、うっかり全文を消さないように）
  // ネイティブ側の初期カーソル配置に上書きされないよう、フォーカス直後に一拍おいて設定する
  const handleEditFocus = () => {
    onInputFocus?.(editRowRef);
    const end = editDraft.length;
    setTimeout(() => editInputRef.current?.setSelection(end, end), 0);
  };

  // 完了キー: 文字があれば保存、すべて消していれば意図的な操作とみなして削除
  const handleEditSubmit = () => {
    if (editingId) {
      if (editDraft.trim()) {
        onUpdateTitle(editingId, editDraft);
      } else {
        onRemove(editingId);
      }
    }
    closeEditing();
  };

  // 入力エリア外のタップ（blur）: 文字があれば保存、空なら元の文言のまま戻す
  const handleEditBlur = () => {
    onInputBlur?.();
    if (editingId && editDraft.trim()) {
      onUpdateTitle(editingId, editDraft);
    }
    closeEditing();
  };

  useImperativeHandle(ref, () => ({
    commitPending: () => {
      if (draftRef.current.trim()) {
        onAdd(draftRef.current);
      }
      updateDraft('');
      closeAdding();
      if (editingId && editDraft.trim()) {
        onUpdateTitle(editingId, editDraft);
      }
      closeEditing();
    },
    startAdding,
  }));

  const confirmRemove = (item: T) => {
    // ダイアログの裏でキーボードが閉じたり戻ったりして背面が上下に動かないよう、
    // 先に編集を確定して（blur で保存・編集終了）キーボードを閉じてから確認を出す
    editInputRef.current?.blur();
    Keyboard.dismiss();
    Alert.alert(t('removeHabit'), (english ? `Remove “${item.title}” from ${removeContextLabel}?` : `「${item.title}」を${removeContextLabel}から削除します。`), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('deleteEntry'),
        style: 'destructive',
        onPress: () => {
          closeEditing();
          onRemove(item.id);
        },
      },
    ]);
  };

  const handleAddSuggestion = (item: T) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onAdd(item.title);
  };

  const handleAddAllSuggestions = onAddMany
    ? () => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onAddMany(suggestions.map((item) => item.title));
      }
    : undefined;

  // 編集中・入力中の行はうすい下地で示す（枠線だとカード内の細線とぶつかる）
  const editingRowStyle = { backgroundColor: `${themeColors.primary}1A` };
  const separatorStyle = { borderTopColor: themeColors.border };

  const renderEditingItem = (item: T, withSeparator: boolean) => (
    <View
      key={item.id}
      ref={editRowRef}
      style={[
        styles.itemRow,
        withSeparator && [styles.separator, separatorStyle],
        styles.itemRowEditing,
        !withSeparator && styles.itemRowEditingFirst,
        editingRowStyle,
      ]}
    >
      <Feather name="edit-3" size={20} color={themeColors.primary} />
      <TextInput
        ref={editInputRef}
        style={[styles.editInput, { color: themeColors.text.primary }]}
        value={editDraft}
        onChangeText={setEditDraft}
        placeholder={item.title}
        placeholderTextColor={themeColors.text.placeholder}
        maxLength={MAX_HABIT_TITLE_LENGTH}
        returnKeyType="done"
        onSubmitEditing={handleEditSubmit}
        onFocus={handleEditFocus}
        onBlur={handleEditBlur}
      />
      <Pressable
        onPress={() => confirmRemove(item)}
        hitSlop={8}
        style={styles.iconButton}
        accessibilityRole="button"
        accessibilityLabel={t('deleteEntry')}
      >
        <Ionicons name="trash-outline" size={20} color={themeColors.text.secondary} />
      </Pressable>
    </View>
  );

  const renderItem = (item: T, index: number) => {
    const withSeparator = index > 0;
    if (item.id === editingId) return renderEditingItem(item, withSeparator);
    return (
      <Pressable
        key={item.id}
        onPress={() => handleToggle(item)}
        disabled={!canToggle}
        style={({ pressed }) => [
          styles.itemRow,
          withSeparator && [styles.separator, separatorStyle],
          pressed && styles.pressed,
        ]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.completed }}
        accessibilityLabel={item.title}
      >
        <HabitCheckIcon
          completed={item.completed}
          color={item.completed ? themeColors.primary : themeColors.text.secondary}
          shouldAnimate={lastCheckedId === item.id}
          reduceMotion={reduceMotion}
        />
        <Text
          style={[
            styles.itemTitle,
            { color: item.completed ? themeColors.text.secondary : themeColors.text.primary },
            item.completed && styles.itemTitleCompleted,
          ]}
          numberOfLines={2}
        >
          {item.title}
        </Text>
        <Pressable
          onPress={() => startEditing(item)}
          hitSlop={12}
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel={t('editHabit')}
        >
          <Feather name="edit-3" size={17} color={themeColors.text.secondary} />
        </Pressable>
      </Pressable>
    );
  };

  const showControls = canAdd && !isAdding && !isEditing;
  const hasItems = items.length > 0;
  // 見出しの下に何か行が続くときだけ、見出しとの間に細線を引く
  const hasBody = hasItems || isAdding || showControls;
  const hasSuggestions = showControls && suggestions.length > 0;
  // 項目があるときは、追加ボタンを細線の下（足すための段）に「＋」だけで置き、線の上を書いた項目だけにする。
  // 0件のときは何を押せばいいか迷わないよう、項目エリアに文字つきのボタンを出す
  const showAddButton = showControls && !hasItems;
  const showPlusButton = showControls && hasItems;
  const hasFooter = hasSuggestions || !!footer || showPlusButton;

  const plusButton = (
    <Pressable
      onPress={() => startAdding()}
      hitSlop={8}
      style={({ pressed }) => [
        styles.plusButton,
        { backgroundColor: `${themeColors.primary}1A` },
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={(english ? `Add goal` : `${itemNoun}を追加`)}
    >
      <Ionicons name="add" size={20} color={themeColors.primary} />
    </Pressable>
  );

  return (
    <View>
      <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
        {tinted && <CardTint />}
        {header && (
          <View
            style={[styles.header, hasBody && [styles.headerWithBody, { borderBottomColor: themeColors.border }]]}
          >
            {header}
          </View>
        )}

        {items.map(renderItem)}

        {canAdd && isAdding && (
          <View
            ref={addRowRef}
            style={[
              styles.itemRow,
              hasItems && [styles.separator, separatorStyle],
              styles.itemRowEditing,
              !hasItems && styles.itemRowEditingFirst,
              editingRowStyle,
            ]}
          >
            <Ionicons name="ellipse-outline" size={20} color={themeColors.text.placeholder} />
            <TextInput
              ref={addInputRef}
              style={[styles.editInput, { color: themeColors.text.primary }]}
              value={draft}
              onChangeText={updateDraft}
              placeholder={(english ? `${itemNoun} (${items.length + 1}/${maxCount})` : `${itemNoun}（${items.length + 1}/${maxCount}）`)}
              placeholderTextColor={themeColors.text.placeholder}
              maxLength={MAX_HABIT_TITLE_LENGTH}
              returnKeyType="done"
              onSubmitEditing={handleAddSubmit}
              onFocus={() => onInputFocus?.(addRowRef)}
              onBlur={handleAddBlur}
              submitBehavior="submit"
            />
          </View>
        )}

        {showAddButton && (
          <Pressable
            onPress={() => startAdding()}
            hitSlop={8}
            style={({ pressed }) => [
              styles.addButton,
              { borderColor: themeColors.primary },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={(english ? `Add goal` : `${itemNoun}を追加`)}
          >
            {/*
              項目の行と見間違えないよう、区切り線ではなく点線の枠で「空いている場所」として見せる。
              残り数は「埋めなければ」と感じさせるので出さない（書くのは任意。ひとつからでいい）
            */}
            <Ionicons name="add" size={20} color={themeColors.primary} />
            <Text style={[styles.addButtonLabel, { color: themeColors.primary }]}>{t('addGoal')}</Text>
          </Pressable>
        )}

        {/* 候補チップなど、項目の下に続く補助情報。細線で行と区切る */}
        {hasFooter && (
          <View style={[styles.footer, separatorStyle, showAddButton && styles.footerAfterAddButton]}>
            {/* 候補が無いときは「＋」だけを右端に置く（候補があれば候補の見出し行の右端に入れる） */}
            {showPlusButton && !hasSuggestions && <View style={styles.plusRow}>{plusButton}</View>}
            {hasSuggestions && (
              <HabitSuggestions
                label={suggestionLabel}
                items={suggestions}
                onPressItem={handleAddSuggestion}
                onAddAll={handleAddAllSuggestions}
                accessory={showPlusButton ? plusButton : undefined}
              />
            )}
            {footer}
          </View>
        )}

        {/* 全項目完了時にカード全体へ広がる淡い光 */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.completionGlow,
            {
              backgroundColor: themeColors.primary,
              opacity: glowAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.14] }),
            },
          ]}
        />
      </View>
    </View>
  );
};

/**
 * カードの背景に重ねる薄い primary の塗り
 * 週次のカードを日次より一段控えて見せ、2枚のカードの役割（背景にある週の意図／主役の今日）を色で伝える。
 * 半透明の背景色を直接使わず surface の上に重ねることで、ダークモードでも同じ強さで乗る
 */
export const CardTint: React.FC = () => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  return <View pointerEvents="none" style={[styles.cardTint, { backgroundColor: themeColors.primary }]} />;
};

// ジェネリックを保ったまま forwardRef する（日次は HabitItem、週次は WeeklyGoal を渡せる）
const HabitList = forwardRef(HabitListInner) as <T extends HabitListItem>(
  props: HabitListProps<T> & { ref?: React.Ref<HabitListHandle> }
) => React.ReactElement | null;

const styles = StyleSheet.create({
  card: {
    borderRadius: spacing.borderRadius.medium,
    borderWidth: spacing.borderWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    // 入力行の下地（左右 sm 分だけ外へ出る）とカード端の余白を上下左右で揃える
    paddingBottom: spacing.sm,
    overflow: 'hidden',
  },
  header: {},
  headerWithBody: {
    borderBottomWidth: spacing.borderWidth,
  },
  cardTint: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    opacity: 0.1,
  },
  // 候補チップの段。行との間に細線、複数の候補セクションは lg 空ける
  footer: {
    borderTopWidth: spacing.borderWidth,
    // 線の上は直前の項目行の paddingVertical（md）に任せ、項目どうしの細線と同じ上下の余白にする。
    // 線の下は広めにとり、候補は本文の続きではなく「おまけ」として見せる
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
    gap: spacing.lg,
  },
  // 0件の追加ボタンの下に来るときは、ボタンの上の余白（sm ＋ lg）と揃える
  footerAfterAddButton: {
    marginTop: spacing.lg,
  },
  completionGlow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    minHeight: 56,
  },
  separator: {
    borderTopWidth: spacing.borderWidth,
  },
  itemRowEditing: {
    borderRadius: spacing.borderRadius.small,
    paddingHorizontal: spacing.sm,
    marginHorizontal: -spacing.sm,
  },
  // 見出しの区切り線の直下に来るときは、線との間にも左右と同じ余白をとる
  itemRowEditingFirst: {
    marginTop: spacing.sm,
  },
  pressed: {
    opacity: 0.7,
  },
  itemTitle: {
    flex: 1,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    marginLeft: 6,
    ...textBase,
  },
  itemTitleCompleted: {
    textDecorationLine: 'line-through',
  },
  editInput: {
    flex: 1,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    paddingVertical: 0,
    marginLeft: 6,
    ...textBase,
  },
  iconButton: {
    padding: spacing.xs,
    marginLeft: spacing.xs,
  },
  // 追加ボタン: 項目の行（細線区切り・左揃え）と形を変え、点線の枠・中央寄せで「ここに書ける空き」と見せる
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    // 0件のときだけ見出しの細線の直下に出る。下の候補との間（marginBottom sm ＋ footer の marginTop lg）と上を揃える
    marginTop: spacing.sm + spacing.lg,
    marginBottom: spacing.sm,
    borderWidth: spacing.borderWidth,
    borderStyle: 'dashed',
    borderRadius: spacing.borderRadius.medium,
  },
  // 項目があるときの追加ボタン（細線の下の段に置く丸い「＋」）
  plusButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusRow: {
    alignItems: 'flex-end',
  },
  addButtonLabel: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    marginLeft: spacing.xs,
    ...textBase,
  },
});

export default HabitList;
