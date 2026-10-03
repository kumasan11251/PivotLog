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
  collectRecentHabitSuggestions,
  filterHabitSuggestions,
  HABIT_SUGGESTION_LOOKBACK_DAYS,
  habitFamilyKey,
} = loader()('src/utils/habitListOps.ts');

const item = (title, id = title) => ({ id, title, completed: false, createdAt: '2026-09-01T00:00:00.000Z' });
const titles = (list) => list.map((x) => x.title);

test('前日の項目が先頭に来る（今までの使い勝手を保つ）', () => {
  const byDate = {
    '2026-09-20': [item('読書'), item('散歩')],
    '2026-09-21': [item('散歩'), item('筋トレ')],
  };
  assert.deepEqual(titles(collectRecentHabitSuggestions(byDate, '2026-09-22')), ['散歩', '筋トレ', '読書']);
});

test('1日だけ外した習慣も候補に残る（ご指摘の不便さの解消）', () => {
  const byDate = {
    '2026-09-19': [item('読書'), item('散歩'), item('筋トレ')],
    '2026-09-20': [item('読書'), item('散歩'), item('筋トレ')],
    '2026-09-21': [item('散歩'), item('筋トレ')], // この日だけ読書を外した
  };
  const result = titles(collectRecentHabitSuggestions(byDate, '2026-09-22'));
  assert.ok(result.includes('読書'));
  assert.deepEqual(result, ['散歩', '筋トレ', '読書']);
});

test('同じ日に最後に登場したものは、登場回数が多い順→その日の並び順', () => {
  const byDate = {
    '2026-09-18': [item('英語')],
    '2026-09-19': [item('英語')],
    '2026-09-20': [item('読書'), item('英語'), item('散歩')],
  };
  assert.deepEqual(titles(collectRecentHabitSuggestions(byDate, '2026-09-22')), ['英語', '読書', '散歩']);
});

test('選択日当日と未来の日、期間より前の日は見ない', () => {
  const date = '2026-09-22';
  const tooOld = `2026-09-${String(22 - HABIT_SUGGESTION_LOOKBACK_DAYS - 1).padStart(2, '0')}`; // 15日前
  const edge = `2026-09-${String(22 - HABIT_SUGGESTION_LOOKBACK_DAYS).padStart(2, '0')}`; // 14日前
  const byDate = {
    [tooOld]: [item('古い')],
    [edge]: [item('ぎりぎり')],
    [date]: [item('今日')],
    '2026-09-23': [item('明日')],
  };
  assert.deepEqual(titles(collectRecentHabitSuggestions(byDate, date)), ['ぎりぎり']);
});

test('返す項目は最後に登場した日のもの（idが最新日のもの）', () => {
  const byDate = {
    '2026-09-20': [item('読書', 'old')],
    '2026-09-21': [item('読書', 'new')],
  };
  assert.deepEqual(collectRecentHabitSuggestions(byDate, '2026-09-22').map((x) => x.id), ['new']);
});

test('空タイトル・空の日は無視し、前後の空白は詰めて同一視する', () => {
  const byDate = {
    '2026-09-20': [item(' 読書 '), item('')],
    '2026-09-21': [],
  };
  assert.deepEqual(titles(collectRecentHabitSuggestions(byDate, '2026-09-22')), ['読書']);
});

test('過去の日を見ているときは、その日より前だけが候補', () => {
  const byDate = {
    '2026-09-10': [item('読書')],
    '2026-09-11': [item('散歩')],
    '2026-09-12': [item('筋トレ')],
  };
  assert.deepEqual(titles(collectRecentHabitSuggestions(byDate, '2026-09-12')), ['散歩', '読書']);
});

test('filterHabitSuggestions: 今日にあるタイトルは除き、残り枠の数まで（すべて追加で必ず全部入る）', () => {
  const candidates = ['a', 'b', 'c', 'd', 'e', 'f'].map((t) => item(t));
  // 空なら3件
  assert.deepEqual(titles(filterHabitSuggestions(candidates, [])), ['a', 'b', 'c']);
  // 1件あれば2件。今日にあるタイトルは候補から除く
  assert.deepEqual(titles(filterHabitSuggestions(candidates, [item('b')])), ['a', 'c']);
  // 2件あれば1件
  assert.deepEqual(titles(filterHabitSuggestions(candidates, [item('a'), item('b')])), ['c']);
  // 満杯なら候補なし
  assert.deepEqual(filterHabitSuggestions(candidates, [item('x'), item('y'), item('z')]), []);
});

test('数字だけ違う項目は同じ習慣とみなし、最新の数だけを候補にする', () => {
  const byDate = {
    '2026-09-19': [item('腕立て伏せ10回'), item('読書')],
    '2026-09-20': [item('腕立て伏せ11回'), item('読書')],
    '2026-09-21': [item('読書')], // 腕立て伏せはお休み
  };
  const candidates = collectRecentHabitSuggestions(byDate, '2026-09-22');
  assert.deepEqual(titles(candidates), ['読書', '腕立て伏せ11回']);
  // 今日「12回」を入れたら、「11回」は候補から外れる
  assert.deepEqual(titles(filterHabitSuggestions(candidates, [item('腕立て伏せ12回')])), ['読書']);
});

test('habitFamilyKey: 全角数字・小数も同じ扱い、数字以外が違えば別の習慣', () => {
  assert.equal(habitFamilyKey('腕立て伏せ１０回'), habitFamilyKey('腕立て伏せ11回'));
  assert.equal(habitFamilyKey('ランニング3.5km'), habitFamilyKey('ランニング4km'));
  assert.notEqual(habitFamilyKey('腕立て伏せ10回'), habitFamilyKey('腹筋10回'));
  assert.equal(habitFamilyKey(' 読書 '), '読書');
});

test('候補が空なら空配列', () => {
  assert.deepEqual(collectRecentHabitSuggestions({}, '2026-09-22'), []);
  assert.deepEqual(filterHabitSuggestions([], []), []);
});
