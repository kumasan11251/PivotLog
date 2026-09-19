const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（weekUtils → dateUtils の相対 import だけ解決する）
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
    const requireLocal = (id) => {
      if (id.startsWith('.')) return load(path.resolve(path.dirname(file), `${id}.ts`));
      return require(id);
    };
    new Function('require', 'module', 'exports', code)(requireLocal, module, module.exports);
    return module.exports;
  };
  return load;
}
const load = loader();
const week = load('src/utils/weekUtils.ts');

const d = (s) => {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day, 12, 0, 0, 0);
};

test('ふりかえり対象週：月〜土は先週', () => {
  // 2026-09-14（月）〜 09-20（日）は 2026-W38。その前の週が W37
  assert.equal(week.getReviewableWeekKey(d('2026-09-14')), '2026-W37'); // 月
  assert.equal(week.getReviewableWeekKey(d('2026-09-16')), '2026-W37'); // 水
  assert.equal(week.getReviewableWeekKey(d('2026-09-19')), '2026-W37'); // 土
});

test('ふりかえり対象週：日曜は今週', () => {
  assert.equal(week.getReviewableWeekKey(d('2026-09-20')), '2026-W38'); // 日
  // 翌日の月曜も同じ週が対象（月曜に開いても同じふりかえりが続く）
  assert.equal(week.getReviewableWeekKey(d('2026-09-21')), '2026-W38');
});

test('ふりかえり対象週：年末年始（2026年はISO 53週）', () => {
  // 2026-12-28（月）〜 2027-01-03（日）は 2026-W53
  assert.equal(week.getReviewableWeekKey(d('2027-01-02')), '2026-W52'); // 土 → 先週
  assert.equal(week.getReviewableWeekKey(d('2027-01-03')), '2026-W53'); // 日 → 今週
  assert.equal(week.getReviewableWeekKey(d('2027-01-04')), '2026-W53'); // 月 → 先週（=同じ週）
});

test('isWeekReviewable：対象週以前だけ true', () => {
  const sat = d('2026-09-19');
  assert.equal(week.isWeekReviewable('2026-W37', sat), true);
  assert.equal(week.isWeekReviewable('2026-W36', sat), true);
  assert.equal(week.isWeekReviewable('2026-W38', sat), false); // 土曜に今週は不可

  const sun = d('2026-09-20');
  assert.equal(week.isWeekReviewable('2026-W38', sun), true); // 日曜は今週OK
  assert.equal(week.isWeekReviewable('2026-W39', sun), false); // 来週は不可
});

test('isCurrentWeek / isLastWeek', () => {
  const sun = d('2026-09-20');
  assert.equal(week.isCurrentWeek('2026-W38', sun), true);
  assert.equal(week.isLastWeek('2026-W38', sun), false);
  assert.equal(week.isLastWeek('2026-W37', sun), true);
  const mon = d('2026-09-21');
  assert.equal(week.isCurrentWeek('2026-W38', mon), false);
  assert.equal(week.isLastWeek('2026-W38', mon), true);
});

test('対象週の情報は月曜始まり・日曜終わり', () => {
  const info = week.getWeekInfoFromKey(week.getReviewableWeekKey(d('2026-09-20')));
  assert.equal(info.startDate, '2026-09-14');
  assert.equal(info.endDate, '2026-09-20');
});
