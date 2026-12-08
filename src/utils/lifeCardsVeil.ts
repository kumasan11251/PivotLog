/**
 * ホームの「残りの時間」「人生の進捗」カードを、その日最初だけぼかすかどうかの判定
 * - 見慣れて背景になるのを防ぐため、1日の最初にだけ自分の手でめくってもらう
 * - めくったらその日はもうぼかさない（何度も開く人の手間にしない）
 * - まだ1日も記録していない人（初日）はぼかさない。見慣れる前なので、まずはそのまま見てもらう
 */

export type LifeCardsVeilDecision =
  /** ぼかして、タップでめくってもらう */
  | 'veiled'
  /** その日はもうめくった */
  | 'revealed'
  /** 記録がまだ無いのでぼかさない（その日はめくった扱いにして、あとで記録してもぼかさない） */
  | 'skipped';

interface DecideParams {
  /** 最後にめくった日（`YYYY-MM-DD`、1日の開始時刻を反映した「今日」）。無ければ null */
  revealedDate: string | null;
  /** 1日の開始時刻を反映した今日 */
  today: string;
  /** 累計の記録日数 */
  totalDays: number;
}

export const decideLifeCardsVeil = ({ revealedDate, today, totalDays }: DecideParams): LifeCardsVeilDecision => {
  if (revealedDate === today) return 'revealed';
  if (totalDays < 1) return 'skipped';
  return 'veiled';
};

/** 保存値を読む。日付の形でなければ無かったことにする */
export const parseRevealedDate = (raw: string | null): string | null =>
  raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
