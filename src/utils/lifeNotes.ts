/**
 * 人生ノートの純粋関数（上限判定・並び順・「あと◯年◯ヶ月」）
 * テスト: npm run test:life-notes
 */
import { calculateTargetDate, calculateTimeLeftAt } from './timeCalculations';
import type { Note, NoteKind, WishStep } from '../types/note';
import {
  DEFAULT_INSIGHT_ICON,
  FREE_NOTE_LIMITS,
  MAX_NOTE_BODY_LENGTH,
  MAX_NOTE_ICON_LENGTH,
  MAX_NOTE_TITLE_LENGTH,
  MAX_WISH_STEP_LENGTH,
  MAX_WISH_STEPS,
  NOTE_KINDS,
} from '../types/note';

// =============== 上限 ===============

export interface NoteQuota {
  /** その区分の件数（できた印のついたやりたいことも数える） */
  count: number;
  /** 無料プランの上限。プレミアムは null（無制限） */
  limit: number | null;
  /** 新しく足せるか */
  canAdd: boolean;
}

/**
 * 区分ごとの件数と、新しく足せるかを返す。
 * 解約後などで上限を超えていても、書いたものは残す（足せないだけ）。
 */
export const getNoteQuota = (notes: Note[], kind: NoteKind, isPremium: boolean): NoteQuota => {
  const count = notes.filter((note) => note.kind === kind).length;
  if (isPremium) {
    return { count, limit: null, canAdd: true };
  }
  const limit = FREE_NOTE_LIMITS[kind];
  return { count, limit, canAdd: count < limit };
};

// =============== 入力 ===============

export interface NoteInput {
  title: string;
  body: string;
  /** 気づきのメモ（やりたいことでは使わない。メモは body） */
  memo?: string;
  /** 気づきの絵文字（やりたいことでは使わない） */
  icon?: string;
}

/** 前後の空白を落とし、文字数の上限で切る。気づきのメモは空なら、絵文字は既定のままなら付けない */
export const normalizeNoteInput = (kind: NoteKind, input: NoteInput): NoteInput => {
  const memo = kind === 'insight' ? (input.memo ?? '').trim().slice(0, MAX_NOTE_BODY_LENGTH) : '';
  const icon = kind === 'insight' ? (input.icon ?? '').trim() : '';
  const hasIcon = !!icon && icon !== DEFAULT_INSIGHT_ICON && icon.length <= MAX_NOTE_ICON_LENGTH;
  return {
    title: kind === 'insight' ? '' : input.title.trim().slice(0, MAX_NOTE_TITLE_LENGTH),
    body: input.body.trim().slice(0, MAX_NOTE_BODY_LENGTH),
    ...(memo ? { memo } : {}),
    ...(hasIcon ? { icon } : {}),
  };
};

/** 今日の視点・ウィジェットで気づきに添える絵文字（選んでいなければ💭） */
export const getInsightIcon = (note: Pick<Note, 'icon'>): string => note.icon || DEFAULT_INSIGHT_ICON;

/** 保存できる内容か（気づきは本文、ほかは短い言葉が必要） */
export const isNoteInputSavable = (kind: NoteKind, input: NoteInput): boolean => {
  const normalized = normalizeNoteInput(kind, input);
  return kind === 'insight' ? normalized.body.length > 0 : normalized.title.length > 0;
};

