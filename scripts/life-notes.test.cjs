const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

process.env.TZ = 'Asia/Tokyo';

// 本番TSをそのまま読み込む（scripts/review-prompt.test.cjs と同じ方式）。
// 相対 import（./timeCalculations など）は同じ方法で読み込んで渡す
function load(file) {
  file = path.resolve(__dirname, '..', file);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const localRequire = (request) => {
    if (!request.startsWith('.')) return require(request);
    const resolved = path.resolve(path.dirname(file), request);
    const candidate = fs.existsSync(`${resolved}.ts`) ? `${resolved}.ts` : `${resolved}/index.ts`;
    return load(path.relative(path.resolve(__dirname, '..'), candidate));
  };
  new Function('require', 'module', 'exports', code)(localRequire, module, module.exports);
  return module.exports;
}

const {
  getNoteQuota,
  normalizeNoteInput,
  isNoteInputSavable,
  sortNotesForDisplay,
  groupWishesForTimeline,
  getFullAge,
  getWishTargetAgeRange,
  getDefaultWishTargetAge,
  getWishTimeLeft,
  formatWishDoneDate,
  getDoneDateOptions,
  clampDoneDate,
  withWishPlan,
  appendWishStep,
  wishGoalSourceId,
  parseWishGoalSourceId,
} = load('src/utils/lifeNotes.ts');

let seq = 0;
const note = (kind, extra = {}) => {
  seq += 1;
  return {
    id: `n${seq}`,
    kind,
    title: kind === 'insight' ? '' : `t${seq}`,
    body: kind === 'insight' ? `b${seq}` : '',
    // 作った順に時刻を進める（ISO 文字列の大小＝新旧）
    createdAt: new Date(Date.UTC(2026, 0, 1) + seq * 60000).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 0, 1) + seq * 60000).toISOString(),
    ...extra,
  };
};

test('無料は区分ごとに3件まで。ほかの区分の件数は数えない', () => {
  const notes = [...Array.from({ length: 3 }, () => note('insight')), note('wish')];
  assert.deepEqual(getNoteQuota(notes, 'insight', false), { count: 3, limit: 3, canAdd: false });
  assert.deepEqual(getNoteQuota(notes, 'wish', false), { count: 1, limit: 3, canAdd: true });
});

test('プレミアムは無制限', () => {
  const notes = Array.from({ length: 30 }, () => note('wish'));
  assert.deepEqual(getNoteQuota(notes, 'wish', true), { count: 30, limit: null, canAdd: true });
});

test('解約後に上限を超えていても、足せないだけで件数はそのまま', () => {
  const notes = Array.from({ length: 50 }, () => note('insight'));
  assert.deepEqual(getNoteQuota(notes, 'insight', false), { count: 50, limit: 3, canAdd: false });
});

test('できた印のついたやりたいことも件数に数える（印で上限を逃れられないように）', () => {
  const notes = [
    ...Array.from({ length: 2 }, () => note('wish', { doneAt: '2026-12-01' })),
    note('wish'),
  ];
  assert.equal(getNoteQuota(notes, 'wish', false).canAdd, false);
});

test('入力は前後の空白を落とし、上限で切る。気づきはタイトルを持たない', () => {
  assert.deepEqual(normalizeNoteInput('wish', { title: '  オーロラを見る ', body: ' \n ' }), { title: 'オーロラを見る', body: '' });
  assert.equal(normalizeNoteInput('wish', { title: 'あ'.repeat(50), body: '' }).title.length, 40);
  assert.equal(normalizeNoteInput('insight', { title: '無視される', body: 'い'.repeat(2100) }).body.length, 2000);
  assert.equal(normalizeNoteInput('insight', { title: '無視される', body: 'x' }).title, '');
});

test('保存できるか：気づきは本文、やりたいことは短い言葉が必要', () => {
  assert.equal(isNoteInputSavable('insight', { title: '', body: '  ' }), false);
  assert.equal(isNoteInputSavable('insight', { title: '', body: '早く寝る' }), true);
  assert.equal(isNoteInputSavable('wish', { title: ' ', body: 'メモだけ' }), false);
  assert.equal(isNoteInputSavable('wish', { title: 'オーロラを見る', body: '' }), true);
});

