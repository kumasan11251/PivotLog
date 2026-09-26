/**
 * 時間計算のユーティリティ関数
 */

export interface TimeLeft {
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalDays: number; // 日のみ表示用(小数点以下含む)
  totalWeeks: number; // 週のみ表示用(小数点以下含む)
  totalYears: number; // 年のみ表示用(小数点以下含む)
}

/**
 * 誕生日と目標寿命から目標日を計算する
 */
export const calculateTargetDate = (
  birthday: string,
  targetLifespan: number
): Date => {
  const [year, month, day] = birthday.split('-').map(Number);
  return new Date(year + targetLifespan, month - 1, day, 0, 0, 0, 0);
};

/**
 * 誕生日文字列からDateオブジェクトを生成する
 */
export const parseBirthday = (birthday: string): Date => {
  const [year, month, day] = birthday.split('-').map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
};

/**
 * date に months か月を足す。移動先の月に同じ日が無ければ月末に丸める（1/31 + 1か月 = 2/28）。
 * 時刻はそのまま保つ
 */
export const addMonthsClamped = (date: Date, months: number): Date => {
  const result = new Date(date);
  const day = date.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const lastDayOfMonth = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, lastDayOfMonth));
  return result;
};

/**
 * 目標日までの残り時間を referenceDate ベースで計算する純粋関数。
 * native (Swift/Kotlin) 移植時の仕様固定用。`calculateTimeLeft` はこの薄い wrapper。
 */
export const calculateTimeLeftAt = (
  birthday: string,
  targetLifespan: number,
  referenceDate: Date
): TimeLeft => {
  const now = referenceDate;
  const targetDate = calculateTargetDate(birthday, targetLifespan);

  const diffMs = targetDate.getTime() - now.getTime();

  if (diffMs <= 0) {
    return {
      years: 0,
      months: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      totalDays: 0,
      totalWeeks: 0,
      totalYears: 0,
    };
  }

  // 「今」から何か月足しても目標日を越えないかを数える。
  // 足すたびに前の結果へ setMonth を重ねると、29〜31日起点で存在しない日（2/30 など）が翌月へあふれ、
  // 月を1つ取りこぼして「02月32日」のような表示になるため、毎回「今」から直接足して月末に丸める
  let months =
    (targetDate.getFullYear() - now.getFullYear()) * 12 + (targetDate.getMonth() - now.getMonth());
  while (months > 0 && addMonthsClamped(now, months).getTime() > targetDate.getTime()) {
    months--;
  }

  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;

  // 年・月を足した時点から目標日までの残りを、日・時・分・秒に分ける
  const anchor = addMonthsClamped(now, months);
  const remainingSeconds = Math.floor((targetDate.getTime() - anchor.getTime()) / 1000);
  const remainingDays = Math.floor(remainingSeconds / (60 * 60 * 24));

  // 総日数、週数、年数の計算
  const totalDays = diffMs / (1000 * 60 * 60 * 24);
  const totalWeeks = totalDays / 7;
  const totalYears = totalDays / 365.25;

  return {
    years,
    months: remainingMonths,
    days: remainingDays,
    hours: Math.floor(remainingSeconds / (60 * 60)) % 24,
    minutes: Math.floor(remainingSeconds / 60) % 60,
    seconds: remainingSeconds % 60,
    totalDays,
    totalWeeks,
    totalYears,
  };
};

/**
 * 目標日までの残り時間を計算する（現在時刻基準）
 */
export const calculateTimeLeft = (
  birthday: string,
  targetLifespan: number
): TimeLeft => calculateTimeLeftAt(birthday, targetLifespan, new Date());

/**
 * referenceDate ベースの人生進捗率（0-100）。native 移植用の純粋関数。
 */
export const calculateLifeProgressAt = (
  birthday: string,
  targetLifespan: number,
  referenceDate: Date
): number => {
  const birthdayDate = parseBirthday(birthday);
  const targetDate = calculateTargetDate(birthday, targetLifespan);

  const totalLifeMs = targetDate.getTime() - birthdayDate.getTime();
  const livedMs = referenceDate.getTime() - birthdayDate.getTime();
  const progress = (livedMs / totalLifeMs) * 100;

  return Math.min(Math.max(progress, 0), 100);
};

/**
 * 人生の進捗率を計算する（0-100、現在時刻基準）
 */
export const calculateLifeProgress = (
  birthday: string,
  targetLifespan: number
): number => calculateLifeProgressAt(birthday, targetLifespan, new Date());

/**
 * 現在の年齢を計算する（小数点以下含む）
 */
export const calculateCurrentAge = (birthday: string): number => {
  const now = new Date();
  const birthdayDate = parseBirthday(birthday);

  const diffMs = now.getTime() - birthdayDate.getTime();
  const ageInYears = diffMs / (1000 * 60 * 60 * 24 * 365.25);

  return Math.max(0, ageInYears);
};
