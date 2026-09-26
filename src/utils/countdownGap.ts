/**
 * 「前回からの差分」の判定と文言
 *
 * 毎日同じ形で動き続けるカウントダウンは、秒が動いていても数日で背景になる。
 * ホームを開いた瞬間だけ「前にこの数字を見たとき」の値から今の値まで数字を減らして見せ、
 * 見ていないあいだにも時間は流れていたことに気づいてもらうための仕組み。
 *
 * - 6時間未満：出さない（1日に何度も開く人のジャマをしない）
 * - 6時間〜2日：数字のアニメーション＋控えめな1行
 * - 2日以上：「おかえりなさい」を添えてしっかり見せる
 *
 * 責める言い方（「〇日も開いていません」「失った」など）はしない。事実だけを静かに伝える。
 */

const HOUR_MS = 1000 * 60 * 60;
const DAY_MS = HOUR_MS * 24;

/** これより短い間隔では差分を出さない */
export const COUNTDOWN_GAP_MIN_MS = 6 * HOUR_MS;
/** これ以上空いたら「おかえりなさい」を添える */
export const COUNTDOWN_GAP_STRONG_MS = 2 * DAY_MS;

export type CountdownGapLevel = 'none' | 'subtle' | 'strong';

/** 前回見た時刻からの経過（ミリ秒）で表示の強さを決める。時計の巻き戻りなど負の値は出さない */
export const getCountdownGapLevel = (gapMs: number): CountdownGapLevel => {
  if (!Number.isFinite(gapMs) || gapMs < COUNTDOWN_GAP_MIN_MS) return 'none';
  if (gapMs < COUNTDOWN_GAP_STRONG_MS) return 'subtle';
  return 'strong';
};

/**
 * 経過時間を日本語で表す
 * - 1日未満：「22時間14分」（分が0なら「22時間」）
 * - 1〜7日未満：「3日と3時間」（時間が0なら「3日」）
 * - 7日以上：「12日」
 */
export const formatCountdownGap = (gapMs: number): string => {
  const totalMinutes = Math.max(0, Math.floor(gapMs / (1000 * 60)));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;

  if (days === 0) {
    return minutes > 0 ? `${hours}時間${minutes}分` : `${hours}時間`;
  }
  if (days < 7) {
    return hours > 0 ? `${days}日と${hours}時間` : `${days}日`;
  }
  return `${days.toLocaleString('ja-JP')}日`;
};

/** カウントダウンの下に添える1行。none のときは null */
export const getCountdownGapCaption = (gapMs: number): string | null => {
  const level = getCountdownGapLevel(gapMs);
  if (level === 'none') return null;
  const duration = formatCountdownGap(gapMs);
  return level === 'strong'
    ? `おかえりなさい。前回ひらいてから、${duration}`
    : `前回ひらいてから、${duration}`;
};

/** 保存値（ミリ秒の文字列）を読む。壊れた値・未来の値は無かったことにする */
export const parseLastCountdownView = (raw: string | null, nowMs: number): number | null => {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > nowMs) return null;
  return value;
};