/** クライアントで使うID（時刻＋乱数。端末をまたいでも衝突しない程度） */
export const createNoteId = (now: Date = new Date()): string =>
  `${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

export interface NewNoteOptions {
  /** やりたいことの「◯歳までに」 */
  targetAge?: number;
  /** やりたいことの次の一歩 */
  nextStep?: string;
  /** やりたいことのやった一歩 */
  steps?: WishStep[];
  /** やりたいことの表紙の写真 */
  cover?: Note['cover'];
}

/** 新しいノートを組み立てる（区分に関係のない項目は付けない） */
export const buildNewNote = (
  kind: NoteKind,
  input: NoteInput,
  options: NewNoteOptions = {},
  now: Date = new Date()
): Note => {
  const normalized = normalizeNoteInput(kind, input);
  return {
    id: createNoteId(now),
    kind,
    title: normalized.title,
    body: normalized.body,
    ...(normalized.memo ? { memo: normalized.memo } : {}),
    ...(normalized.icon ? { icon: normalized.icon } : {}),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...(kind === 'wish' && options.targetAge !== undefined ? { targetAge: options.targetAge } : {}),
    ...(kind === 'wish' ? withWishPlan({}, options.nextStep ?? '', options.steps ?? []) : {}),
    ...(kind === 'wish' && options.cover ? { cover: options.cover } : {}),
  };
};

// =============== 並び順 ===============

const byCreatedAtDesc = (a: Note, b: Note) => b.createdAt.localeCompare(a.createdAt);

/**
 * 区分ごとの表示順
 * - 気づき: 長押しで並び替えた順。まだ並び替えていない（新しく足した）ものは上に、新しい順で
 * - やりたいこと: まだのもの（「◯歳までに」が近い順 → 年齢なしは新しい順）→ できたもの（できた日が新しい順）
 */
export const sortNotesForDisplay = (notes: Note[], kind: NoteKind): Note[] => {
  const list = notes.filter((note) => note.kind === kind);
  if (kind === 'insight') {
    return [...list].sort((a, b) => {
      const aOrder = a.sortOrder ?? Number.NEGATIVE_INFINITY;
      const bOrder = b.sortOrder ?? Number.NEGATIVE_INFINITY;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return byCreatedAtDesc(a, b);
    });
  }

  const open = list.filter((note) => !note.doneAt);
  const done = list.filter((note) => !!note.doneAt);
  open.sort((a, b) => {
    const aAge = a.targetAge ?? Number.POSITIVE_INFINITY;
    const bAge = b.targetAge ?? Number.POSITIVE_INFINITY;
    if (aAge !== bAge) return aAge - bAge;
    // 同じ年齢の中は、長押しで並び替えた順。まだ並び替えていない（新しく足した）ものは上に、新しい順で
    const aOrder = a.sortOrder ?? Number.NEGATIVE_INFINITY;
    const bOrder = b.sortOrder ?? Number.NEGATIVE_INFINITY;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return byCreatedAtDesc(a, b);
  });
  done.sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || byCreatedAtDesc(a, b));
  return [...open, ...done];
};

/** やりたいことのタイムラインを並び替えるときの1行（カードか、年齢の点） */
export type WishTimelineRow = { type: 'card'; id: string } | { type: 'age'; age: number };

/**
 * 並び替えたあとの行の並びから、カードごとの年齢と順番を決める。
 * カードは、そのすぐ下にある年齢の点の年齢になる（点の上＝その年齢までに）。
 * いちばん下の点より下に置かれたカードは、いちばん下の点の年齢にする。点が1つもなければ空。
 */
export const resolveWishTimelineOrder = (
  rows: WishTimelineRow[]
): Map<string, { targetAge: number; sortOrder: number }> => {
  const result = new Map<string, { targetAge: number; sortOrder: number }>();
  const ages = rows.flatMap((row) => (row.type === 'age' ? [row.age] : []));
  if (ages.length === 0) return result;
  const lastAge = ages[ages.length - 1];
  let pending: string[] = [];
  let order = 0;
  const flush = (age: number) => {
    for (const id of pending) result.set(id, { targetAge: age, sortOrder: order++ });
    pending = [];
  };
  for (const row of rows) {
    if (row.type === 'card') pending.push(row.id);
    else flush(row.age);
  }
  flush(lastAge);
  return result;
};

/** やりたいことのタイムラインの1区切り */
export type WishTimelineSection =
  | { type: 'age'; age: number; notes: Note[] }
  | { type: 'someday'; notes: Note[] }
  | { type: 'done'; notes: Note[] };

/**
 * やりたいことを、タイムラインの区切りにまとめる
 * まだのもの: 「◯歳までに」ごと（年齢が近い順）→「いつか」（年齢なし）→ できたこと。空の区切りは作らない
 */
export const groupWishesForTimeline = (notes: Note[]): WishTimelineSection[] => {
  const sections: WishTimelineSection[] = [];
  const someday: Note[] = [];
  const done: Note[] = [];
  for (const note of sortNotesForDisplay(notes, 'wish')) {
    if (note.doneAt) {
      done.push(note);
    } else if (note.targetAge === undefined) {
      someday.push(note);
    } else {
      const last = sections[sections.length - 1];
      if (last?.type === 'age' && last.age === note.targetAge) last.notes.push(note);
      else sections.push({ type: 'age', age: note.targetAge, notes: [note] });
    }
  }
  if (someday.length > 0) sections.push({ type: 'someday', notes: someday });
  if (done.length > 0) sections.push({ type: 'done', notes: done });
  return sections;
};

// =============== 「◯歳までに」と残り時間 ===============

/** 誕生日から、referenceDate 時点の満年齢を返す */
export const getFullAge = (birthday: string, referenceDate: Date): number => {
  const [year, month, day] = birthday.split('-').map(Number);
  let age = referenceDate.getFullYear() - year;
  const beforeBirthday =
    referenceDate.getMonth() + 1 < month ||
    (referenceDate.getMonth() + 1 === month && referenceDate.getDate() < day);
  if (beforeBirthday) age -= 1;
  return Math.max(0, age);
};

/**
 * 「◯歳までに」で選べる範囲。次の誕生日の年齢から、目標寿命まで。
 * すでに目標寿命に達している場合は null（年齢は付けられない）
 */
export const getWishTargetAgeRange = (
  birthday: string,
  targetLifespan: number,
  referenceDate: Date
): { min: number; max: number } | null => {
  const min = getFullAge(birthday, referenceDate) + 1;
  if (min > targetLifespan) return null;
  return { min, max: targetLifespan };
};

/** 「◯歳までに」を初めて付けるときの初期値（5年後。範囲の中に収める） */
export const getDefaultWishTargetAge = (range: { min: number; max: number }): number =>
  Math.min(range.max, range.min + 4);

export type WishTimeLeft =
  | { status: 'remaining'; label: string }
  | { status: 'passed' };

/**
 * 「◯歳までに」までの残り時間の表示。期限を過ぎていたら passed（責める言葉は出さない）
 * 例: 「あと3年2ヶ月」「あと8ヶ月」「あと12日」
 */
export const getWishTimeLeft = (
  birthday: string,
  targetAge: number,
  referenceDate: Date,
  english = false
): WishTimeLeft => {
  if (calculateTargetDate(birthday, targetAge).getTime() <= referenceDate.getTime()) {
    return { status: 'passed' };
  }
  const left = calculateTimeLeftAt(birthday, targetAge, referenceDate);
  if (english) {
    const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? '' : 's'}`;
    const parts = [];
    if (left.years) parts.push(unit(left.years, 'year'));
    if (left.months) parts.push(unit(left.months, 'month'));
    if (!parts.length) parts.push(unit(Math.max(1, left.days), 'day'));
    return { status: 'remaining', label: `${parts.join(' ')} left` };
  }
  if (left.years > 0) {
    return { status: 'remaining', label: left.months > 0 ? `あと${left.years}年${left.months}ヶ月` : `あと${left.years}年` };
  }
  if (left.months > 0) {
    return { status: 'remaining', label: `あと${left.months}ヶ月` };
  }
  return { status: 'remaining', label: `あと${Math.max(1, left.days)}日` };
};