test('並び順：気づきは新しい順', () => {
  const a = note('insight');
  const b = note('insight');
  assert.deepEqual(sortNotesForDisplay([a, b, note('wish')], 'insight').map((n) => n.id), [b.id, a.id]);
});

test('並び順：やりたいことは、まだのもの（年齢が近い順→年齢なしは新しい順）→ できたもの', () => {
  const noAgeOld = note('wish');
  const age50 = note('wish', { targetAge: 50 });
  const age40 = note('wish', { targetAge: 40 });
  const noAgeNew = note('wish');
  const doneOld = note('wish', { doneAt: '2026-11-01' });
  const doneNew = note('wish', { doneAt: '2026-12-01', targetAge: 35 });
  const order = sortNotesForDisplay([noAgeOld, doneOld, age50, doneNew, age40, noAgeNew], 'wish').map((n) => n.id);
  assert.deepEqual(order, [age40.id, age50.id, noAgeNew.id, noAgeOld.id, doneNew.id, doneOld.id]);
});

test('タイムライン：年齢ごと（近い順）→ いつか → できたこと。空の区切りは作らない', () => {
  const age50 = note('wish', { targetAge: 50 });
  const age40a = note('wish', { targetAge: 40 });
  const age40b = note('wish', { targetAge: 40 });
  const someday = note('wish');
  const done = note('wish', { doneAt: '2026-12-01', targetAge: 40 });
  const sections = groupWishesForTimeline([age50, done, age40a, someday, age40b, note('insight')]).map((s) => [
    s.type,
    s.age,
    s.notes.map((n) => n.id),
  ]);
  assert.deepEqual(sections, [
    ['age', 40, [age40b.id, age40a.id]],
    ['age', 50, [age50.id]],
    ['someday', undefined, [someday.id]],
    ['done', undefined, [done.id]],
  ]);
  assert.deepEqual(groupWishesForTimeline([note('wish', { targetAge: 45 })]).map((s) => s.type), ['age']);
  assert.deepEqual(groupWishesForTimeline([]), []);
});

test('満年齢は誕生日の前日まで増えない', () => {
  assert.equal(getFullAge('1990-12-12', new Date(2026, 11, 11)), 35);
  assert.equal(getFullAge('1990-12-12', new Date(2026, 11, 12)), 36);
  assert.equal(getFullAge('1990-02-29', new Date(2027, 1, 28)), 36);
});

test('「◯歳までに」の範囲は次の年齢から目標寿命まで。寿命に達していれば付けられない', () => {
  assert.deepEqual(getWishTargetAgeRange('1990-12-12', 80, new Date(2026, 11, 11)), { min: 36, max: 80 });
  assert.equal(getWishTargetAgeRange('1940-01-01', 80, new Date(2026, 11, 11)), null);
  assert.equal(getDefaultWishTargetAge({ min: 36, max: 80 }), 40);
  assert.equal(getDefaultWishTargetAge({ min: 78, max: 80 }), 80);
});

test('残り時間：年・月・日の順に、0の単位は出さない', () => {
  const now = new Date(2026, 11, 11, 12, 0);
  // 1990-03-01 生まれの40歳 = 2030-03-01 → 3年2ヶ月と少し
  assert.deepEqual(getWishTimeLeft('1990-03-01', 40, now), { status: 'remaining', label: 'あと3年2ヶ月' });
  // 1990-12-11 生まれの40歳 = 2030-12-11 → ちょうど4年を少し切る（3年11ヶ月）
  assert.deepEqual(getWishTimeLeft('1990-12-11', 40, now), { status: 'remaining', label: 'あと3年11ヶ月' });
  assert.deepEqual(getWishTimeLeft('1990-12-11', 41, new Date(2026, 11, 11, 0, 0)), { status: 'remaining', label: 'あと5年' });
  assert.deepEqual(getWishTimeLeft('1990-08-01', 37, now), { status: 'remaining', label: 'あと7ヶ月' });
  assert.deepEqual(getWishTimeLeft('1990-12-20', 36, now), { status: 'remaining', label: 'あと8日' });
});

