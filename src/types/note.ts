// 人生ノートのデータ型（設計: plans/notes-feature-design.md）
import type { DiaryPhoto } from './diaryPhoto';

/**
 * ノートの区分
 * - insight: 気づき（日記を書く中でふと思ったこと。自由メモ）
 * - wish: やりたいこと（いつか叶えたいこと。「◯歳までに」を付けられる）
 */
export type NoteKind = 'insight' | 'wish';

/** 区分の表示順 */
export const NOTE_KINDS: NoteKind[] = ['insight', 'wish'];

/** 無料プランで書ける件数（区分ごと）。プレミアムは無制限 */
export const FREE_NOTE_LIMITS: Record<NoteKind, number> = {
  insight: 3,
  wish: 3,
};

/** やりたいことの短い言葉の最大文字数（習慣のタイトルと同じ） */
export const MAX_NOTE_TITLE_LENGTH = 40;

/** 気づきの本文・気づきのメモ・やりたいことのメモの最大文字数 */
export const MAX_NOTE_BODY_LENGTH = 2000;

/** 絵文字を選んでいない気づきに、今日の視点・ウィジェットで添える絵文字 */
export const DEFAULT_INSIGHT_ICON = '💭';

/**
 * 気づきに付けられる絵文字（先頭は「選んでいない」扱いの既定）。
 * 古い端末でも出るよう、新しい絵文字は入れない。減らしても、保存済みのものはそのまま出る
 */
export const INSIGHT_ICONS: readonly string[] = [
  DEFAULT_INSIGHT_ICON, '💡', '🌱', '🌸', '🍀', '🍂',
  '🌊', '🌈', '🌞', '🌙', '⭐', '🔥',
  '🧭', '🔑', '👣', '📖', '☕', '💤',
  '🎵', '🎨', '🤝', '💛', '😊', '😌',
];

/** 気づきの絵文字の最大の長さ（Firestore ルールと同じ） */
export const MAX_NOTE_ICON_LENGTH = 16;

/** やりたいことの「次の一歩」・記録した一歩の最大文字数（今週の目標のタイトルと同じ） */
export const MAX_WISH_STEP_LENGTH = 40;

/** やりたいこと1件に残しておく一歩の最大数（超えたら古いものから落とす） */
export const MAX_WISH_STEPS = 200;

/** やりたいことに向けて「やった」一歩 */
export interface WishStep {
  /** 週目標のチェックを外しても本人がノートで記録した履歴は残す */
  recordedInNote?: boolean;
  /** クライアントで生成。今週の目標から記録したものは `goal_{目標ID}`（付け外しで二重にならないように） */
  id: string;
  text: string;
  /** やった日（YYYY-MM-DD） */
  doneAt: string;
}

export interface Note {
  /** クライアントで生成する（オフラインでも作れるように） */
  id: string;
  kind: NoteKind;
  /** wish の短い言葉。insight は空文字 */
  title: string;
  /** insight の本文。wish では任意のメモ */
  body: string;
  /** insight のみ: 本文とは別の任意のメモ。空なら付けない */
  memo?: string;
  /** insight のみ: 本人が選んだ絵文字。選んでいない（既定の💭）なら付けない */
  icon?: string;
  /** ISO 8601 */
  createdAt: string;
  /** ISO 8601 */
  updatedAt: string;
  /** wish のみ: 「◯歳までに」 */
  targetAge?: number;
  /** wish のみ: できた日（YYYY-MM-DD） */
  doneAt?: string;
  /** wish のみ: 次の一歩（ゴールから逆にたどって、いまできること）。空なら付けない */
  nextStep?: string;
  /** wish のみ: やった一歩（古い順）。1つもなければ付けない */
  steps?: WishStep[];
  /** 長押しで並び替えたときの順（小さいほど上。wish は同じ年齢の中の順）。並び替える前のものは付けない */
  sortOrder?: number;
  /**
   * wish のみ: 表紙の写真の参照（プレミアムだけが付けられる）。無ければ付けない。
   * 本体は日記の写真と同じ仕組みで、端末 note-covers/{id}.jpg と Storage users/{uid}/noteCovers/{id}.jpg
   */
  cover?: DiaryPhoto;
}
