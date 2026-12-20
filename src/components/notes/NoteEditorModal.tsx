import { useCopy } from '../../i18n';
/**
 * NoteEditorModal - 人生ノートを1件書く・直すための下から出るシート
 *
 * 区分ごとに入力欄が変わる:
 * - 気づき: 絵文字（任意。押すと候補が開く）＋本文＋メモ（任意）
 * - やりたいこと: 表紙の写真（任意・プレミアム）＋短い言葉＋「◯歳までに」（必ず決める）＋次の一歩（任意）＋メモ（任意）。
 *   直すときは「達成した」も付けられる
 *   上の部分は入力欄を並べず、表紙の下に見出し（言葉）と「◯歳までに・あと◯年」を読み物のように置く。
 *   見出しは枠のない入力欄なので押せばそのまま直せ、年齢は押すとホイールを重ねて選ぶ
 *   次の一歩は「やった」で「これまでの一歩」に記録し、今週の目標（習慣タブ）にも入れられる
 *
 * 保存ボタンは置かず、閉じたときに自動で保存する（「完了」・シートの外をタップ・Android の戻る）。
 * 「キャンセル」だけは書いた内容を捨てるので、変更があれば確かめてから閉じる。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  type AlertButton,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Platform,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { DoneCheck } from './AchievementEffects';
import { useTheme } from '../../contexts/ThemeContext';
import { useSubscription } from '../../contexts/SubscriptionContext';
import {
  chooseDiaryPhotoSource,
  deleteDiaryPhoto,
  pickDiaryPhoto,
  uploadDiaryPhoto,
} from '../../services/diaryPhoto';
import { logAnalyticsEvent } from '../../services/firebase';
import type { DiaryPhoto } from '../../types/diaryPhoto';
import { CENTER_FOCUS, COVER_ASPECT, canAdjustFocus, type PhotoFocus } from '../../utils/photoFrame';
import NoteCover from './NoteCover';
import {
  appendWishStep,
  clampDoneDate,
  stepIdForEditor,
  coverPaywallAction,
  formatWishDoneDate,
  getDefaultWishTargetAge,
  getDoneDateOptions,
  getInsightIcon,
  getWishTargetAgeRange,
  isNoteInputSavable,
  normalizeWishStepText,
  type NoteInput,
} from '../../utils/lifeNotes';
import { addWishStepToWeek, getWishGoal } from '../../services/wishGoals';
import { getWishStepAccess, type WishStepAccess, fetchWishStepSuggestion, isWishStepLimitReached } from '../../services/wishStepSuggestion';
import type { Note, NoteKind, WishStep } from '../../types/note';
import { INSIGHT_ICONS, MAX_NOTE_BODY_LENGTH, MAX_NOTE_TITLE_LENGTH, MAX_WISH_STEP_LENGTH } from '../../types/note';
import { AIConsentOverlay } from '../common/AIConsentModal';
import { getCurrentUser } from '../../services/firebase/auth';
import { recordAIConsent } from '../../utils/storage';
import WheelPicker from '../common/WheelPicker';
import type { LifeNotesProfile } from '../../hooks/useLifeNotes';
import { formatDateToString, getEffectiveToday } from '../../utils/dateUtils';
import { getColors, fonts, spacing, textBase } from '../../theme';

/**
 * 保存時に渡す内容。targetAge: undefined=やりたいこと以外 / null=年齢なし
 * doneAt: やりたいことを直すときのできた日（null=まだ）。新しく書くとき・気づきでは undefined
 * nextStep / steps: やりたいことの次の一歩とやった一歩（気づきでは undefined）
 */
export interface NoteEditorResult {
  input: NoteInput;
  targetAge?: number | null;
  doneAt?: string | null;
  nextStep?: string;
  steps?: WishStep[];
  /** やりたいことの表紙（null=無し）。気づきでは undefined */
  cover?: DiaryPhoto | null;
}

/** 「これまでの一歩」を最初に見せる数（それより多ければ「すべて見る」） */
const VISIBLE_STEPS = 3;

interface NoteEditorModalProps {
  visible: boolean;
  kind: NoteKind;
  /** 直すときのノート。新しく書くときは null */
  note: Note | null;
  profile: LifeNotesProfile | null;
  onClose: () => void;
  onSubmit: (result: NoteEditorResult) => void;
  saving: boolean;
  onDelete?: () => Promise<boolean>;
  /**
   * 無料の人が表紙の「写真を追加」を押した。result は保存してよい内容（保存できる変更が無ければ null）。
   * 呼ぶ側でシートを閉じ、ペイウォールを開く
   */
  onOpenCoverPaywall: (result: NoteEditorResult | null) => void;
}

const isSameFocus = (a: PhotoFocus = CENTER_FOCUS, b: PhotoFocus = CENTER_FOCUS): boolean => a.x === b.x && a.y === b.y;

const NoteEditorModal: React.FC<NoteEditorModalProps> = (props) => {
  // Android の戻るでも自動保存したいので、閉じ方はシートの中身に決めてもらう
  const requestCloseRef = useRef<() => void>(props.onClose);
  // 開くたびに中身を初期化するため、表示中だけ中身をマウントする
  return (
    <Modal
      visible={props.visible}
      transparent
      animationType="slide"
      onRequestClose={() => requestCloseRef.current()}
      statusBarTranslucent
    >
      {props.visible && <NoteEditorSheet {...props} requestCloseRef={requestCloseRef} />}
    </Modal>
  );
};