test('期限を過ぎたら passed（期限切れとは言わない）', () => {
  const now = new Date(2026, 11, 11);
  assert.deepEqual(getWishTimeLeft('1990-01-01', 35, now), { status: 'passed' });
  assert.deepEqual(getWishTimeLeft('1990-12-11', 36, now), { status: 'passed' });
});

test('新しいノートは区分に関係のない項目を持たない', () => {
  const { buildNewNote } = load('src/utils/lifeNotes.ts');
  const now = new Date(2026, 11, 11, 9, 0);
  const insight = buildNewNote('insight', { title: 'x', body: ' 気づき ' }, { targetAge: 40 }, now);
  assert.equal(insight.title, '');
  assert.equal(insight.body, '気づき');
  assert.equal('targetAge' in insight, false);
  const wish = buildNewNote('wish', { title: 'オーロラ', body: '' }, { targetAge: 40 }, now);
  assert.equal(wish.targetAge, 40);
  assert.equal(wish.createdAt, now.toISOString());
  assert.equal('cover' in wish, false);
});

test('表紙の写真は叶えたいことにだけ付き、気づきには付かない', () => {
  const { buildNewNote } = load('src/utils/lifeNotes.ts');
  const cover = { id: 'abc12345', width: 1600, height: 900, updatedAt: '2026-12-14T00:00:00.000Z' };
  const wish = buildNewNote('wish', { title: 'オーロラ', body: '' }, { targetAge: 40, cover });
  assert.deepEqual(wish.cover, cover);
  const insight = buildNewNote('insight', { title: '', body: '気づき' }, { cover });
  assert.equal('cover' in insight, false);
});

test('TOPの並び順：保存順を優先し、知らない値・重複は捨て、足りないノートは既定の順で後ろに足す', () => {
  const { resolveNoteKindOrder } = load('src/utils/lifeNotes.ts');
  assert.deepEqual(resolveNoteKindOrder(undefined), ['insight', 'wish']);
  assert.deepEqual(resolveNoteKindOrder([]), ['insight', 'wish']);
  assert.deepEqual(resolveNoteKindOrder(['wish', 'insight']), ['wish', 'insight']);
  assert.deepEqual(resolveNoteKindOrder(['wish']), ['wish', 'insight']);
  assert.deepEqual(resolveNoteKindOrder(['custom_123', 'wish', 'wish', 'value']), ['wish', 'insight']);
});

test('並び順の同期：端末とサーバーの新しいほうを採る（同時刻は端末）', () => {
  const { pickNewerNotesLayout } = load('src/utils/lifeNotes.ts');
  const older = { order: ['insight', 'wish'], updatedAt: '2026-12-12T01:00:00.000Z' };
  const newer = { order: ['wish', 'insight'], updatedAt: '2026-12-12T02:00:00.000Z' };
  assert.equal(pickNewerNotesLayout(null, null), null);
  assert.equal(pickNewerNotesLayout(older, null), older);
  assert.equal(pickNewerNotesLayout(null, newer), newer);
  assert.equal(pickNewerNotesLayout(older, newer), newer);
  assert.equal(pickNewerNotesLayout(newer, older), newer);
  const sameTime = { ...newer, order: ['insight', 'wish'] };
  assert.equal(pickNewerNotesLayout(sameTime, newer), sameTime);
});

test('できた日：今年は月日だけ、ほかの年は年から', () => {
  const now = new Date(2026, 11, 13);
  assert.equal(formatWishDoneDate('2026-12-10', now), '12月10日');
  assert.equal(formatWishDoneDate('2025-03-04', now), '2025年3月4日');
});

