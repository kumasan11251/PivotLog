/**
 * 「昨日のあなたの言葉」（前日の「明日、大切にしたいこと」）への答え。
 *
 * - done: できた
 * - carried: また明日（今日の「明日、大切にしたいこと」に持ち越す）
 * - 答えないことも選べる（null）。「できなかった」「やめる」は置かない（押さない＝手放す）
 */
export type PreviousFocusResult = 'done' | 'carried';

export const isPreviousFocusResult = (value: unknown): value is PreviousFocusResult =>
  value === 'done' || value === 'carried';

/** 保存値を読むとき用。未知の値・未設定は null（未回答）に寄せる */
export const normalizePreviousFocusResult = (value: unknown): PreviousFocusResult | null =>
  isPreviousFocusResult(value) ? value : null;

/** 今日の「明日」欄に、昨日の言葉がもう入っているか */
export const containsPreviousFocus = (tomorrow: string, focus: string): boolean => {
  const target = focus.trim();
  return target.length > 0 && tomorrow.includes(target);
};

/**
 * 「また明日」を選んだときの「明日」欄。
 * 空欄のときだけ昨日の言葉を入れる。書いてある内容は上書きしない（追記は本人が選ぶ）
 */
export const carryPreviousFocus = (tomorrow: string, focus: string): string =>
  tomorrow.trim() ? tomorrow : focus.trim();

/** 「足す」を選んだときの「明日」欄（末尾に改行して足す） */
export const appendPreviousFocus = (tomorrow: string, focus: string): string => {
  const base = tomorrow.replace(/\s+$/, '');
  const target = focus.trim();
  if (!base) return target;
  if (containsPreviousFocus(base, target)) return tomorrow;
  return `${base}\n${target}`;
};

/**
 * 「また明日」を取り消した（または「できた」に切り替えた）ときの「明日」欄。
 * 持ち越した言葉が手つかずのまま残っているときだけ外す。本人が書き換えていれば触らない
 */
export const uncarryPreviousFocus = (tomorrow: string, focus: string): string => {
  const target = focus.trim();
  if (!target) return tomorrow;
  const trimmed = tomorrow.trim();
  if (trimmed === target) return '';
  const suffix = `\n${target}`;
  if (trimmed.endsWith(suffix)) return trimmed.slice(0, -suffix.length);
  return tomorrow;
};
