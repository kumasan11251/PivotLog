const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（型だけの import は transpile で消えるので Firebase 境界は不要）
function loader(stubs = {}) {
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
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.startsWith('.')) return load(path.resolve(path.dirname(file), `${id}.ts`));
      return require(id);
    };
    new Function('require', 'module', 'exports', code)(requireLocal, module, module.exports);
    return module.exports;
  };
  return load;
}
const load = loader();
const goals = load('src/utils/weeklyInsightGoals.ts');
const docs = load('src/utils/weeklyInsightDocument.ts');
const { emptyWeeklyGoals } = load('src/types/weeklyGoal.ts');

const WEEK_KEY = '2026-W38';
const GENERATED_AT = '2026-09-21T00:00:00.000Z';
const GEN = String(Date.parse(GENERATED_AT));
const insight = {
  weekStartDate: '2026-09-14',
  weekEndDate: '2026-09-20',
  entryCount: 5,
  good: { headline: '良い流れ', body: '本文A', quotes: [{ date: '2026-09-15', quote: '引用' }] },
  change: { headline: '変えたいこと', body: '本文B', quotes: [] },
  nextWeek: {
    body: 'ひとこと',
    candidates: [
      { title: '平日3日、朝に本を読む', reason: '理由1' },
      { title: '   ', reason: '空タイトルは落ちる' },
      { title: '水曜に1回走る', reason: '理由2' },
    ],
  },
  generatedAt: GENERATED_AT,
  modelVersion: 'test',
  schemaVersion: 3,
};

// 本番と同じ引数で候補一覧を作る
const candidatesOf = (data = insight) => goals.getInsightGoalCandidates(WEEK_KEY, data.generatedAt, data.nextWeek.candidates);

test('候補IDはふりかえりの週・生成日時・並び順で一意になり、判定できる', () => {
  assert.equal(goals.insightCandidateId(WEEK_KEY, GENERATED_AT, 0), `insight:2026-W38:${GEN}:0`);
  assert.ok(goals.isInsightCandidateId(`insight:2026-W38:${GEN}:2`));
  assert.ok(!goals.isInsightCandidateId('1758000000_abc'));
  // 生成日時として解釈できない文字列でも壊れない（英数字だけ残す）
  assert.equal(goals.insightCandidateId(WEEK_KEY, 'not a date!', 1), 'insight:2026-W38:notadate:1');
});

test('候補は WeeklyGoal と同じ形に変換され、空タイトルは除かれる', () => {
  const list = candidatesOf();
  assert.deepEqual(list.map((c) => c.id), [`insight:2026-W38:${GEN}:0`, `insight:2026-W38:${GEN}:2`]);
  assert.deepEqual(list[0], { id: `insight:2026-W38:${GEN}:0`, title: '平日3日、朝に本を読む', reason: '理由1', completed: false });
  assert.deepEqual(goals.getInsightGoalCandidates(WEEK_KEY, GENERATED_AT, undefined), []);
});

test('再生成（生成日時が変わる）すると候補IDが変わり、前回の採用／見送りは引き継がれない', () => {
  const [first, second] = candidatesOf();
  let state = goals.adoptInsightCandidate(emptyWeeklyGoals(), first, first.title, 'g1');
  state = goals.dismissInsightCandidate(state, second);
  assert.deepEqual(goals.unresolvedInsightCandidates(candidatesOf(), state), []);

  const regenerated = {
    ...insight,
    generatedAt: '2026-09-21T01:23:45.000Z',
    nextWeek: { body: '別の視点', candidates: [{ title: '寝る前にストレッチ', reason: '理由3' }, { title: '木曜は早く帰る', reason: '理由4' }] },
  };
  const fresh = candidatesOf(regenerated);
  assert.notEqual(fresh[0].id, first.id);
  // 新しい候補はすべて選び直せる
  assert.deepEqual(goals.unresolvedInsightCandidates(fresh, state).map((c) => c.title), ['寝る前にストレッチ', '木曜は早く帰る']);
  // 前回採用した目標はそのまま残る
  assert.deepEqual(state.goals.map((g) => g.sourceId), [first.id]);
  const next = goals.adoptInsightCandidate(state, fresh[0], fresh[0].title, 'g2');
  assert.equal(next.goals.length, 2);
});