test('できた日の範囲：未来は選べず、生まれた年から', () => {
  const now = new Date(2026, 11, 13);
  const thisMonth = getDoneDateOptions('1990-05-01', { year: 2026, month: 12 }, now);
  assert.equal(thisMonth.years[0], 1990);
  assert.equal(thisMonth.years[thisMonth.years.length - 1], 2026);
  assert.equal(thisMonth.months.length, 12);
  assert.equal(thisMonth.days.length, 13);
  const feb = getDoneDateOptions('1990-05-01', { year: 2024, month: 2 }, now);
  assert.equal(feb.days.length, 29);
  const mid = getDoneDateOptions(null, { year: 2026, month: 6 }, new Date(2026, 5, 20));
  assert.equal(mid.months.length, 6);
  assert.equal(mid.days.length, 20);
});

test('できた日の丸め：月末と未来を範囲に収める', () => {
  const now = new Date(2026, 11, 13);
  assert.equal(clampDoneDate(2025, 2, 31, now), '2025-02-28');
  assert.equal(clampDoneDate(2026, 12, 25, now), '2026-12-13');
  assert.equal(clampDoneDate(2025, 7, 9, now), '2025-07-09');
});

test('次の一歩：空なら外し、言葉は整える', () => {
  const steps = [{ id: 'a', text: '調べた', doneAt: '2026-12-01' }];
  assert.deepEqual(withWishPlan({ title: 'x' }, '  見積もりを取る  ', steps), { title: 'x', nextStep: '見積もりを取る', steps });
  const cleared = withWishPlan({ title: 'x', nextStep: '古い', steps }, '   ', []);
  assert.equal('nextStep' in cleared, false);
  assert.equal('steps' in cleared, false);
});

test('やった一歩：日付順に足し、同じIDは置き換える', () => {
  const a = { id: 'a', text: 'A', doneAt: '2026-12-05' };
  const b = { id: 'b', text: 'B', doneAt: '2026-12-01' };
  assert.deepEqual(appendWishStep([a], b).map((s) => s.id), ['b', 'a']);
  assert.deepEqual(appendWishStep([a, b], { id: 'a', text: 'A2', doneAt: '2026-12-06' }).map((s) => s.text), ['B', 'A2']);
});

test('今週の目標の印：やりたいこと由来だけ取り出す', () => {
  assert.equal(parseWishGoalSourceId(wishGoalSourceId('n1')), 'n1');
  assert.equal(parseWishGoalSourceId('insight:2026-W50:1:0'), null);
  assert.equal(parseWishGoalSourceId(undefined), null);
});

test('並び替え: カードはすぐ下の年齢の点の年齢になり、順番は上から振る', () => {
  const { resolveWishTimelineOrder } = load('src/utils/lifeNotes.ts');
  const result = resolveWishTimelineOrder([
    { type: 'card', id: 'a' },
    { type: 'card', id: 'b' },
    { type: 'age', age: 31 },
    { type: 'age', age: 35 },
    { type: 'card', id: 'c' },
    { type: 'age', age: 40 },
    { type: 'card', id: 'd' },
  ]);
  assert.deepEqual(result.get('a'), { targetAge: 31, sortOrder: 0 });
  assert.deepEqual(result.get('b'), { targetAge: 31, sortOrder: 1 });
  assert.deepEqual(result.get('c'), { targetAge: 40, sortOrder: 2 });
  // いちばん下の点より下は、いちばん下の点の年齢
  assert.deepEqual(result.get('d'), { targetAge: 40, sortOrder: 3 });
  assert.equal(resolveWishTimelineOrder([{ type: 'card', id: 'x' }]).size, 0);
});

test('並び替えた順は同じ年齢の中で守られ、並び替えていないものが上に来る', () => {
  const { sortNotesForDisplay } = load('src/utils/lifeNotes.ts');
  const base = { kind: 'wish', body: '', updatedAt: '2026-01-01T00:00:00.000Z' };
  const notes = [
    { ...base, id: 'p', title: 'p', createdAt: '2026-01-01T00:00:00.000Z', targetAge: 31, sortOrder: 1 },
    { ...base, id: 'q', title: 'q', createdAt: '2026-01-02T00:00:00.000Z', targetAge: 31, sortOrder: 0 },
    { ...base, id: 'r', title: 'r', createdAt: '2026-01-03T00:00:00.000Z', targetAge: 31 },
    { ...base, id: 's', title: 's', createdAt: '2026-01-04T00:00:00.000Z', targetAge: 30, sortOrder: 9 },
  ];
  assert.deepEqual(sortNotesForDisplay(notes, 'wish').map((n) => n.id), ['s', 'r', 'q', 'p']);
});

