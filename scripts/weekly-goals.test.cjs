const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込み、端末ストレージとFirebase境界のみ置き換える。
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
const ops = load('src/utils/weeklyGoalOps.ts');
const dateUtils = load('src/utils/dateUtils.ts');
const { emptyWeeklyGoals } = load('src/types/weeklyGoal.ts');
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

function environment() {
  let uid = 'alice';
  const disk = new Map();
  const remote = new Map();
  const writes = [];
  let failLocal = false;
  let failNetwork = false;
  let onWrite = async () => {};
  let onRead = async () => {};
  const storage = {
    getItem: async (key) => disk.get(key) ?? null,
    setItem: async (key, value) => { if (failLocal) throw Error('disk full'); disk.set(key, value); },
    removeItem: async (key) => { disk.delete(key); },
  };
  // modular API（collection(db, 'users', uid, 'weeklyGoals') / doc / setDoc / getDocsFromServer）の代役
  const firebase = {
    getFirestore: () => ({}),
    collection: (_db, _users, owner) => ({ owner }),
    doc: ({ owner }, week) => ({ owner, week }),
    setDoc: async ({ owner, week }, data) => {
      writes.push({ owner, week, data: structuredClone(data) });
      await onWrite();
      if (failNetwork) throw Error('offline');
      remote.set(`${owner}/${week}`, structuredClone(data));
    },
    getDocsFromServer: async ({ owner }) => {
      const docs = [...remote].filter(([key]) => key.startsWith(`${owner}/`)).map(([key, data]) => ({ id: key.split('/')[1], data: () => structuredClone(data) }));
      await onRead();
      if (failNetwork) throw Error('offline');
      return { docs };
    },
  };
  const createRepository = () => loader({
    '@react-native-async-storage/async-storage': storage,
    '@react-native-firebase/firestore': firebase,
    '../services/firebase/auth': { getCurrentUser: () => uid ? { uid } : null },
    '../services/firebase/config': { COLLECTIONS: { USERS: 'users', WEEKLY_GOALS: 'weeklyGoals' } },
  })('src/utils/weeklyGoalStorage.ts');
  return {
    repo: createRepository(), createRepository, disk, remote, writes,
    setUid: (value) => { uid = value; },
    failLocal: (value) => { failLocal = value; },
    failNetwork: (value) => { failNetwork = value; },
    onWrite: (fn) => { onWrite = fn; }, onRead: (fn) => { onRead = fn; },
  };
}
const WEEK = '2026-09-14';
const add = (repo, id, owner = 'alice', week = WEEK) => repo.updateWeeklyGoals(owner, week, (value) => ops.addWeeklyGoal(value, id, id));