// =============== できた日 ===============

/** できた日の表示。今年なら「12月10日」、ほかの年なら「2025年12月10日」 */
export const formatWishDoneDate = (doneAt: string, referenceDate: Date, english = false): string => {
  const [year, month, day] = doneAt.split('-').map(Number);
  if (english) {
    return new Date(year, month - 1, day, 12).toLocaleDateString('en', {
      month: 'short', day: 'numeric', year: year === referenceDate.getFullYear() ? undefined : 'numeric',
    });
  }
  const base = `${month}月${day}日`;
  return year === referenceDate.getFullYear() ? base : `${year}年${base}`;
};

/**
 * できた日として選べる年・月・日の範囲（未来は選べない。いちばん前は生まれた年の1月1日）
 * 月・日は、選んでいる年・月に合わせて今日までで切る
 */
export const getDoneDateOptions = (
  birthday: string | null,
  selected: { year: number; month: number },
  referenceDate: Date
): { years: number[]; months: number[]; days: number[] } => {
  const thisYear = referenceDate.getFullYear();
  const thisMonth = referenceDate.getMonth() + 1;
  const firstYear = birthday ? Number(birthday.split('-')[0]) : thisYear - 100;
  const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  const lastMonth = selected.year === thisYear ? thisMonth : 12;
  const month = Math.min(selected.month, lastMonth);
  const daysInMonth = new Date(selected.year, month, 0).getDate();
  const lastDay = selected.year === thisYear && month === thisMonth ? referenceDate.getDate() : daysInMonth;
  return { years: range(firstYear, thisYear), months: range(1, lastMonth), days: range(1, lastDay) };
};

