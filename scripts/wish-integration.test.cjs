const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const state = {
    uid: 'A', consent: { hasConsented: true, version: 3 },
    goals: { goals: [], resolutions: {} }, calls: [],
    note: { id: 'n', kind: 'wish', nextStep: '散歩' },
  };
  const modules = {
    './firebase/auth': { getCurrentUser: () => state.uid ? { uid: state.uid } : null },
    './firebase/functions': { suggestWishStepViaCloudFunctions: async input => {
      state.calls.push(input);
      if (state.limit) throw { details: { code: 'DAILY_LIMIT_REACHED' } };
      return state.response ?? state.uid + input.currentAge;
    } },
    '../utils/storage': { loadAIConsent: async () => state.consent },
    '../utils/dateUtils': { formatDateToString: () => '2026-12-17' },
    './dateUtils': { getWeekDateStrings: () => ['2026-12-14'] },
    './timeCalculations': {},
    '../utils/weeklyGoalStorage': {
      loadWeeklyGoals: async () => state.goals,
      updateWeeklyGoals: async (_, week, fn) => { state.goals = fn(state.goals) ?? state.goals; },
      syncWeeklyGoals: async () => {},
    },
    '../utils/noteStorage': {
      loadNotes: async () => [state.note],
      saveNote: async note => { state.note = note; },
    },
  };
  function load(name) {
    const result = {};
    const code = fs.readFileSync(path.join(__dirname, '../src', name + '.ts'), 'utf8');
    new Function('exports', 'require', ts.transpile(code, {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    }))(result, key => modules[key]);
    return result;
  }
  for (const name of ['types/note', 'types/weeklyGoal', 'types/aiConsent', 'utils/lifeNotes', 'utils/weeklyGoalOps']) {
    modules['../' + name] = load(name);
  }
  return Object.assign(state, modules['../utils/weeklyGoalOps'], modules['../utils/lifeNotes'], load('services/wishGoals'), load('services/wishStepSuggestion'));
}

const input = { title: '旅行', currentAge: 25, targetAge: 60, recentSteps: [] };
test('一歩の提案は旧同意・未同意・撤回・未ログイン・通信失敗を区別する', async () => {
  const f = fixture();
  assert.equal(await f.getWishStepAccess(), 'allowed');
  f.consent.version = 2;
  assert.equal(await f.getWishStepAccess(), 'outdated');
  f.consent.hasConsented = false;
  assert.equal(await f.getWishStepAccess(), 'disabled');
  f.consent = null;
  assert.equal(await f.getWishStepAccess(), 'needsConsent');
  f.consent = Promise.reject(new Error('offline'));
  assert.equal(await f.getWishStepAccess(), 'unavailable');
  f.uid = null;
  assert.equal(await f.getWishStepAccess(), 'signedOut');
  assert.equal(f.calls.length, 0);
});

test('旧同意・同意撤回時に提案を送信せずキャッシュも返さない', async () => {
  const f = fixture();
  f.consent.version = 2;
  assert.equal(await f.fetchWishStepSuggestion(input), null);
  assert.equal(f.calls.length, 0);
  f.consent.version = 3;
  assert.equal(await f.fetchWishStepSuggestion(input), 'A25');
  f.consent.hasConsented = false;
  assert.equal(await f.fetchWishStepSuggestion(input), null);
  assert.equal(f.calls.length, 1);
});

test('提案・別案履歴・利用上限をアカウント別、提案を年齢別に分離する', async () => {
  const f = fixture();
  assert.equal(await f.fetchWishStepSuggestion(input), 'A25');
  assert.equal(await f.fetchWishStepSuggestion({ ...input, currentAge: 26 }), 'A26');
  f.limit = true;
  await f.fetchWishStepSuggestion(input, true);
  assert.equal(f.isWishStepLimitReached(), true);
  f.uid = 'B';
  f.limit = false;
  assert.equal(f.isWishStepLimitReached(), false);
  assert.equal(await f.fetchWishStepSuggestion(input), 'B25');
  await f.fetchWishStepSuggestion(input, true);
  assert.deepEqual(f.calls.at(-1).avoid, ['B25']);
});

test('ノートで記録した一歩を週目標でもチェックしても重複しない', async () => {
  const f = fixture();
  await f.addWishStepToWeek('n', '散歩', '2026-12-17');
  const goal = await f.getWishGoal('n', '2026-12-17');
  f.note.steps = [{ id: f.stepIdForEditor('散歩', goal), text: '散歩', doneAt: '2026-12-17' }];
  await f.syncWishStepFromGoal(goal, true, '2026-12-18');
  assert.equal(f.note.steps.length, 1);
  assert.equal(f.note.steps[0].doneAt, '2026-12-17');
  assert.notEqual(f.stepIdForEditor('水泳', goal), f.note.steps[0].id);
});