const NoteEditorSheet: React.FC<NoteEditorModalProps & { requestCloseRef: React.MutableRefObject<() => void> }> = ({
  kind,
  note,
  profile,
  onClose,
  onSubmit,
  saving,
  onDelete,
  onOpenCoverPaywall,
  requestCloseRef,
}) => {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  // 気づきのメモ（やりたいことのメモは body）
  const [insightMemo, setInsightMemo] = useState(note?.memo ?? '');
  const memoValue = kind === 'wish' ? body : insightMemo;
  const setMemoValue = kind === 'wish' ? setBody : setInsightMemo;
  const memoInputRef = useRef<TextInput>(null);
  const titleInputRef = useRef<TextInput>(null);
  const bodyInputRef = useRef<TextInput>(null);
  // メモは、ふだんは1行にたたみ、タップするとその場で入力欄に広がる（気づきの本文は別の欄で最初から広げる）
  const [memoOpen, setMemoOpen] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  // 気づきの絵文字。選ばなくても既定の💭のまま保存できる
  const originalIcon = getInsightIcon(note ?? {});
  const [icon, setIcon] = useState(originalIcon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  // 書いている途中で開いたら、閉じたときにキーボードを戻して続きを書けるようにする
  const refocusBodyAfterIcon = useRef(false);
  const openIconPicker = () => {
    refocusBodyAfterIcon.current = bodyInputRef.current?.isFocused() ?? false;
    Keyboard.dismiss();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIconPickerOpen(true);
  };
  const closeIconPicker = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIconPickerOpen(false);
    if (refocusBodyAfterIcon.current) bodyInputRef.current?.focus();
  };
  const selectIcon = (value: string) => {
    setIcon(value);
    void Haptics.selectionAsync();
    closeIconPicker();
  };
  const toggleMemo = (open: boolean) => {
    if (!open) memoInputRef.current?.blur();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setMemoOpen(open);
  };

  // 新しく書くときは最初の欄にフォーカスする。
  // autoFocus はモーダルが下から出てくる途中だと Android で効かないので、出きってから当てる
  // Android のモーダルは画面が縮まない（adjustResize が効かない）ので、キーボードの高さ分だけシートを持ち上げる。
  // iOS は KeyboardAvoidingView に任せる
  const [androidKeyboardHeight, setAndroidKeyboardHeight] = useState(0);
  // 重ねるシート（メモ）は absoluteFill なので KeyboardAvoidingView の余白が効かない。両 OS でキーボードの高さだけ持ち上げる
  const [overlayKeyboardHeight, setOverlayKeyboardHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      setOverlayKeyboardHeight(event.endCoordinates.height);
      // 文字を書き始めたら表紙の位置の調整は終える（調整中はスクロールできず、入力欄が隠れることがある）
      setAdjustingCover(false);
    });
    const hide = Keyboard.addListener(hideEvent, () => setOverlayKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) =>
      setAndroidKeyboardHeight(event.endCoordinates.height)
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const shouldFocusOnOpen = note === null;
  const isNew = note === null;
  useEffect(() => {
    if (!shouldFocusOnOpen) return;
    const timer = setTimeout(() => {
      (kind === 'insight' ? bodyInputRef : titleInputRef).current?.focus();
    }, 350);
    return () => clearTimeout(timer);
  }, [kind, shouldFocusOnOpen]);

  // 「◯歳までに」の範囲（誕生日と目標寿命から）。設定が無い・寿命に達しているときは出さない
  const now = useMemo(() => new Date(), []);
  const ageRange = useMemo(
    () => (profile ? getWishTargetAgeRange(profile.birthday, profile.targetLifespan, now) : null),
    [profile, now]
  );
  // 年齢は必ず決める。新しく書くとき・年齢なしで書いた昔のものは、5年後を最初の値にする
  // （誕生日が無い・寿命に達しているときは選べないので null のまま）
  const [targetAge, setTargetAge] = useState<number | null>(() =>
    kind === 'wish' ? (note?.targetAge ?? (ageRange ? getDefaultWishTargetAge(ageRange) : null)) : null
  );
  // 新しく書くときは最初の値を「変えていない」扱いにする（開いてすぐ閉じても確認を出さない）。
  // 年齢なしの昔のものは、閉じたときに年齢を付けて保存する
  const [baselineTargetAge] = useState(() => (note ? (note.targetAge ?? null) : targetAge));
  // ホイールを重ねて出している間の値（null=閉じている）
  const [pickerAge, setPickerAge] = useState<number | null>(null);
  // 「できた」はやりたいことを直すときだけ（まだ書いていないものに印は付けない）
  const canMarkDone = kind === 'wish' && note !== null;
  const [done, setDone] = useState(!!note?.doneAt);
  // 印を付けるたびに増やして、チェックを弾ませる（開いた直後は 0 で弾ませない）
  const [doneBurstKey, setDoneBurstKey] = useState(0);
  const toggleDone = () => {
    if (!done) {
      setDoneBurstKey((key) => key + 1);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setDone(!done);
  };
  // できた日。もともと付いていればその日、付けたばかりなら今日。本人が選び直せる
  const [doneDate, setDoneDate] = useState(note?.doneAt ?? formatDateToString(now));
  // できた日を選ぶホイールを重ねて出している間の値（null=閉じている）
  const [datePicker, setDatePicker] = useState<{
    year: number;
    month: number;
    day: number;
  } | null>(null);

  // 次の一歩とやった一歩（やりたいことだけ）。保存は閉じるとき
  const today = getEffectiveToday(profile?.dayStartHour ?? 0);
  const [nextStep, setNextStep] = useState(note?.nextStep ?? '');
  const [steps, setSteps] = useState<WishStep[]>(note?.steps ?? []);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [stepNotice, setStepNotice] = useState<'' | 'noteCannotLoadGoals' | 'noteStepSaved' | 'noteInWeek'>('');

  // 表紙の写真（やりたいことだけ・付けられるのはプレミアムだけ）。保存は閉じるとき。
  // 選んだ写真はすぐ端末に置いてクラウドへ上げる。保存せずに閉じた・差し替えた写真は、ここで消す
  const { isPremium } = useSubscription();
  const originalCoverId = note?.cover?.id ?? null;
  const [cover, setCover] = useState<DiaryPhoto | null>(note?.cover ?? null);
  const [coverProcessing, setCoverProcessing] = useState(false);
  /** 表紙の見せる位置を指でずらしている間（動かしたらすぐ反映し、「決定」は終えるだけ） */
  const [adjustingCover, setAdjustingCover] = useState(false);
  /** まだ保存していない表紙なら消す（開いたときから付いていたものは、保存できてから一覧側で消す） */
  const dropUnsavedCover = (photo: DiaryPhoto | null) => {
    if (photo && photo.id !== originalCoverId) void deleteDiaryPhoto(photo.id, 'noteCover');
  };
  const pickCover = async () => {
    Keyboard.dismiss();
    const source = await chooseDiaryPhotoSource(
      cover ? t('coverChange') : t('coverTitle'),
      t('coverHelp'), t
    );
    if (!source) return;
    setCoverProcessing(true);
    try {
      const next = await pickDiaryPhoto(source, 'noteCover', t);
      if (!next) return;
      dropUnsavedCover(cover);
      logAnalyticsEvent('note_cover_added', { source, replaced: cover ? 1 : 0 });
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setCover({ ...next, focus: CENTER_FOCUS });
      void uploadDiaryPhoto(next.id, 'noteCover');
    } catch (error) {
      console.error('[NoteEditor] 表紙の写真を付けられませんでした', error);
      Alert.alert(t('notePhotoFailed'), t('notePhotoRetry'));
    } finally {
      setCoverProcessing(false);
    }
  };
  const removeCover = () => {
    Alert.alert(t('noteRemoveCover'), t('noteRemoveCoverBody'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('noteRemove'),
        style: 'destructive',
        onPress: () => {
          dropUnsavedCover(cover);
          logAnalyticsEvent('note_cover_removed');
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setCover(null);
        },
      },
    ]);
  };
  const startAdjustCover = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setAdjustingCover(true);
  };
  const finishAdjustCover = () => {
    setAdjustingCover(false);
    logAnalyticsEvent('note_cover_adjusted');
  };
  /** 表紙を押したとき: 位置の調整・変える・外すを選ぶ（解約後は調整と外すだけ） */
  const handleCoverPress = () => {
    Keyboard.dismiss();
    const buttons: AlertButton[] = [
      ...(cover && canAdjustFocus(cover, COVER_ASPECT) ? [{ text: t('noteReposition'), onPress: startAdjustCover }] : []),
      ...(isPremium ? [{ text: t('noteChangePhoto'), onPress: () => void pickCover() }] : []),
      { text: t('noteRemovePhoto'), style: 'destructive' as const, onPress: removeCover },
    ];
    // Android のアラートはボタンが3つまで。入りきらないときはキャンセルを省き、外側を押して閉じてもらう
    if (Platform.OS === 'ios' || buttons.length < 3) buttons.push({ text: t('cancel'), style: 'cancel' });
    Alert.alert(t('noteCover'), undefined, buttons, { cancelable: true });
  };
  const nextStepInputRef = useRef<TextInput>(null);
  // 同じノートから登録済みの週目標を取得する。
  const [weekGoal, setWeekGoal] = useState<Awaited<ReturnType<typeof getWishGoal>>>();
  const inThisWeek = !!weekGoal && weekGoal.title === normalizeWishStepText(nextStep);
  const noteId = note?.id ?? null;
  const [checkingGoal, setCheckingGoal] = useState(!!noteId && kind === 'wish');
  useEffect(() => {
    if (kind !== 'wish' || !noteId) return;
    let alive = true;
    setCheckingGoal(true);
    void getWishGoal(noteId, today).then((value) => {
      if (alive) setWeekGoal(value);
    }).catch(() => {
      if (alive) setStepNotice('noteCannotLoadGoals');
    }).finally(() => {
      if (alive) setCheckingGoal(false);
    });
    return () => {
      alive = false;
    };
  }, [kind, noteId, today]);

  // AI の案（同意済み・ログイン中だけ。null=まだ調べていない）
  const [editorUid] = useState(() => getCurrentUser()?.uid);
  const [consentVisible, setConsentVisible] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const consentPending = useRef(false);
  const [access, setAccess] = useState<WishStepAccess | null>(null);
  const [suggestFailed, setSuggestFailed] = useState(false);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  // 今日の案の上限に当たった（チップで「また明日」と知らせ、↻ を隠す）
  const [suggestLimited, setSuggestLimited] = useState(false);
  const suggestRequest = useRef(0);
  // 開いたときの値（次の一歩が空のやりたいことを開いたら、案を1つ出しておく。新しく書くときは欄を触ったとき）
  const [openedWith] = useState(() =>
    kind === 'wish' && note && !note.nextStep && !note.doneAt && note.title.trim()
      ? {
          locale: english ? 'en' as const : 'ja' as const,
          title: note.title,
          targetAge,
          currentAge: ageRange ? ageRange.min - 1 : null,
          recentSteps: (note.steps ?? []).map((s) => s.text),
        }
      : null
  );
  useEffect(() => {
    if (kind !== 'wish') return;
    let alive = true;
    const initialRequest = suggestRequest.current;
    void getWishStepAccess().then((value) => {
      if (!alive) return;
      setAccess(value);
      if (value !== 'allowed' || !openedWith || initialRequest !== suggestRequest.current) return;
      const request = ++suggestRequest.current;
      setSuggesting(true);
      void fetchWishStepSuggestion(openedWith).then((step) => {
        if (!alive || request !== suggestRequest.current) return;
        setSuggesting(false);
        if (step) setSuggestion(step);
        else if (isWishStepLimitReached()) setSuggestLimited(true);
        else setSuggestFailed(true);
      });
    });
    return () => {
      alive = false;
      suggestRequest.current++;
    };
  }, [kind, openedWith]);

  /** 次の一歩の案をもらう（stepsList はこの時点のやった一歩。「やった」の直後は更新前の state を使わないように渡す） */
  const requestSuggestion = (stepsList: WishStep[], refresh = false, permission = access) => {
    if (permission !== 'allowed') return;
    if (kind !== 'wish' || !editorUid || getCurrentUser()?.uid !== editorUid || !title.trim()) return;
    setSuggestFailed(false);
    const request = ++suggestRequest.current;
    setSuggesting(true);
    void fetchWishStepSuggestion(
      {
        locale: english ? 'en' : 'ja',
        title,
        targetAge,
        currentAge: ageRange ? ageRange.min - 1 : null,
        recentSteps: stepsList.map((s) => s.text),
      },
      refresh
    ).then((step) => {
      if (request !== suggestRequest.current) return;
      setSuggesting(false);
      if (step) setSuggestion(step);
      else if (isWishStepLimitReached()) setSuggestLimited(true);
      else setSuggestFailed(true);
    });
  };

  const closeConsent = () => {
    if (!consentPending.current) setConsentVisible(false);
  };

  const acceptConsent = async () => {
    if (consentPending.current || !editorUid || getCurrentUser()?.uid !== editorUid) return;
    consentPending.current = true;
    setSavingConsent(true);
    const request = suggestRequest.current;
    try {
      await recordAIConsent();
      if (getCurrentUser()?.uid !== editorUid || request !== suggestRequest.current) return;
      setConsentVisible(false);
      setAccess('allowed');
      // fetchWishStepSuggestion は保存後にサーバーの同意を再確認する。
      requestSuggestion(steps, false, 'allowed');
    } catch {
      Alert.alert(t('noteConsentFailed'), t('noteNetwork'));
    } finally {
      consentPending.current = false;
      setSavingConsent(false);
    }
  };

  const useSuggestion = () => {
    if (!suggestion) return;
    setNextStep(suggestion);
    setStepNotice('');
    void Haptics.selectionAsync();
  };

  /** 「やった」: 次の一歩を今日の日付で記録し、次の一歩を聞く */
  const markStepDone = () => {
    const text = normalizeWishStepText(nextStep);
    if (!text) return;
    const nextSteps = appendWishStep(steps, {
      id: stepIdForEditor(text, weekGoal),
      recordedInNote: true,
      text,
      doneAt: today,
    });
    setSteps(nextSteps);
    setSuggestion(null);
    requestSuggestion(nextSteps);
    setNextStep('');
    setStepNotice('noteStepSaved');
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setTimeout(() => nextStepInputRef.current?.focus(), 100);
  };

  // 「これまでの一歩」は積み重ねの記録なので、×の押し間違いで消えないよう確かめてから消す
  const removeStep = (step: WishStep) => {
    Keyboard.dismiss();
    Alert.alert(t('noteDeleteStep'), (english ? `“${step.text}”` : `「${step.text}」`), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('noteDeleteAction'),
        style: 'destructive',
        onPress: () => setSteps((current) => current.filter((s) => s.id !== step.id)),
      },
    ]);
  };

  /** 「今週の目標に入れる」: 習慣タブの「今週、やりとげたいこと」に足す（シートを閉じなくても入る） */
  const addToThisWeek = async (replace?: Awaited<ReturnType<typeof getWishGoal>>) => {
    if (!noteId) return;
    setCheckingGoal(true);
    Keyboard.dismiss();
    try {
      const result = await addWishStepToWeek(noteId, nextStep, today, replace);
      const goal = await getWishGoal(noteId, today);
      setWeekGoal(goal);
      if (result === 'conflict' && goal) {
        Alert.alert(t('noteReplaceGoal'),
          (english ? `Replace “${goal.title}” with “${normalizeWishStepText(nextStep)}”?${goal.completed ? ' ' + t('noteKeepHistory') : ''}` : `「${goal.title}」を「${normalizeWishStepText(nextStep)}」に変更します。${goal.completed ? t('noteKeepHistory') : ''}`), [
            { text: t('cancel'), style: 'cancel' },
            { text: t('noteReplace'), onPress: () => void addToThisWeek(goal) },
          ]);
      } else if (result === 'full') {
        Alert.alert(t('noteGoalsFull'), t('noteGoalsHelp'));
      } else if (goal && goal.title === normalizeWishStepText(nextStep)) {
        setStepNotice('noteInWeek');
        if (result === 'added') void Haptics.selectionAsync();
      }
    } catch {
      Alert.alert(t('noteCheckFailed'), t('noteRetry'));
    } finally {
      setCheckingGoal(false);
    }
  };

  const input: NoteInput = kind === 'insight' ? { title, body, memo: insightMemo, icon } : { title, body };
  const canSave = isNoteInputSavable(kind, input);
  const isEditing = note !== null;

  // 開いたときから何か変えたか（前後の空白だけの違いは変えていない扱い）
  const isDirty =
    title.trim() !== (note?.title ?? '').trim() ||
    body.trim() !== (note?.body ?? '').trim() ||
    (kind === 'insight' && insightMemo.trim() !== (note?.memo ?? '').trim()) ||
    (kind === 'insight' && icon !== originalIcon) ||
    (kind === 'wish' && targetAge !== baselineTargetAge) ||
    (canMarkDone && (done ? doneDate : null) !== (note?.doneAt ?? null)) ||
    (kind === 'wish' && normalizeWishStepText(nextStep) !== (note?.nextStep ?? '')) ||
    (kind === 'wish' && JSON.stringify(steps) !== JSON.stringify(note?.steps ?? [])) ||
    (kind === 'wish' && (cover?.id ?? null) !== originalCoverId) ||
    (kind === 'wish' && !isSameFocus(cover?.focus, note?.cover?.focus));

  const confirmDiscard = (message: string) => {
    Alert.alert(t('noteDiscardTitle'), message, [
      { text: t('noteKeepEditing'), style: 'cancel' },
      {
        text: t('noteDiscard'),
        style: 'destructive',
        onPress: () => {
          dropUnsavedCover(cover);
          onClose();
        },
      },
    ]);
  };

  const buildResult = (): NoteEditorResult => ({
    input,
    targetAge: kind === 'wish' ? targetAge : undefined,
    doneAt: canMarkDone ? (done ? doneDate : null) : undefined,
    nextStep: kind === 'wish' ? nextStep : undefined,
    steps: kind === 'wish' ? steps : undefined,
    cover: kind === 'wish' ? cover : undefined,
  });

  /** 無料の人が「写真を追加」を押した: 書いた内容は保存できれば保存して、ペイウォールへ */
  const openCoverPaywall = () => {
    logAnalyticsEvent('note_cover_locked_tapped');
    const action = coverPaywallAction(isDirty, canSave);
    if (action === 'keepEditing') {
      Alert.alert(t('noteSaveFirst'), t('notePhotoAfter'));
      return;
    }
    onOpenCoverPaywall(action === 'save' ? buildResult() : null);
  };

  /** 「完了」・シートの外・Android の戻る: 変えていれば自動で保存して閉じる */
  const handleDone = () => {
    if (saving || coverProcessing) return;
    if (consentVisible) {
      closeConsent();
      return;
    }
    // Android の戻るでホイールが開いていたら、ホイールだけ閉じる
    if (pickerAge !== null || datePicker !== null) {
      setPickerAge(null);
      setDatePicker(null);
      return;
    }
    if (!isDirty) {
      onClose();
      return;
    }
    if (!canSave) {
      // 必要な欄が空で保存できない（やりたいことの言葉を消した など）。黙って捨てずに確かめる
      confirmDiscard(
        kind === 'wish' ? t('noteWishRequired') : t('noteInsightRequired')
      );
      return;
    }
    onSubmit(buildResult());
  };

  /** 「キャンセル」: 変えていれば、捨ててよいか確かめる */
  const handleCancel = () => {
    if (saving || coverProcessing) return;
    if (!isDirty) {
      onClose();
      return;
    }
    confirmDiscard(t('noteNotSaved'));
  };

  useEffect(() => {
    // 位置をずらしている途中の Android の戻るは、調整を終えるだけ
    requestCloseRef.current = adjustingCover ? finishAdjustCover : handleDone;
  });

  const handleDelete = () => {
    if (!onDelete) return;
    Alert.alert(t('noteDeleteTitle'), t('noteDeleteBody'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('noteDelete'),
        style: 'destructive',
        onPress: () => {
          // 保存していない表紙はここで消す（保存済みの表紙はノートと一緒に消える）
          void onDelete().then(deleted => { if (deleted) dropUnsavedCover(cover); });
        },
      },
    ]);
  };

  // 年齢の選択肢: 範囲外の保存値（目標寿命を下げた後など）もそのまま表示する
  // 回している間に選択肢が増減しないよう、いまの値ではなく開いたときの値で決める
  const minAge = ageRange ? Math.min(ageRange.min, baselineTargetAge ?? ageRange.min) : 0;
  const maxAge = ageRange ? Math.max(ageRange.max, baselineTargetAge ?? ageRange.max) : 0;
  const ageValues = useMemo(
    () => Array.from({ length: Math.max(0, maxAge - minAge + 1) }, (_, i) => minAge + i),
    [minAge, maxAge]
  );

  // できた日のホイールの選択肢（選んでいる年・月に合わせて、今日より先は出さない）
  const dateOptions = datePicker
    ? getDoneDateOptions(profile?.birthday ?? null, { year: datePicker.year, month: datePicker.month }, now)
    : null;
  /** 年・月・日のどれかを回したとき。月末・未来は選べる範囲に丸める */
  const updateDatePicker = (year: number, month: number, day: number) => {
    const date = clampDoneDate(year, month, day, now);
    const [y, m, d] = date.split('-').map(Number);
    setDatePicker({ year: y, month: m, day: d });
    // 回したらすぐ反映する（「完了」は閉じるだけ）
    setDoneDate(date);
  };
  /** 年齢のホイールを回したとき。すぐ反映する（「完了」は閉じるだけ） */
  const updatePickerAge = (age: number) => {
    setPickerAge(age);
    setTargetAge(age);
  };

  /** 下から重ねて出す選択シート（年齢・できた日で共通） */
  // キーボードが出ているときは、ホームバーの分の余白はいらない
  const pickerSheetBottomPadding = overlayKeyboardHeight > 0 ? 0 : Math.max(insets.bottom, spacing.lg);
  // ホイールは回したらすぐ反映するので、取り消しは無く「完了」で閉じるだけ
  const renderPickerSheet = (title: string, onClose: () => void, content: React.ReactNode) => (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('close')} />
      <View style={[styles.pickerWrapper, { paddingBottom: overlayKeyboardHeight }]} pointerEvents="box-none">
        <View
          style={[
            styles.pickerSheet,
            {
              backgroundColor: themeColors.surface,
              paddingBottom: pickerSheetBottomPadding,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: themeColors.border }]}>
            {/* 見出しを真ん中に保つための空き */}
            <View style={styles.headerButton} />
            <Text style={[styles.headerTitle, { color: themeColors.text.primary }]}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={styles.headerButton} accessibilityRole="button">
              <Text style={[styles.headerButtonText, styles.doneText, { color: themeColors.primary }]}>{t('noteDone')}</Text>
            </TouchableOpacity>
          </View>
          {content}
        </View>
      </View>
    </View>
  );

  // シートの地は薄い灰色、入力欄と選ぶ欄は白地にして、書くところを浮き上がらせる
  const inputStyle = [
    styles.input,
    {
      color: themeColors.text.primary,
      backgroundColor: themeColors.surface,
      borderColor: themeColors.border,
    },
  ];

  return (
    <KeyboardAvoidingView pointerEvents={saving ? 'none' : 'auto'} style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={styles.backdrop} onPress={handleDone} accessibilityLabel={t('close')} />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: themeColors.background,
            paddingBottom: Math.max(insets.bottom, spacing.lg),
            marginBottom: androidKeyboardHeight,
          },
        ]}
      >
        <View style={[styles.header, { borderBottomColor: themeColors.border }]}>
          <TouchableOpacity onPress={handleCancel} style={styles.headerButton} accessibilityRole="button">
            <Text style={[styles.headerButtonText, { color: themeColors.text.secondary }]}>{t('cancel')}</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: themeColors.text.primary }]}>
            {kind === 'wish' ? t('noteWish') : isEditing ? t('noteInsight') : t('noteCreateInsight')}
          </Text>
          <TouchableOpacity onPress={handleDone} style={styles.headerButton} accessibilityRole="button">
            <Text style={[styles.headerButtonText, styles.doneText, { color: themeColors.primary }]}>{t('noteDone')}</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.content}
          contentContainerStyle={styles.contentInner}
          // 表紙の位置をずらしている間は、指の動きを写真に渡す
          scrollEnabled={!adjustingCover}
          keyboardShouldPersistTaps="handled"
        >
          {kind === 'wish' && (
            // 表紙・見出し・年齢を、入力欄を並べずに1つの読み物のようにまとめる
            <View style={styles.hero}>
              {cover ? (
                <NoteCover
                  cover={cover}
                  processing={coverProcessing}
                  themeColors={themeColors}
                  onPress={handleCoverPress}
                  adjusting={adjustingCover}
                  onFocusChange={(focus) => setCover((current) => current && { ...current, focus })}
                  onFinishAdjust={finishAdjustCover}
                />
              ) : (
                <TouchableOpacity
                  onPress={isPremium ? () => void pickCover() : openCoverPaywall}
                  disabled={coverProcessing}
                  style={styles.addCoverButton}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={isPremium ? t('noteAddCover') : t('noteAddCoverPremium')}
                  activeOpacity={0.7}
                >
                  {coverProcessing ? (
                    <ActivityIndicator size="small" color={themeColors.primary} />
                  ) : (
                    <Ionicons
                      name={isPremium ? 'image-outline' : 'lock-closed-outline'}
                      size={16}
                      color={themeColors.primary}
                    />
                  )}
                  <Text style={[styles.addCoverText, { color: themeColors.primary }]}>{t('noteAddPhoto')}</Text>
                </TouchableOpacity>
              )}

              <TextInput
                ref={titleInputRef}
                style={[styles.heroTitle, { color: themeColors.text.primary }]}
                value={title}
                onChangeText={(text) => {
                  // 見出しは複数行で折り返して見せるが、改行は入れない
                  setTitle(text.replace(/\n/g, ''));
                  // やりたいことが変わったら、前の言葉への案は外す
                  suggestRequest.current++;
                  setSuggesting(false);
                  setSuggestFailed(false);
                  setSuggestion(null);
                }}
                placeholder={t('noteWishPlaceholder')}
                placeholderTextColor={themeColors.text.placeholder}
                maxLength={MAX_NOTE_TITLE_LENGTH}
                multiline
                submitBehavior="blurAndSubmit"
                returnKeyType="done"
                accessibilityLabel={t('noteWish')}
              />

              {ageRange && targetAge !== null && (
                <TouchableOpacity
                  onPress={() => {
                    Keyboard.dismiss();
                    setPickerAge(targetAge);
                  }}
                  style={styles.heroAgeRow}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={(english ? `By age ${targetAge}. Change target age` : `いつまでに、${targetAge}歳まで。変える`)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.heroAge, { color: themeColors.primary }]}>{t('noteByAge', { age: targetAge })}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {kind === 'wish' && (
            <View
              style={[
                styles.stepBox,
                {
                  backgroundColor: `${themeColors.primary}1F`,
                  borderColor: `${themeColors.primary}55`,
                },
              ]}
            >
              <View style={[styles.stepHeader, styles.stepBoxHeader]}>
                <Ionicons name="footsteps-outline" size={16} color={themeColors.primary} />
                <Text style={[styles.stepLabel, { color: themeColors.text.primary }]}>{t('noteNextStep')}</Text>
                {isNew && (
                  <Text style={[styles.stepOptional, { color: themeColors.text.secondary }]}>{t('noteLater')}</Text>
                )}
              </View>
              <Text style={[styles.stepHint, { color: themeColors.text.secondary }]}>
                {steps.length > 0 ? t('noteWhatNext') : t('noteWhatFirst')}
              </Text>
              <TextInput
                ref={nextStepInputRef}
                style={[
                  styles.stepInput,
                  {
                    color: themeColors.text.primary,
                    borderColor: themeColors.border,
                    backgroundColor: themeColors.surface,
                  },
                ]}
                value={nextStep}
                onChangeText={(text) => {
                  setNextStep(text);
                  setStepNotice('');
                }}
                onFocus={() => {
                  if (!suggestion && !suggesting && !nextStep.trim()) requestSuggestion(steps);
                }}
                placeholder={t('noteStepExample')}
                placeholderTextColor={themeColors.text.placeholder}
                maxLength={MAX_WISH_STEP_LENGTH}
                returnKeyType="done"
                accessibilityLabel={t('noteNextStep')}
              />
              {!!title.trim() && !nextStep.trim() && !note?.doneAt && (
                access === 'allowed' && !suggesting && !suggestion && !suggestLimited ? (
                  <TouchableOpacity onPress={() => requestSuggestion(steps)} accessibilityRole="button" hitSlop={6}>
                    <Text style={[styles.stepHint, { color: themeColors.primary }]}>
                      {suggestFailed ? t('noteSuggestRetry') : t('noteSuggest')}
                    </Text>
                  </TouchableOpacity>
                ) : access === 'outdated' || access === 'needsConsent' ? (
                  <TouchableOpacity
                    onPress={() => { Keyboard.dismiss(); setConsentVisible(true); }}
                    accessibilityRole="button"
                    style={styles.consentLink}
                  >
                    <Ionicons name="sparkles-outline" size={16} color={themeColors.primary} />
                    <Text style={[styles.stepHint, { color: themeColors.text.primary, flexShrink: 1 }]}>
                      {access === 'outdated' ? t('noteRenewConsent') : t('noteCheckConsent')}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={themeColors.text.secondary} />
                  </TouchableOpacity>
                ) : access === 'signedOut' || access === 'unavailable' ? (
                  <Text style={[styles.stepHint, { color: themeColors.text.secondary }]}>
                    {access === 'signedOut' ? t('noteSignIn')
                      : t('noteConsentError')}
                  </Text>
                ) : null
              )}
              {!nextStep.trim() && (suggesting || suggestion || suggestLimited) && (
                <View style={styles.suggestRow}>
                  <TouchableOpacity
                    onPress={useSuggestion}
                    disabled={!suggestion || suggesting}
                    style={[
                      styles.suggestChip,
                      {
                        borderColor: themeColors.border,
                        backgroundColor: themeColors.surface,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={
                      suggesting
                        ? t('noteThinking')
                        : suggestion
                          ? (english ? `Use “${suggestion}” as your next step` : `AIの案「${suggestion}」を次の一歩に入れる`)
                          : t('noteLimitToday')
                    }
                  >
                    <View style={styles.suggestLabelRow}>
                      <Ionicons name="sparkles-outline" size={13} color={themeColors.primary} />
                      <Text style={[styles.suggestLabel, { color: themeColors.primary }]}>
                        {suggesting
                          ? suggestion
                            ? t('noteThinkingMore')
                            : t('noteThinkingFirst')
                          : suggestLimited
                            ? t('noteNoMore')
                            : t('noteSuggestion')}
                      </Text>
                    </View>
                    {/* 考えている間も前の案は薄く残して、チップの大きさを変えない */}
                    <Text
                      style={[
                        styles.suggestText,
                        { color: suggestion ? themeColors.text.primary : themeColors.text.secondary },
                        suggesting && styles.suggestTextPending,
                      ]}
                      numberOfLines={2}
                    >
                      {suggestion ?? (suggestLimited ? t('noteTomorrow') : t('noteWait'))}
                    </Text>
                  </TouchableOpacity>
                  {/* ↻ の場所に、考えている間はくるくるを出す。今日の上限に当たったら ↻ は出さない */}
                  <View style={styles.suggestRefresh}>
                    {suggestLimited ? null : suggesting ? (
                      <ActivityIndicator size="small" color={themeColors.primary} />
                    ) : (
                      <TouchableOpacity
                        onPress={() => requestSuggestion(steps, true)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={t('noteAnother')}
                      >
                        <Ionicons name="refresh" size={18} color={themeColors.text.secondary} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}
              {normalizeWishStepText(nextStep).length > 0 && (
                <View style={styles.stepActions}>
                  <TouchableOpacity
                    disabled={checkingGoal}
                    onPress={markStepDone}
                    // 押す前に「済み」に見えないよう、塗らずに枠線と空の丸にする
                    style={[styles.stepButton, styles.stepButtonOutline, { borderColor: themeColors.primary }]}
                    accessibilityRole="button"
                    accessibilityLabel={t('noteCheckStep')}
                  >
                    <Ionicons name="ellipse-outline" size={16} color={themeColors.primary} />
                    <Text style={[styles.stepButtonText, { color: themeColors.primary }]}>{t('noteStepDone')}</Text>
                  </TouchableOpacity>
                  {noteId && (
                    <TouchableOpacity
                      onPress={() => void addToThisWeek()}
                      disabled={checkingGoal || inThisWeek}
                      style={[styles.stepButton, styles.stepButtonOutline, { borderColor: themeColors.primary }]}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: checkingGoal || inThisWeek }}
                    >
                      <Ionicons
                        name={inThisWeek ? 'checkmark-done' : 'calendar-outline'}
                        size={16}
                        color={themeColors.primary}
                      />
                      <Text style={[styles.stepButtonText, { color: themeColors.primary }]}>
                        {inThisWeek ? t('noteGoalAdded') : t('noteGoalAdd')}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              {stepNotice !== '' && (
                <Text style={[styles.stepHint, { color: themeColors.primary }]} accessibilityLiveRegion="polite">
                  {t(stepNotice)}
                </Text>
              )}

              {steps.length > 0 && (
                <View style={[styles.stepHistory, { borderTopColor: themeColors.border }]}>
                  <Text style={[styles.stepHistoryTitle, { color: themeColors.text.secondary }]}>
                    {t('noteHistory', { n: steps.length })}
                  </Text>
                  {[...steps]
                    .reverse()
                    .slice(0, showAllSteps ? undefined : VISIBLE_STEPS)
                    .map((step) => (
                      <View key={step.id} style={styles.stepRow}>
                        <Ionicons name="checkmark-circle" size={16} color={themeColors.primary} />
                        <Text style={[styles.stepDate, { color: themeColors.text.secondary }]}>
                          {formatWishDoneDate(step.doneAt, now, english)}
                        </Text>
                        <Text style={[styles.stepText, { color: themeColors.text.primary }]} numberOfLines={2}>
                          {step.text}
                        </Text>
                        <TouchableOpacity
                          onPress={() => removeStep(step)}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={(english ? `Delete step “${step.text}”` : `「${step.text}」の記録を消す`)}
                        >
                          <Ionicons name="close" size={16} color={themeColors.text.placeholder} />
                        </TouchableOpacity>
                      </View>
                    ))}
                  {steps.length > VISIBLE_STEPS && (
                    <TouchableOpacity onPress={() => setShowAllSteps((v) => !v)} hitSlop={8} accessibilityRole="button">
                      <Text style={[styles.stepMore, { color: themeColors.primary }]}>
                        {showAllSteps ? t('close') : (english ? `See all (${steps.length})` : `すべて見る（${steps.length}）`)}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          )}

          {kind === 'insight' && (
            <View style={styles.iconSection}>
              <TouchableOpacity
                onPress={iconPickerOpen ? closeIconPicker : openIconPicker}
                style={[styles.iconButton, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}
                accessibilityRole="button"
                accessibilityState={{ expanded: iconPickerOpen }}
                accessibilityLabel={(english ? `Icon ${icon}` : `アイコン ${icon}`)}
                accessibilityHint={t('notePickEmoji')}
                activeOpacity={0.7}
              >
                <Text style={styles.iconButtonEmoji}>{icon}</Text>
                <Ionicons
                  name={iconPickerOpen ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={themeColors.text.secondary}
                />
              </TouchableOpacity>
              {iconPickerOpen && (
                <View
                  style={[styles.iconGrid, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}
                >
                  {INSIGHT_ICONS.map((value) => (
                    <TouchableOpacity
                      key={value}
                      onPress={() => selectIcon(value)}
                      style={[styles.iconCell, value === icon && { backgroundColor: `${themeColors.primary}29` }]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: value === icon }}
                      accessibilityLabel={value}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.iconCellEmoji}>{value}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          )}

          {kind === 'insight' && (
            <TextInput
              ref={bodyInputRef}
              style={[inputStyle, styles.bodyInput, styles.insightBodyInput]}
              value={body}
              onChangeText={setBody}
              placeholder={t('noteInsightPlaceholder')}
              placeholderTextColor={themeColors.text.placeholder}
              maxLength={MAX_NOTE_BODY_LENGTH}
              multiline
              textAlignVertical="top"
              accessibilityLabel={t('noteInsight')}
            />
          )}

          {/* メモは見出しの行だけにたたんでおき、押すと同じ枠のまま下に入力欄が伸びる（もう一度押すとたたむ） */}
          <View style={[styles.memoBox, { borderColor: themeColors.border, backgroundColor: themeColors.surface }]}>
            <TouchableOpacity
              onPress={() => toggleMemo(!memoOpen)}
              style={styles.memoHeader}
              accessibilityRole="button"
              accessibilityState={{ expanded: memoOpen }}
              accessibilityLabel={memoOpen ? t('noteCloseMemo') : t('noteOpenMemo')}
              activeOpacity={0.7}
            >
              <Text style={[styles.ageLabel, { color: themeColors.text.secondary }]}>{t('noteMemo')}</Text>
              <Ionicons name={memoOpen ? 'chevron-up' : 'chevron-down'} size={18} color={themeColors.text.secondary} />
            </TouchableOpacity>
            {memoOpen && (
              <TextInput
                ref={memoInputRef}
                style={[styles.memoInput, { color: themeColors.text.primary }]}
                value={memoValue}
                onChangeText={setMemoValue}
                onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)}
                onBlur={() => {
                  if (!memoValue.trim()) toggleMemo(false);
                }}
                placeholder={t(kind === 'wish' ? 'noteBodyPlaceholder' : 'noteMemoPlaceholder')}
                placeholderTextColor={themeColors.text.placeholder}
                maxLength={MAX_NOTE_BODY_LENGTH}
                multiline
                // まだ何も書いていないときだけ、開いてすぐ書けるようにする。書いてあるときは読むために開くことが多い
                autoFocus={!memoValue.trim()}
                textAlignVertical="top"
                accessibilityLabel={t('noteMemo')}
              />
            )}
          </View>

          {canMarkDone && (
            // 押す前は緑の枠線の大きなボタン、押したら緑で塗って「達成しました」と日付を出す
            <TouchableOpacity
              onPress={toggleDone}
              style={[
                styles.doneButton,
                {
                  borderColor: themeColors.primary,
                  backgroundColor: done ? themeColors.primary : themeColors.surface,
                },
              ]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done }}
              accessibilityLabel={t('noteMarkDone')}
              activeOpacity={0.7}
            >
              <View style={styles.doneButtonRow}>
                <DoneCheck
                  done={done}
                  burstKey={doneBurstKey}
                  themeColors={themeColors}
                  color={done ? themeColors.text.inverse : themeColors.primary}
                  idleIcon="flag-outline"
                />
                <Text style={[styles.doneLabel, { color: done ? themeColors.text.inverse : themeColors.primary }]}>
                  {done ? t('noteDoneLabel') : t('noteMarkDone')}
                </Text>
              </View>
              {done && (
                <TouchableOpacity
                  onPress={() => {
                    Keyboard.dismiss();
                    const [year, month, day] = doneDate.split('-').map(Number);
                    setDatePicker({ year, month, day });
                  }}
                  style={styles.doneDateButton}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={(english ? `Achieved on ${formatWishDoneDate(doneDate, now, true)}. Change date` : `${formatWishDoneDate(doneDate, now)}に達成。日付を変える`)}
                >
                  <Text style={[styles.ageTimeLeft, styles.doneDateText, { color: themeColors.text.inverse }]}>
                    {t('noteAchievedDate', { date: formatWishDoneDate(doneDate, now, english) })}
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={themeColors.text.inverse} />
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          )}

          {isEditing && onDelete && (
            <TouchableOpacity onPress={handleDelete} style={styles.deleteButton} accessibilityRole="button">
              <Ionicons name="trash-outline" size={16} color={themeColors.error} />
              <Text style={[styles.deleteText, { color: themeColors.error }]}>{t('noteDelete')}</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {consentVisible && (
        <AIConsentOverlay wish saving={savingConsent} onCancel={closeConsent} onConsent={acceptConsent} />
      )}

      {/* 年齢を選ぶときだけ重ねるホイール。入れ子の Modal は避けて、同じ画面の上に重ねる */}
      {pickerAge !== null &&
        renderPickerSheet(
          t('noteDeadline'),
          () => setPickerAge(null),
          <View style={styles.ageWheelRow}>
            <View style={styles.ageWheel}>
              <WheelPicker
                values={ageValues}
                value={pickerAge}
                onChange={updatePickerAge}
                suffix={english ? '' : '歳'}
                themeColors={themeColors}
                accessibilityLabel={t('noteDeadlineLabel')}
              />
            </View>
            <View style={styles.ageValue}>
              <Text style={[styles.ageValueText, { color: themeColors.text.primary }]}>{english ? '' : 'までに'}</Text>
            </View>
          </View>
        )}

      {/* できた日を選ぶときだけ重ねる、年・月・日のホイール */}
      {datePicker !== null &&
        dateOptions &&
        renderPickerSheet(
          t('noteDoneDate'),
          () => setDatePicker(null),
          <View style={styles.dateWheelRow}>
            <View style={styles.yearWheel}>
              <WheelPicker
                values={dateOptions.years}
                value={datePicker.year}
                onChange={(year) => updateDatePicker(year, datePicker.month, datePicker.day)}
                suffix={english ? '' : t('year')}
                themeColors={themeColors}
                accessibilityLabel={t('year')}
              />
            </View>
            <View style={styles.monthDayWheel}>
              <WheelPicker
                values={dateOptions.months}
                value={datePicker.month}
                onChange={(month) => updateDatePicker(datePicker.year, month, datePicker.day)}
                suffix={english ? '' : t('month')}
                themeColors={themeColors}
                accessibilityLabel={t('month')}
              />
            </View>
            <View style={styles.monthDayWheel}>
              <WheelPicker
                values={dateOptions.days}
                value={datePicker.day}
                onChange={(day) => updateDatePicker(datePicker.year, datePicker.month, day)}
                suffix={english ? '' : t('day')}
                themeColors={themeColors}
                accessibilityLabel={t('day')}
              />
            </View>
          </View>
        )}
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: spacing.borderRadius.large,
    borderTopRightRadius: spacing.borderRadius.large,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: spacing.borderWidth,
  },
  headerButton: {
    minWidth: 72,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  headerButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  doneText: {
    textAlign: 'right',
    fontFamily: fonts.family.bold,
  },
  headerTitle: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  content: {
    flexGrow: 0,
  },
  // 欄どうしはゆったり空ける（まとまりの中は詰め、まとまりの間は広く）
  contentInner: {
    padding: spacing.padding.screen,
    gap: spacing.xl,
  },
  input: {
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  // 表紙・見出し・年齢のまとまり
  hero: {
    gap: spacing.sm,
  },
  addCoverButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
  },
  addCoverText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  // 見出し（叶えたいこと）。枠のない入力欄で、押せばそのまま直せる
  heroTitle: {
    fontSize: fonts.size.title,
    fontFamily: fonts.family.bold,
    lineHeight: 34,
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    ...textBase,
  },
  heroAgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
  },
  heroAge: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  // メモの枠（「次の一歩」の入力欄と同じ枠線・角丸）
  memoBox: {
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    overflow: 'hidden',
  },
  // 見出しの行は、たたんだ行と同じ位置に「メモ」と矢印が来るようにする
  memoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
  },
  memoInput: {
    minHeight: 140,
    paddingHorizontal: spacing.md,
    paddingTop: 0,
    paddingBottom: spacing.md,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    ...textBase,
  },
  bodyInput: {
    minHeight: 96,
    lineHeight: 22,
  },
  // 絵文字は本文のすぐ上に置き、本文とひとまとまりに見せる
  iconSection: {
    gap: spacing.sm,
    marginBottom: spacing.sm - spacing.xl,
  },
  iconButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
  },
  iconButtonEmoji: {
    fontSize: 22,
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: spacing.sm,
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
  },
  // 6個ずつ4段
  iconCell: {
    width: '16.66%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: spacing.borderRadius.small,
  },
  iconCellEmoji: {
    fontSize: 24,
  },
  insightBodyInput: {
    minHeight: 160,
  },
  ageLabel: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  pickerWrapper: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  pickerSheet: {
    borderTopLeftRadius: spacing.borderRadius.large,
    borderTopRightRadius: spacing.borderRadius.large,
  },
  ageWheelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.lg,
  },
  ageWheel: {
    width: 112,
  },
  ageValue: {
    minWidth: 112,
  },
  ageValueText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  ageTimeLeft: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginTop: 2,
    ...textBase,
  },
  // 次の一歩は、見出し・入力欄・ボタン・これまでの一歩をうすい緑の箱でひとくくりにする。
  // 中の入力欄は白のまま（白い箱に白い欄だと見分けにくいので、箱のほうに色を付ける）
  stepBox: {
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    padding: spacing.md,
    gap: spacing.md,
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  // 次の一歩の見出しは、すぐ下の説明の行と近づける
  stepBoxHeader: {
    marginBottom: -spacing.sm,
  },
  stepOptional: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  stepLabel: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  consentLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
  },
  stepHint: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  stepInput: {
    borderWidth: spacing.borderWidth,
    borderRadius: spacing.borderRadius.medium,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  suggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  suggestChip: {
    flex: 1,
    gap: 2,
    borderWidth: spacing.borderWidth,
    borderStyle: 'dashed',
    borderRadius: spacing.borderRadius.small,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
  },
  suggestLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  suggestLabel: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  suggestText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  suggestTextPending: {
    opacity: 0.35,
  },
  suggestRefresh: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  stepButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: 999,
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.md,
  },
  stepButtonOutline: {
    borderWidth: spacing.borderWidth,
  },
  stepButtonText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  stepHistory: {
    borderTopWidth: spacing.borderWidth,
    paddingTop: spacing.sm,
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
  stepHistoryTitle: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stepDate: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  stepText: {
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  stepMore: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  doneButton: {
    // メモとの間を、ほかの欄どうしより少し広げて「最後に決めるボタン」として離す
    marginTop: spacing.xl,
    alignItems: 'center',
    gap: 2,
    borderWidth: 1.5,
    borderRadius: 999,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  doneButtonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  doneDateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
  },
  doneDateText: {
    marginTop: 0,
  },
  dateWheelRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  yearWheel: {
    width: 104,
  },
  monthDayWheel: {
    width: 72,
  },
  doneLabel: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  deleteText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default NoteEditorModal;
