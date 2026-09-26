const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 期待値は日本時間で固定（夏時間のある地域では、またいだ分だけ実際の経過時間が1時間ずれるのが正しい）
process.env.TZ = 'Asia/Tokyo';

// 本番TSをそのまま読み込む（scripts/review-prompt.test.cjs と同じ方式）
function load(file) {
  file = path.resolve(__dirname, '..', file);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}

const { calculateTimeLeftAt, calculateTargetDate, addMonthsClamped } = load('src/utils/timeCalculations.ts');

const ymd = (t) => `${t.years}年${t.months}月${t.days}日 ${t.hours}:${t.minutes}:${t.seconds}`;

test('月末に丸めて月を足す', () => {
  const d = addMonthsClamped(new Date(2026, 0, 31, 18, 30), 1);
  assert.deepEqual([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()], [2026, 2, 28, 18, 30]);
  const leap = addMonthsClamped(new Date(2027, 11, 31), 2);
  assert.deepEqual([leap.getFullYear(), leap.getMonth() + 1, leap.getDate()], [2028, 2, 29]);
  const back = addMonthsClamped(new Date(2026, 2, 31), -1);
  assert.deepEqual([back.getMonth() + 1, back.getDate()], [2, 28]);
});

test('月末付近で「日」が30を超えない（9/29 に「02月32日」と出ていた不具合）', () => {
  // 2026-09-29 18:14 → 2070-01-01 は、43年3か月2日5時間46分
  assert.equal(ymd(calculateTimeLeftAt('1990-01-01', 80, new Date(2026, 8, 29, 18, 14))), '43年3月2日 5:46:0');
});

test('大みそかの夜：残り1時間は「43年0か月0日1時間」', () => {
  assert.equal(ymd(calculateTimeLeftAt('1990-01-01', 80, new Date(2026, 11, 31, 23, 0))), '43年0月0日 1:0:0');
});

test('31日起点で2月をまたぐ', () => {
  // 2026-01-31 12:00 → 2070-03-31：44年足して 2070-01-31、1か月足して 2/28（丸め）、そこから 3/31 0:00 まで 30日12時間
  assert.equal(ymd(calculateTimeLeftAt('1990-03-31', 80, new Date(2026, 0, 31, 12, 0))), '44年1月30日 12:0:0');
});

test('ふだんの日は従来どおり', () => {
  assert.equal(ymd(calculateTimeLeftAt('1990-01-01', 80, new Date(2026, 8, 26, 15, 0))), '43年3月5日 9:0:0');
  assert.equal(ymd(calculateTimeLeftAt('1990-06-15', 80, new Date(2026, 5, 15, 0, 0))), '44年0月0日 0:0:0');
});

test('目標日を過ぎたら全部0', () => {
  const t = calculateTimeLeftAt('1940-01-01', 80, new Date(2026, 0, 1));
  assert.equal(ymd(t), '0年0月0日 0:0:0');
  assert.equal(t.totalDays, 0);
});

test('3年分の毎日×いろいろな誕生日で、年月日が矛盾しない', () => {
  const birthdays = ['1990-01-01', '1990-01-15', '1990-01-29', '1990-01-31', '1992-02-29', '1985-03-31', '1995-12-31', '2000-08-30'];
  let checked = 0;
  for (const birthday of birthdays) {
    const target = calculateTargetDate(birthday, 80);
    for (let i = 0; i < 366 * 3; i++) {
      for (const hour of [0, 12, 23]) {
        const now = new Date(2026, 0, 1 + i, hour, 17, 42);
        const t = calculateTimeLeftAt(birthday, 80, now);
        const months = t.years * 12 + t.months;
        const anchor = addMonthsClamped(now, months);
        const next = addMonthsClamped(now, months + 1);
        const label = `${birthday} / ${now.toString()} → ${ymd(t)}`;
        assert.ok(t.months >= 0 && t.months <= 11, label);
        assert.ok(t.days >= 0 && t.days <= 30, label);
        // 月数は「足しても目標日を越えない最大」
        assert.ok(anchor <= target && next > target, label);
        // 年月を足した時点＋日時分秒で、ちょうど目標日になる
        const rebuilt = anchor.getTime() + (((t.days * 24 + t.hours) * 60 + t.minutes) * 60 + t.seconds) * 1000;
        assert.equal(rebuilt, target.getTime(), label);
        checked++;
      }
    }
  }
  assert.ok(checked > 20000);
});