test('週目標の置き換えは確認後のみ反映し、古い確認では再変更しない', async () => {
  const f = fixture();
  const add = (text, replace) => f.addWishStepToWeek('n', text, '2026-12-17', replace);
  assert.equal(await add('散歩'), 'added');
  const original = f.goals.goals[0];
  assert.equal(await add('水泳'), 'conflict');
  assert.equal(f.goals.goals[0].title, '散歩');
  assert.equal(await add('水泳', original), 'added');
  assert.equal(await add('読書', original), 'conflict');
  assert.equal(f.goals.goals.length, 1);
  assert.equal(f.goals.goals[0].title, '水泳');
  assert.notEqual(f.goals.goals[0].id, original.id);
});

test('表紙の課金案内で未保存のメモがあれば編集を続ける', () => {
  const f = fixture();
  const savable = f.isNoteInputSavable('wish', { title: ' ', body: '下書き' });
  assert.equal(f.coverPaywallAction(true, savable), 'keepEditing');
  assert.equal(f.coverPaywallAction(true, true), 'save');
  assert.equal(f.coverPaywallAction(false, false), 'open');
});

test('翌週の「続ける」は元の目標への回答と人生ノートへの参照を両方保持する', async () => {
  const f = fixture();
  await f.addWishStepToWeek('n', '散歩', '2026-12-17');
  const old = f.goals.goals[0];
  const next = f.resolveWeeklyGoal({ goals: [], resolutions: {} }, old.id, 'continue', old.title, 'new', old.sourceId);
  assert.equal(next.resolutions[old.id], 'continue');
  assert.equal(next.goals[0].sourceId, 'wish:n');
  await f.syncWishStepFromGoal(next.goals[0], true, '2026-12-21');
  assert.equal(f.note.steps[0].doneAt, '2026-12-21');
  await f.syncWishStepFromGoal(next.goals[0], false, '2026-12-21');
  assert.equal(f.note.steps, undefined);
});

test('ノートから手動で記録した一歩は週目標のチェック解除で消さない', async () => {
  const f = fixture();
  await f.addWishStepToWeek('n', '散歩', '2026-12-17');
  const goal = f.goals.goals[0];
  const step = { id: f.stepIdForEditor('散歩', goal), text: '散歩', doneAt: '2026-12-17', recordedInNote: true };
  f.note.steps = [step];
  delete f.note.nextStep;
  await f.syncWishStepFromGoal(goal, true, '2026-12-18');
  await f.syncWishStepFromGoal(goal, false, '2026-12-18');
  assert.deepEqual(f.note.steps, [step]);
  assert.equal(f.note.nextStep, undefined);
});

test('全AI呼び出しが同意撤回・確認中のログイン切替で送信を止める', async () => {
  const calls = [];
  let uid = 'A';
  let consent = async () => false;
  const modules = {
    './auth': { getCurrentUser: () => ({ uid }) },
    '../../utils/storage': { hasValidAIConsent: () => consent() },
    '@react-native-firebase/app': { getApp: () => ({}) },
    '@react-native-firebase/functions': {
      getFunctions: () => ({}),
      httpsCallable: (_, name) => async () => { calls.push(name); return { data: { step: 'test' } }; },
    },
    'expo-constants': { default: {} },
  };
  const api = {};
  const code = fs.readFileSync(path.join(__dirname, '../src/services/firebase/functions.ts'), 'utf8');
  new Function('exports', 'require', '__DEV__', 'console', ts.transpile(code, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  }))(api, key => modules[key], false, { error() {} });
  const methods = Object.keys(api).filter(name => /^(generate|suggest)/.test(name));
  assert.equal(methods.length, 6);
  for (const name of methods) await assert.rejects(api[name]({}), /同意/);
  consent = async () => { uid = 'B'; return true; };
  await assert.rejects(api.generateWeeklyInsightV3ViaCloudFunctions({}), /同意/);
  assert.deepEqual(calls, []);
  consent = async () => true;
  for (const name of methods) await api[name]({});
  assert.equal(calls.length, 6);
});