test('気づきのメモ: 前後の空白を落とし、空なら付けない。やりたいことには付けない', () => {
  const { normalizeNoteInput, buildNewNote } = load('src/utils/lifeNotes.ts');
  assert.deepEqual(normalizeNoteInput('insight', { title: '', body: ' 本文 ', memo: ' メモ ' }), { title: '', body: '本文', memo: 'メモ' });
  assert.equal('memo' in normalizeNoteInput('insight', { title: '', body: '本文', memo: '  ' }), false);
  assert.equal('memo' in normalizeNoteInput('wish', { title: 'x', body: '', memo: 'メモ' }), false);
  assert.equal(buildNewNote('insight', { title: '', body: '本文', memo: 'メモ' }).memo, 'メモ');
});

test('気づきの絵文字: 選んだものだけ付け、既定の💭・長すぎるもの・やりたいことには付けない', () => {
  const { normalizeNoteInput, buildNewNote, getInsightIcon } = load('src/utils/lifeNotes.ts');
  const { INSIGHT_ICONS, MAX_NOTE_ICON_LENGTH } = load('src/types/note.ts');
  const input = { title: '', body: '本文' };
  assert.equal(buildNewNote('insight', { ...input, icon: '🌱' }).icon, '🌱');
  assert.equal('icon' in buildNewNote('insight', { ...input, icon: '💭' }), false);
  assert.equal('icon' in normalizeNoteInput('insight', input), false);
  assert.equal('icon' in normalizeNoteInput('insight', { ...input, icon: 'あ'.repeat(17) }), false);
  assert.equal('icon' in normalizeNoteInput('wish', { title: 'x', body: '', icon: '🌱' }), false);
  assert.equal(getInsightIcon({}), '💭');
  assert.equal(getInsightIcon({ icon: '🌱' }), '🌱');
  assert.equal(new Set(INSIGHT_ICONS).size, 24);
  assert.ok(INSIGHT_ICONS.every((icon) => icon.length <= MAX_NOTE_ICON_LENGTH));
});

test('気づきの並び順: 並び替えた順。並び替える前の（新しく足した）ものは上に新しい順で', () => {
  const { sortNotesForDisplay } = load('src/utils/lifeNotes.ts');
  const n = (id, createdAt, sortOrder) => ({ id, kind: 'insight', title: '', body: id, createdAt, updatedAt: createdAt, ...(sortOrder !== undefined ? { sortOrder } : {}) });
  const notes = [n('a', '2026-12-01', 1), n('b', '2026-12-02', 0), n('c', '2026-12-03'), n('d', '2026-12-04')];
  assert.deepEqual(sortNotesForDisplay(notes, 'insight').map((x) => x.id), ['d', 'c', 'b', 'a']);
});

test('今日の視点の気づき: 同じ日は同じもの、日が変わると出した回数の少ないものから選ぶ', () => {
  const { pickInsightForDay } = load('src/utils/insightPerspective.ts');
  const base = { enabled: true, counts: {} };
  assert.equal(pickInsightForDay([], base, '2026-12-14'), null);

  const first = pickInsightForDay(['a', 'b', 'c'], base, '2026-12-14', () => 0);
  assert.equal(first.noteId, 'a');
  assert.deepEqual(first.state.counts, { a: 1, b: 0, c: 0 });
  // 同じ日はそのまま（回数も増やさない）
  const again = pickInsightForDay(['a', 'b', 'c'], first.state, '2026-12-14', () => 0.99);
  assert.equal(again.noteId, 'a');
  assert.equal(again.state, first.state);

  // 3日で全部1回ずつ出る
  const seen = new Set(['a']);
  let state = first.state;
  for (const date of ['2026-12-15', '2026-12-16']) {
    const picked = pickInsightForDay(['a', 'b', 'c'], state, date, () => 0.5);
    assert.equal(seen.has(picked.noteId), false);
    seen.add(picked.noteId);
    state = picked.state;
  }
  assert.deepEqual(state.counts, { a: 1, b: 1, c: 1 });
  // 回数が並んだら、前の日に出したものは外す
  const next = pickInsightForDay(['a', 'b', 'c'], state, '2026-12-17', () => 0.99);
  assert.notEqual(next.noteId, state.noteId);
});

