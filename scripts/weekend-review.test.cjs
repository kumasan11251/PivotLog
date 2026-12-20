const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（weekendReview → dateUtils の相対 import だけ解決する）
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
const review = load('src/utils/weekendReview.ts');

const baseInput = () => ({
  hasDiaryEntry: false,
  habits: { completed: 0, total: 0 },
  weeklyGoals: { completed: 0, total: 0 },
  hasInsight: false,
  nextWeek: { goalCount: 0, candidateCount: 0, unresolvedCandidateCount: 0 },
  viewedSteps: [],
});
const byKey = (steps) => Object.fromEntries(steps.map((step) => [step.key, step]));

test('表示する日：日曜は5ステップ版、月曜は1行版、それ以外は出さない', () => {
  assert.equal(review.getWeekendReviewVariant('2026-09-20'), 'sunday');
  assert.equal(review.getWeekendReviewVariant('2026-09-21'), 'monday');
  assert.equal(review.getWeekendReviewVariant('2026-09-19'), null); // 土
  assert.equal(review.getWeekendReviewVariant('2026-09-22'), null); // 火
  assert.equal(review.getWeekendReviewVariant('not-a-date'), null);
});

test('対象週の月曜：日曜は今週、月曜は先週', () => {
  assert.equal(review.getWeekendReviewWeekStart('2026-09-20', 'sunday'), '2026-09-14');
  assert.equal(review.getWeekendReviewWeekStart('2026-09-21', 'monday'), '2026-09-14');
  // 年をまたぐ週（2026-12-28 月 〜 2027-01-03 日）
  assert.equal(review.getWeekendReviewWeekStart('2027-01-03', 'sunday'), '2026-12-28');
  assert.equal(review.getWeekendReviewWeekStart('2027-01-04', 'monday'), '2026-12-28');
});

test('何もしていない日曜：日記・生成・来週が todo、習慣と目標は対象なし', () => {
  const steps = byKey(review.buildWeekendReviewSteps(baseInput()));
  assert.equal(steps.diary.status, 'todo');
  assert.equal(steps.habits.status, 'none');
  assert.equal(steps.weeklyGoals.status, 'none');
  assert.equal(steps.generate.status, 'todo');
  assert.equal(steps.nextWeek.status, 'todo');
  assert.equal(steps.nextWeek.detail, '生成のあとで');
  assert.equal(review.countSettledSteps(Object.values(steps)), 2);
  assert.equal(review.isWeekendReviewComplete(Object.values(steps)), false);
});

test('チェック系：全部チェックか「見た」で済み。未チェックが残っていて見ていなければ todo', () => {
  const partial = byKey(review.buildWeekendReviewSteps({ ...baseInput(), habits: { completed: 3, total: 5 } }));
  assert.equal(partial.habits.status, 'todo');
  assert.equal(partial.habits.detail, '3/5 完了');

  const viewed = byKey(
    review.buildWeekendReviewSteps({ ...baseInput(), habits: { completed: 3, total: 5 }, viewedSteps: ['habits'] })
  );
  assert.equal(viewed.habits.status, 'done');
  assert.equal(viewed.habits.detail, '3/5 完了');

  const all = byKey(review.buildWeekendReviewSteps({ ...baseInput(), weeklyGoals: { completed: 2, total: 2 } }));
  assert.equal(all.weeklyGoals.status, 'done');
});