test('月曜始まりの週キーは土日・年越しでカレンダーと一致する', () => {
  assert.equal(ops.weeklyGoalKey('2026-09-14'), '2026-09-14');
  assert.equal(ops.weeklyGoalKey('2026-09-19'), '2026-09-14');
  assert.equal(ops.weeklyGoalKey('2026-09-20'), '2026-09-14');
  assert.equal(ops.weeklyGoalKey('2026-09-21'), '2026-09-21');
  assert.equal(ops.weeklyGoalKey('2027-01-01'), '2026-12-28');
});
test('月カレンダーも月曜始まりで、週の目標のキーと同じ行割りになる', () => {
  const weeks = dateUtils.getMonthGridWeeks('2026-09-19');
  // 2026年9月1日は火曜 → 先頭行は月曜が空白
  assert.deepEqual(weeks[0], [null, '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06']);
  assert.equal(weeks.at(-1).at(-1), null);
  const gridDates = dateUtils.getMonthGridDateStrings('2026-09-19');
  assert.equal(gridDates[0], '2026-08-31');
  assert.equal(gridDates.at(-1), '2026-10-04');
  assert.equal(gridDates.length % 7, 0);
  for (const week of weeks) {
    const first = week.find(Boolean);
    assert.equal(ops.weeklyGoalKey(first), first === '2026-09-01' ? '2026-08-31' : first);
  }
});
test('空白の拒否、40文字、週3件上限', () => {
  assert.equal(ops.addWeeklyGoal(emptyWeeklyGoals(), '  ', '0'), null);
  let value = ops.addWeeklyGoal(emptyWeeklyGoals(), '読'.repeat(41), '1');
  assert.equal(value.goals[0].title.length, 40);
  value = ops.addWeeklyGoal(value, '散歩', '2');
  value = ops.addWeeklyGoal(value, '料理', '3');
  assert.equal(ops.addWeeklyGoal(value, '4件目', '4'), null);
});
test('小さくして引き継ぎ、参照元保持、二重引き継ぎの防止', () => {
  const original = emptyWeeklyGoals();
  const next = ops.resolveWeeklyGoal(original, 'source', 'smaller', '1ページ読む', 'new');
  assert.deepEqual(next.goals[0], { id: 'new', title: '1ページ読む', completed: false, sourceId: 'source' });
  assert.equal(ops.resolveWeeklyGoal(next, 'source', 'continue', '読書', 'again'), null);
  assert.equal(original.goals.length, 0);
});
test('満杯でも終えられる。空の小さい目標では引き継ぎ済みにならない', () => {
  let value = emptyWeeklyGoals();
  for (const id of ['1', '2', '3']) value = ops.addWeeklyGoal(value, id, id);
  assert.equal(ops.resolveWeeklyGoal(value, 'old', 'continue', '本', '4'), null);
  const ended = ops.resolveWeeklyGoal(value, 'old', 'end', '', '4');
  assert.equal(ended.goals.length, 3);
  assert.equal(ended.resolutions.old, 'end');
  assert.equal(ops.resolveWeeklyGoal(emptyWeeklyGoals(), 'old', 'smaller', ' ', '4'), null);
});
test('異なる週の同時保存で片方が消えず、再起動しても未送信内容が残る', async () => {
  const env = environment();
  await Promise.all([add(env.repo, '本'), add(env.repo, '散歩', 'alice', '2026-09-21')]);
  const restarted = env.createRepository();
  assert.equal((await restarted.loadWeeklyGoals('alice', WEEK)).goals[0].title, '本');
  assert.equal((await restarted.loadWeeklyGoals('alice', '2026-09-21')).goals[0].title, '散歩');
  assert.equal(await restarted.hasPendingWeeklyGoals('alice'), true);
});
test('オフライン保存は再送され、古いサーバーデータで上書きされない', async () => {
  const env = environment();
  env.remote.set(`alice/${WEEK}`, { goals: [], resolutions: {}, mutationId: 'old' });
  env.failNetwork(true);
  await add(env.repo, '本');
  await assert.rejects(env.repo.syncWeeklyGoals(), /offline/);
  assert.equal((await env.repo.loadWeeklyGoals('alice', WEEK)).goals[0].title, '本');
  assert.equal(await env.repo.hasPendingWeeklyGoals('alice'), true);
  env.failNetwork(false);
  await env.repo.syncWeeklyGoals();
  assert.equal(env.remote.get(`alice/${WEEK}`).goals[0].title, '本');
  assert.equal(await env.repo.hasPendingWeeklyGoals('alice'), false);
});
test('送信中の編集を消さず、新しい版も続けて送信する', async () => {
  const env = environment();
  const started = deferred(), gate = deferred();
  env.onWrite(async () => { started.resolve(); await gate.promise; });
  await add(env.repo, '本');
  const syncing = env.repo.syncWeeklyGoals();
  await started.promise;
  await add(env.repo, '散歩');
  gate.resolve();
  await syncing;
  assert.equal(env.remote.get(`alice/${WEEK}`).goals.length, 2);
  assert.equal(await env.repo.hasPendingWeeklyGoals('alice'), false);
});
test('サーバー取得中の編集も保持し、続けて送信する', async () => {
  const env = environment();
  const started = deferred(), gate = deferred();
  env.onRead(async () => { started.resolve(); await gate.promise; });
  const syncing = env.repo.syncWeeklyGoals();
  await started.promise;
  await add(env.repo, '本');
  gate.resolve();
  await syncing;
  assert.equal(env.remote.get(`alice/${WEEK}`).goals[0].title, '本');
});
test('アカウント切替後に旧画面から保存できず、他ユーザーの未送信データも送らない', async () => {
  const env = environment();
  await add(env.repo, '秘密');
  env.setUid('bob');
  await assert.rejects(add(env.repo, '旧画面'), /アカウント/);
  await env.repo.syncWeeklyGoals();
  assert.deepEqual((await env.repo.loadWeeklyGoals('bob', WEEK)).goals, []);
  assert.equal(env.writes.length, 0);
  assert.equal(await env.repo.hasPendingWeeklyGoals('alice'), true);
});
test('読み込み中にアカウントを変えても別UIDのキャッシュを変更しない', async () => {
  const env = environment();
  env.remote.set(`alice/${WEEK}`, { goals: [{ id: 'a', title: '私用', completed: false }], resolutions: {}, mutationId: 'remote' });
  const started = deferred(), gate = deferred();
  env.onRead(async () => { started.resolve(); await gate.promise; });
  const syncing = env.repo.syncWeeklyGoals();
  await started.promise;
  env.setUid('bob');
  gate.resolve();
  await syncing;
  assert.equal(env.disk.size, 0);
});
test('最後の目標の削除と引き継ぎ終了を空の週として同期する', async () => {
  const env = environment();
  await add(env.repo, '本');
  await env.repo.syncWeeklyGoals();
  await env.repo.updateWeeklyGoals('alice', WEEK, () => ({ goals: [], resolutions: { old: 'end' } }));
  await env.repo.syncWeeklyGoals();
  assert.deepEqual(env.remote.get(`alice/${WEEK}`).goals, []);
  assert.equal(env.remote.get(`alice/${WEEK}`).resolutions.old, 'end');
});
test('端末保存の失敗を成功扱いせず、元の内容を保つ', async () => {
  const env = environment();
  await add(env.repo, '本');
  env.failLocal(true);
  await assert.rejects(add(env.repo, '散歩'), /disk full/);
  assert.equal((await env.repo.loadWeeklyGoals('alice', WEEK)).goals.length, 1);
});
test('削除後に進行中の同期がキャッシュを復活させない', async () => {
  const env = environment();
  const started = deferred(), gate = deferred();
  env.onWrite(async () => { started.resolve(); await gate.promise; });
  await add(env.repo, '本');
  const syncing = env.repo.syncWeeklyGoals();
  await started.promise;
  await env.repo.clearWeeklyGoals();
  gate.resolve();
  await syncing;
  assert.equal(env.disk.size, 0);
});
test('ログイン前のデータは端末だけに保存し、UID付きデータへ混ぜない', async () => {
  const env = environment();
  env.setUid(null);
  await add(env.repo, 'ゲスト', null);
  await env.repo.syncWeeklyGoals();
  assert.equal(await env.repo.hasPendingWeeklyGoals(null), false);
  env.setUid('alice');
  assert.equal((await env.repo.loadWeeklyGoals('alice', WEEK)).goals.length, 0);
  assert.equal(env.writes.length, 0);
});