test('今日の視点の気づき: あとから足したものはいちばん少ない回数から数え、消したものの回数は捨てる', () => {
  const { pickInsightForDay } = load('src/utils/insightPerspective.ts');
  const state = { enabled: true, date: '2026-12-13', noteId: 'a', counts: { a: 5, b: 4, gone: 9 } };
  const picked = pickInsightForDay(['a', 'b', 'new'], state, '2026-12-14', () => 0);
  // b と new が4回で並ぶ。新しいものだけが続けて出ることはない
  assert.deepEqual(Object.keys(picked.state.counts).sort(), ['a', 'b', 'new']);
  assert.equal(picked.state.counts.b + picked.state.counts.new, 9);
  // 前の日に選んだ気づきが消えていたら選び直す
  const removed = pickInsightForDay(['b'], { ...state, date: '2026-12-14' }, '2026-12-14');
  assert.equal(removed.noteId, 'b');
});

test('各区分で3件目は追加でき、4件目から制限。旧無料枠の既存ノートは保持', () => {
  for (const kind of ['wish', 'insight']) {
    for (const count of [2, 3, 4, 5]) {
      const notes = Array.from({ length: count }, () => note(kind));
      assert.deepEqual(getNoteQuota(notes, kind, false), { count, limit: 3, canAdd: count < 3 });
      assert.equal(getNoteQuota(notes, kind, true).canAdd, true);
      assert.equal(notes.length, count);
    }
  }
});

test('今日の視点の気づき: ホームとウィジェットが同時に選んでも同じものになり、オフなら出さない', async () => {
  const store = new Map();
  const asyncStorage = {
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => { store.set(key, value); },
  };
  const notes = ['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'insight', body: id }));
  const file = path.resolve(__dirname, '../src/utils/insightPerspectiveStorage.ts');
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', code)((request) => {
    if (request.includes('async-storage')) return { default: asyncStorage, __esModule: true };
    if (request === './noteStorage') return { loadNotes: async () => notes };
    return load('src/utils/insightPerspective.ts');
  }, module, module.exports);
  const { resolveTodayInsight, setInsightPerspectiveEnabled, loadInsightPerspectiveState } = module.exports;

  assert.equal(await resolveTodayInsight('2026-12-18'), null);
  await setInsightPerspectiveEnabled(true);
  for (let day = 10; day < 30; day += 1) {
    const [home, widget] = await Promise.all([resolveTodayInsight(`2026-12-${day}`), resolveTodayInsight(`2026-12-${day}`)]);
    assert.equal(home.id, widget.id);
  }
  const { counts } = await loadInsightPerspectiveState();
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 20);
  await setInsightPerspectiveEnabled(false);
  assert.equal(await resolveTodayInsight('2026-12-30'), null);
});

test('人生ノートの英語表示は達成日の年を必要なときだけ表示し、期限を変えない', () => {
  const now = new Date(2026, 11, 11, 12);
  assert.equal(formatWishDoneDate('2026-01-01', now, true), 'Jan 1');
  assert.equal(formatWishDoneDate('2024-02-29', now, true), 'Feb 29, 2024');
  assert.equal(getWishTimeLeft('1990-03-01', 40, now, true).label, '3 years 2 months left');
  assert.equal(getWishTimeLeft('1990-12-13', 36, now, true).label, '1 day left');
  assert.deepEqual(getWishTimeLeft('1990-12-11', 36, now, true), { status: 'passed' });
});