test('来週の目標キーは、ふりかえり対象週の月曜＋7日', () => {
  assert.equal(goals.nextWeekGoalKey(insight), '2026-09-21');
});

test('採用すると目標に追加され、候補IDが sourceId と resolutions に残り、二重採用はできない', () => {
  const [first] = candidatesOf();
  const state = goals.adoptInsightCandidate(emptyWeeklyGoals(), first, first.title, 'g1');
  assert.deepEqual(state.goals, [{ id: 'g1', title: '平日3日、朝に本を読む', completed: false, sourceId: first.id }]);
  assert.deepEqual(state.resolutions, { [first.id]: 'continue' });
  assert.equal(goals.adoptInsightCandidate(state, first, first.title, 'g2'), null);
  const remaining = goals.unresolvedInsightCandidates(candidatesOf(), state);
  assert.deepEqual(remaining.map((c) => c.id), [`insight:2026-W38:${GEN}:2`]);
});

test('「小さくする」は書き直したタイトルで追加され、resolutions は smaller になる', () => {
  const [first] = candidatesOf();
  const state = goals.adoptInsightCandidate(emptyWeeklyGoals(), first, '平日1日、朝に本を読む', 'g1', 'smaller');
  assert.equal(state.goals[0].title, '平日1日、朝に本を読む');
  assert.equal(state.goals[0].sourceId, first.id);
  assert.equal(state.resolutions[first.id], 'smaller');
});

test('見送ると目標は増えず、候補一覧からも消える', () => {
  const list = candidatesOf();
  const state = goals.dismissInsightCandidate(emptyWeeklyGoals(), list[1]);
  assert.deepEqual(state.goals, []);
  assert.deepEqual(state.resolutions, { [list[1].id]: 'end' });
  assert.deepEqual(goals.unresolvedInsightCandidates(list, state).map((c) => c.id), [`insight:2026-W38:${GEN}:0`]);
  assert.equal(goals.dismissInsightCandidate(state, list[1]), null);
});

test('週の目標が3つ埋まっていると採用できない', () => {
  const full = { goals: [1, 2, 3].map((n) => ({ id: `g${n}`, title: `目標${n}`, completed: false })), resolutions: {} };
  const [first] = candidatesOf();
  assert.equal(goals.adoptInsightCandidate(full, first, first.title, 'g4'), null);
  // 見送りは上限に関係なくできる
  assert.equal(goals.dismissInsightCandidate(full, first).resolutions[first.id], 'end');
});

test('V3 の保存形式は summary に良かったことの本文を入れ、読み戻すと同じ内容になる', () => {
  const doc = docs.weeklyInsightV3ToDocument(WEEK_KEY, insight);
  assert.equal(doc.schemaVersion, 3);
  assert.equal(doc.summary, '本文A');
  assert.deepEqual(doc.patterns, []);
  const back = docs.documentToWeeklyInsight(doc);
  assert.equal(back.schemaVersion, 3);
  assert.deepEqual(back.good, insight.good);
  assert.deepEqual(back.nextWeek, insight.nextWeek);
});

test('V2 / V1 の保存形式もそのまま読める（過去分の読み返し）', () => {
  const base = { weekKey: WEEK_KEY, weekStartDate: '2026-09-14', weekEndDate: '2026-09-20', entryCount: 4, generatedAt: 'x' };
  const v2 = docs.documentToWeeklyInsight({
    ...base, summary: '', question: '', schemaVersion: 2,
    patterns: [{ type: 'positive_theme', title: 'p', description: 'd', insight: 'i' }],
    intentionToAction: { achieved: [], successAnalysis: '', celebration: '' },
    actionSuggestion: { mainSuggestion: { action: 'a', reason: 'r', suggestedTiming: 't' } },
  });
  assert.equal(v2.schemaVersion, 2);
  assert.deepEqual(v2.patterns[0].examples, []);
  const v1 = docs.documentToWeeklyInsight({ ...base, summary: 'S', question: 'Q', patterns: [] });
  assert.equal(v1.schemaVersion, undefined);
  assert.equal(v1.summary, 'S');
});