function dailyHookHarness() {
  const slots = [];
  let cursor = 0;
  const saved = [];
  let loadAll = async () => ({});
  let resume = () => {};
  const hook = loader({
    react: {
      useState: (initial) => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], (next) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
      },
      useRef: (initial) => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
      useEffect: () => {},
    },
    './useAppResume': { useAppResume: (fn) => { resume = fn; } },
    '../utils/storage': { loadUserSettings: async () => ({ dayStartHour: 0 }) },
    '../utils/habitStorage': {
      loadAllHabits: () => loadAll(), findPreviousHabitDay: async () => null,
      syncHabitsFromFirestore: async () => false,
      saveHabitsByDate: async (date, items) => { saved.push({ date, items }); },
    },
  })('src/hooks/useDailyHabits.ts').useDailyHabits;
  return {
    render: () => { cursor = 0; return hook(); }, saved,
    setLoad: (fn) => { loadAll = fn; },
    resume: async () => { resume(); await new Promise(setImmediate); },
  };
}

test('週の目標からの一歩は選択日に参照元付きで追加され、日次3件上限を守る', async () => {
  const harness = dailyHookHarness();
  await harness.render().reload();
  let daily = harness.render();
  assert.equal(daily.addHabit('5ページ読む', `${WEEK}/goal`), true);
  assert.equal(daily.addHabit('散歩'), true);
  assert.equal(daily.addHabit('料理'), true);
  assert.equal(daily.addHabit('4件目', `${WEEK}/goal`), false);
  daily = harness.render();
  assert.equal(harness.saved.at(-1).date, daily.selectedDate);
  assert.equal(daily.items[0].sourceWeeklyGoalId, `${WEEK}/goal`);
  daily.toggleHabit(daily.items[0].id);
  assert.equal(harness.render().items[0].completed, true);
  assert.equal(harness.render().items[0].sourceWeeklyGoalId, `${WEEK}/goal`);
});

test('素早い日付切替で古い読み込みが遅れても、選択日と一歩の追加先がずれない', async () => {
  const harness = dailyHookHarness();
  await harness.render().reload();
  const first = deferred(), second = deferred();
  let call = 0;
  harness.setLoad(() => (++call === 1 ? first : second).promise);
  harness.render().selectDate('2026-09-14');
  harness.render().selectDate('2026-09-15');
  assert.equal(harness.render().addHabit('読み込み中'), false);
  assert.equal(harness.render().addHabits(['読み込み中']), 0);
  second.resolve({ '2026-09-15': [] });
  await new Promise(setImmediate);
  first.resolve({ '2026-09-14': [{ id: 'old', title: '前の日', completed: false, createdAt: '' }] });
  await new Promise(setImmediate);
  const daily = harness.render();
  assert.equal(daily.selectedDate, '2026-09-15');
  assert.equal(daily.items.length, 0);
  assert.equal(daily.addHabit('新しい一歩', `${WEEK}/goal`), true);
  assert.equal(harness.saved.at(-1).date, '2026-09-15');
  assert.equal(harness.saved.at(-1).items.length, 1);
});

test('アプリ復帰時、日付が変わっていれば今日へ移り、同じ日なら見ていた日に留まる', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 30, 21) });
  const harness = dailyHookHarness();
  await harness.render().reload();
  harness.render().selectDate('2026-11-20');
  await new Promise(setImmediate);

  harness.render();
  await harness.resume();
  assert.equal(harness.render().selectedDate, '2026-11-20');

  // 別の端末で付けた分も、復帰時にマークへ反映される
  harness.setLoad(async () => ({ '2026-11-30': [{ id: 'a', title: '散歩', completed: true, createdAt: '' }] }));
  t.mock.timers.setTime(new Date(2026, 11, 1, 8).getTime());
  await harness.resume();
  const daily = harness.render();
  assert.equal(daily.today, '2026-12-01');
  assert.equal(daily.selectedDate, '2026-12-01');
  assert.deepEqual(daily.summary['2026-11-30'], { total: 1, completed: 1 });
});