test('AI生成開始後のログアウト・別アカウントで保存前の確認が失敗する', () => {
  let currentUser = { uid: 'A' };
  const modules = {
    'react-native': { Platform: { OS: 'android' } },
    '@react-native-google-signin/google-signin': { GoogleSignin: { configure() {} } },
    '@react-native-firebase/auth': { getAuth: () => ({ currentUser }) },
  };
  const auth = {};
  const code = fs.readFileSync(path.join(__dirname, '../src/services/firebase/auth.ts'), 'utf8');
  new Function('exports', 'require', ts.transpile(code, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  }))(auth, key => modules[key]);
  const check = auth.accountGuard();
  check();
  currentUser = null;
  assert.throws(check, /ログイン状態/);
  currentUser = { uid: 'B' };
  assert.throws(check, /ログイン状態/);
});

test('提案は表示言語ごとに再利用し、利用上限は共有する。原文と過去の一歩は変更しない', async () => {
  const f = fixture();
  const original = { ...input, recentSteps: ['地図を買う'] };
  const english = { ...original, locale: 'en' };
  f.response = '経路を調べる';
  await f.fetchWishStepSuggestion(original);
  f.response = 'Check train times';
  assert.equal(await f.fetchWishStepSuggestion(english), 'Check train times');
  assert.equal(await f.fetchWishStepSuggestion({ ...original, locale: 'ja' }), '経路を調べる');
  assert.deepEqual(f.calls.map(c => c.locale), ['ja', 'en']);
  assert.deepEqual(f.calls[1].recentSteps, ['地図を買う']);
  assert.equal(f.calls[1].title, '旅行');
  f.limit = true;
  await f.fetchWishStepSuggestion(english, true);
  await f.fetchWishStepSuggestion(original, true);
  assert.equal(f.calls.length, 3);
  assert.equal(f.wishStepQuotaDay(Date.parse('2026-12-31T14:59:59Z')), '2026-12-31');
  assert.equal(f.wishStepQuotaDay(Date.parse('2026-12-31T15:00:00Z')), '2027-01-01');
});

test('英語の提案は39・40文字をそのまま保存でき、41文字は採用もキャッシュもしない', async () => {
  const f = fixture();
  for (const n of [39, 40, 41]) {
    const request = { ...input, title: 'Wish ' + n, locale: 'en' };
    f.response = 'a'.repeat(n);
    const result = await f.fetchWishStepSuggestion(request);
    if (n <= 40) {
      assert.equal(result, f.response);
      const stored = JSON.stringify(f.withWishPlan(f.note, result, []));
      assert.equal(JSON.parse(stored).nextStep, result);
    } else {
      assert.equal(result, null);
      f.response = 'Read a guidebook';
      assert.equal(await f.fetchWishStepSuggestion(request), f.response);
    }
  }
});

test('次の一歩のCallableは英語指定だけを英語にし、未指定・不正値は従来の日本語にする', async () => {
  const requests = [];
  const db = {
    collection: () => db, doc: () => db,
    runTransaction: fn => fn({ get: async () => ({ exists: false }), set: () => {} }),
  };
  const mocks = {
    'firebase-functions/v2/https': { onCall: (_, fn) => fn },
    'firebase-functions/params': { defineSecret: () => ({ value: () => '' }) },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 0 } },
    'firebase-admin/app': { getApps: () => [{}] },
    './llm': { hasLlmApiKey: () => true, generateJson: async req => {
      requests.push(req);
      return { content: req.systemPrompt === server.WISH_STEP_SYSTEM_PROMPT
        ? '{"step":"ガイドブックを読む"}'
        : JSON.stringify({ steps: ['x'.repeat(41), 'Read a guidebook', 'Set a budget'] }) };
    } },
  };
  const server = {};
  const code = fs.readFileSync(path.join(__dirname, '../functions/src/wishStep.ts'), 'utf8');
  new Function('exports', 'require', ts.transpile(code, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  }))(server, key => mocks[key]);
  for (const locale of [undefined, 'ja', 'fr', 'en-US', {}, 'en']) {
    const result = await server.suggestWishStep({ auth: { uid: 'A' }, data: { ...input, locale } });
    // 英語は3案のうち40字に収まる最初のものを返す
    assert.equal(result.step, locale === 'en' ? 'Read a guidebook' : 'ガイドブックを読む');
  }
  for (const req of requests.slice(0, -1)) assert.equal(req.systemPrompt, server.WISH_STEP_SYSTEM_PROMPT);
  const en = requests.at(-1);
  assert.match(en.systemPrompt, /Write in English/);
  assert.match(en.schema.properties.steps.items.description, /40 characters/);
  assert.equal(JSON.parse(en.userPrompt).title, input.title);
  assert.equal(server.pickSuggestedStep([undefined, 3, '', 'x'.repeat(41)]), null);
  for (const n of [39, 40, 41]) {
    const text = 'a'.repeat(n);
    assert.equal(server.normalizeSuggestedStep(text), n <= 40 ? text : null);
  }
});