/** 選んだ年・月・日を、選べる範囲に収めて YYYY-MM-DD にする（月末・未来を丸める） */
export const clampDoneDate = (year: number, month: number, day: number, referenceDate: Date): string => {
  const { months, days } = getDoneDateOptions(null, { year, month }, referenceDate);
  const m = Math.min(month, months[months.length - 1]);
  const d = Math.min(day, days[days.length - 1]);
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

// =============== 次の一歩・やった一歩 ===============

/** 一歩の言葉を整える（前後の空白を落とし、上限で切る） */
export const normalizeWishStepText = (text: string): string => text.trim().slice(0, MAX_WISH_STEP_LENGTH);

/**
 * 次の一歩とやった一歩をノートに付け直す。空の次の一歩・空の記録はフィールドごと外す
 * （Firestore に空の値を残さない。記録は上限を超えたら古いものから落とす）
 */
export const withWishPlan = <T extends Partial<Note>>(note: T, nextStep: string, steps: WishStep[]): T => {
  const next = { ...note };
  const step = normalizeWishStepText(nextStep);
  if (step) next.nextStep = step;
  else delete next.nextStep;
  if (steps.length > 0) next.steps = steps.slice(-MAX_WISH_STEPS);
  else delete next.steps;
  return next;
};

/** やった一歩を1つ足す（古い順に並べ、同じ id は置き換える） */
export const appendWishStep = (steps: WishStep[], step: WishStep): WishStep[] =>
  [...steps.filter((s) => s.id !== step.id), { ...step, text: normalizeWishStepText(step.text) }]
    .sort((a, b) => a.doneAt.localeCompare(b.doneAt))
    .slice(-MAX_WISH_STEPS);

/** 今週の目標に入れたやりたいことの一歩の印（WeeklyGoal.sourceId） */
export const wishGoalSourceId = (noteId: string): string => `wish:${noteId}`;

/** 今週の目標の sourceId から、やりたいことの ID を取り出す（やりたいこと由来でなければ null） */
export const parseWishGoalSourceId = (sourceId: string | undefined): string | null =>
  sourceId && sourceId.startsWith('wish:') ? sourceId.slice('wish:'.length) || null : null;

/** 今週の目標から記録した一歩の ID（チェックを付け外ししても二重にならないように） */
export const wishStepIdForGoal = (goalId: string): string => `goal_${goalId}`;

// =============== TOP のノートの並び順 ===============

/** 並び順の保存形（端末のキャッシュと Firestore users/{uid}/settings/notesLayout で同じ形） */
export interface NotesLayout {
  /** ノートの並び（NoteKind）。知らない値は読み飛ばす（新しい版で増えたノートを古い版が読んでも壊れないように） */
  order: string[];
  /** ISO 8601。端末とサーバーで新しいほうを採る */
  updatedAt: string;
}

/**
 * 保存された並び順から、表示する順を決める。
 * 知らない値・重複は捨て、保存に無いノートは既定の順で後ろに足す。
 */
export const resolveNoteKindOrder = (saved: readonly string[] | null | undefined): NoteKind[] => {
  const known = new Set<string>(NOTE_KINDS);
  const result: NoteKind[] = [];
  for (const value of saved ?? []) {
    if (known.has(value) && !result.includes(value as NoteKind)) result.push(value as NoteKind);
  }
  for (const kind of NOTE_KINDS) {
    if (!result.includes(kind)) result.push(kind);
  }
  return result;
};

/** 端末とサーバーの並び順のうち、新しいほう（同じ時刻なら端末）。どちらも無ければ null */
export const pickNewerNotesLayout = (local: NotesLayout | null, remote: NotesLayout | null): NotesLayout | null => {
  if (!local) return remote;
  if (!remote) return local;
  return remote.updatedAt > local.updatedAt ? remote : local;
};

/** 同じ週目標をノート側で記録するときも、習慣タブと同じ履歴 ID を使う。 */
export const stepIdForEditor = (text: string, goal?: { title: string; id: string }) =>
  goal && goal.title === normalizeWishStepText(text) ? wishStepIdForGoal(goal.id) : createNoteId();

export const coverPaywallAction = (dirty: boolean, savable: boolean) =>
  !dirty ? 'open' : savable ? 'save' : 'keepEditing';
