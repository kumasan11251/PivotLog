const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（相対importは同じ方法で辿る）
function loader() {
  const cache = new Map();
  const load = (file) => {
    file = path.resolve(__dirname, '..', file);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const requireLocal = (id) =>
      id.startsWith('.') ? load(path.resolve(path.dirname(file), `${id}.ts`)) : require(id);
    new Function('require', 'module', 'exports', code)(requireLocal, module, module.exports);
    return module.exports;
  };
  return load;
}
const {
  getHabitAchievementLevel,
  getHabitFillOpacity,
  getHabitChainLink,
  getHabitStreakStats,
  formatHabitStreakLine,
} = loader()('src/utils/habitAchievement.ts');

const full = { total: 2, completed: 2 };
const partial = { total: 2, completed: 1 };
const planned = { total: 2, completed: 0 };

test('達成度レベル: 項目なし/予定/一部/全部', () => {
  assert.equal(getHabitAchievementLevel(undefined), 'none');
  assert.equal(getHabitAchievementLevel({ total: 0, completed: 0 }), 'none');
  assert.equal(getHabitAchievementLevel(planned), 'planned');
  assert.equal(getHabitAchievementLevel(partial), 'partial');
  assert.equal(getHabitAchievementLevel(full), 'full');
  assert.equal(getHabitAchievementLevel({ total: 1, completed: 1 }), 'full');
});

test('塗りの濃さ: 達成数が増えるほど濃く、全部達成で不透明', () => {
  assert.equal(getHabitFillOpacity(undefined), 0);
  assert.equal(getHabitFillOpacity({ total: 3, completed: 0 }), 0);
  const one = getHabitFillOpacity({ total: 3, completed: 1 });
  const two = getHabitFillOpacity({ total: 3, completed: 2 });
  assert.ok(one > 0 && one < two && two < 1, `${one} < ${two} < 1 であること`);
  assert.equal(getHabitFillOpacity({ total: 3, completed: 3 }), 1);
});

test('鎖: 1つでも達成した日同士をつなぎ、全部達成同士だけ太くする', () => {
  assert.equal(getHabitChainLink(full, full), 'strong');
  assert.equal(getHabitChainLink(full, partial), 'light');
  assert.equal(getHabitChainLink(partial, partial), 'light');
  assert.equal(getHabitChainLink(full, planned), 'none');
  assert.equal(getHabitChainLink(full, undefined), 'none');
  assert.equal(getHabitChainLink(undefined, undefined), 'none');
});

test('連続日数: 1つでも達成した日をつづきとして数え、今日も含める', () => {
  const byDate = { '2026-09-17': full, '2026-09-18': partial, '2026-09-19': full };
  assert.deepEqual(getHabitStreakStats(byDate, '2026-09-19'), { current: 3, totalAchievedDays: 3 });
});

test('連続日数: 今日がまだ未達でも昨日までのつづきは途切れ扱いにしない', () => {
  const byDate = { '2026-09-17': full, '2026-09-18': full, '2026-09-19': planned };
  assert.deepEqual(getHabitStreakStats(byDate, '2026-09-19'), { current: 2, totalAchievedDays: 2 });
});

test('連続日数: 抜けた日・1つも達成しなかった日で途切れ、累計は減らない', () => {
  const byDate = { '2026-09-10': full, '2026-09-11': partial, '2026-09-13': planned, '2026-09-18': full };
  assert.deepEqual(getHabitStreakStats(byDate, '2026-09-19'), { current: 1, totalAchievedDays: 3 });
  assert.deepEqual(getHabitStreakStats(byDate, '2026-09-20'), { current: 0, totalAchievedDays: 3 });
});

test('連続日数: 未来の達成は数えない', () => {
  const byDate = { '2026-09-19': full, '2026-09-25': full };
  assert.deepEqual(getHabitStreakStats(byDate, '2026-09-19'), { current: 1, totalAchievedDays: 1 });
});

test('見出しの一行: 0日とは言わず、やさしく伝える', () => {
  assert.equal(formatHabitStreakLine({ current: 0, totalAchievedDays: 0 }), null);
  assert.equal(
    formatHabitStreakLine({ current: 0, totalAchievedDays: 5 }),
    '今日からまたつなげられます ・ これまで5日達成'
  );
  assert.equal(formatHabitStreakLine({ current: 3, totalAchievedDays: 3 }), '3日つづいています');
  assert.equal(formatHabitStreakLine({ current: 3, totalAchievedDays: 8 }), '3日つづいています ・ これまで8日達成');
});

test('英語の連続達成表示は未達成の0日を出さず、累計1日を単数形にする', () => {
  assert.equal(formatHabitStreakLine({ current: 0, totalAchievedDays: 0 }, true), null);
  assert.equal(formatHabitStreakLine({ current: 0, totalAchievedDays: 1 }, true), 'Start again today · 1 day in total');
  assert.equal(formatHabitStreakLine({ current: 1, totalAchievedDays: 1 }, true), '1-day streak');
  assert.equal(formatHabitStreakLine({ current: 2, totalAchievedDays: 5 }, true), '2-day streak · 5 days in total');
});