test('来週の目標：決めていれば済み、候補を選び終えても済み、候補が残っていれば数を出す', () => {
  const decided = byKey(
    review.buildWeekendReviewSteps({ ...baseInput(), hasInsight: true, nextWeek: { goalCount: 2, candidateCount: 3, unresolvedCandidateCount: 1 } })
  );
  assert.equal(decided.nextWeek.status, 'done');
  assert.equal(decided.nextWeek.detail, '2つ決めました');

  const allDismissed = byKey(
    review.buildWeekendReviewSteps({ ...baseInput(), hasInsight: true, nextWeek: { goalCount: 0, candidateCount: 3, unresolvedCandidateCount: 0 } })
  );
  assert.equal(allDismissed.nextWeek.status, 'done');

  const pending = byKey(
    review.buildWeekendReviewSteps({ ...baseInput(), hasInsight: true, nextWeek: { goalCount: 0, candidateCount: 3, unresolvedCandidateCount: 2 } })
  );
  assert.equal(pending.nextWeek.status, 'todo');
  assert.equal(pending.nextWeek.detail, '候補が2つ');

  // 生成したが候補が出なかった週は、自分で決める案内
  const noCandidates = byKey(review.buildWeekendReviewSteps({ ...baseInput(), hasInsight: true }));
  assert.equal(noCandidates.nextWeek.detail, 'ひとつからでも');
});

test('全部済んだ日曜', () => {
  const steps = review.buildWeekendReviewSteps({
    hasDiaryEntry: true,
    habits: { completed: 2, total: 2 },
    weeklyGoals: { completed: 1, total: 3 },
    hasInsight: true,
    nextWeek: { goalCount: 1, candidateCount: 2, unresolvedCandidateCount: 1 },
    viewedSteps: ['weeklyGoals'],
  });
  assert.equal(review.isWeekendReviewComplete(steps), true);
  assert.equal(review.countSettledSteps(steps), 5);
});

test('生成の行の状態', () => {
  const base = { hasInsight: false, isGenerating: false, entryCount: 5, minEntries: 3, isPremium: true, remainingThisMonth: null };
  assert.equal(review.getGenerateAvailability(base), 'ready');
  assert.equal(review.getGenerateAvailability({ ...base, hasInsight: true }), 'done');
  assert.equal(review.getGenerateAvailability({ ...base, isGenerating: true }), 'generating');
  assert.equal(review.getGenerateAvailability({ ...base, entryCount: 2 }), 'insufficient');
  // 無料：残りがあれば生成できる、使い切ったら言い換え（ペイウォールには飛ばさない）
  assert.equal(review.getGenerateAvailability({ ...base, isPremium: false, remainingThisMonth: 1 }), 'ready');
  assert.equal(review.getGenerateAvailability({ ...base, isPremium: false, remainingThisMonth: 0 }), 'free_used');
  // 生成済みなら無料枠に関係なく「見る」
  assert.equal(review.getGenerateAvailability({ ...base, hasInsight: true, isPremium: false, remainingThisMonth: 0 }), 'done');
});

test('生成の行の右側の状態文字（ready は空。行はどの状態でもタップで画面へ）', () => {
  assert.equal(review.getGenerateStepDetail('ready', 5, 3), '');
  assert.equal(review.getGenerateStepDetail('done', 5, 3), '生成しました');
  assert.equal(review.getGenerateStepDetail('generating', 5, 3), 'AIが読んでいます…');
  assert.equal(review.getGenerateStepDetail('insufficient', 2, 3), '記録が2/3日分');
  assert.equal(review.getGenerateStepDetail('free_used', 5, 3), '今月の無料分は使用済み');
});

test('English copy preserves weekend review state, counts and generation eligibility', () => {
  const { en } = load('src/i18n/messages.ts');
  const t = (key, params) => en[key].replace(/{{(\w+)}}/g, (_, name) => String(params[name]));
  const input = { ...baseInput(), habits: { completed: 1, total: 2 } };
  const steps = review.buildWeekendReviewSteps(input, t);
  const state = ({ key, status }) => [key, status];
  assert.deepEqual(steps.map(state), review.buildWeekendReviewSteps(input).map(state));
  assert.equal(byKey(steps).habits.detail, '1/2 done');
  assert.equal(review.getGenerateStepDetail('insufficient', 1, 3, t), '1/3 days');
  assert.doesNotMatch(JSON.stringify(steps), /[ぁ-龥]/);
});
