const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const db = new Map();
  const sent = [];
  const state = { uid: 'A', db, sent };
  const storage = {
    getItem: async key => db.get(key) ?? null,
    setItem: async (key, value) => db.set(key, value),
    multiRemove: async keys => keys.forEach(key => db.delete(key)),
    removeItem: async key => db.delete(key),
  };
  const modules = {
    '@react-native-async-storage/async-storage': { default: storage },
    '../services/firebase/auth': { getCurrentUser: () => state.uid ? { uid: state.uid } : null },
    '../types/aiConsent': { CURRENT_CONSENT_VERSION: 3 },
    './widgetStorage': { syncWidgetData: async () => {} },
    '../services/firebase/firestore': {
      loadDiaryEntriesFromFirestore: async () => state.diaries?.() ?? [],
      getDiaryByDateFromFirestore: async () => (await state.diaries())[0],
      getDiariesByMonthFromFirestore: async () => state.diaries(),
      getDiariesByDateRangeFromFirestore: async () => state.diaries(),
      loadAIConsentFromFirestore: async () => state.readConsent(),
      saveAIConsentToFirestore: async consent => { state.consent = consent; },
      saveNoteToFirestore: async note => {
        sent.push([state.uid, note]);
        await state.onSave?.();
      },
      deleteNoteFromFirestore: async id => sent.push([state.uid, 'delete', id]),
      loadAllNotesFromFirestore: async () => state.remote?.() ?? {},
      saveDiaryEntryToFirestore: async entry => sent.push(['saveDiary', entry.id]),
      deleteDiaryEntryFromFirestore: async id => sent.push(['deleteDiary', id]),
    },
    './weeklyGoalStorage': { clearWeeklyGoals: async uid => db.delete('@pivot_log_weekly_goals_v1_' + uid) },
    '../services/diaryPhoto': { clearLocalDiaryPhotos: uid => db.delete('photo/' + uid), uploadDiaryPhotoToStorage: async id => sent.push([state.uid, id]) },
  };
  state.modules = modules;
  function load(name) {
    const code = fs.readFileSync(path.join(__dirname, '../src/utils', name + '.ts'), 'utf8');
    const result = {};
    new Function('exports', 'require', ts.transpile(code, {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    }))(result, key => modules[key]);
    return result;
  }
  const queue = modules['./syncQueue'] = load('syncQueue');
  state.loadPhotoService = (files, cloud) => {
    modules['./firebase/auth'] = modules['../services/firebase/auth'];
    modules['../utils/syncQueue'] = queue;
    modules['expo-file-system'] = files;
    modules['@react-native-firebase/storage'] = cloud;
    return modules['../services/diaryPhoto'] = load('../services/diaryPhoto');
  };
  return Object.assign(state, queue, load('noteStorage'), load('storage'), {
    add: (id, value) => queue.addToSyncQueue('A', {
      type: value === null ? 'deleteNote' : 'saveNote', targetId: id,
      data: value === null ? null : { id, value },
    }),
  });
}

// 保存は送信の終わりを待たないので、送信が落ち着くまで待つ
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test('並び替えの並列保存がすべて失敗しても全件再送する', async () => {
  const f = fixture();
  f.onSave = () => { throw Error('offline'); };
  const notes = Array.from({ length: 20 }, (_, i) => ({ id: String(i) }));
  await f.saveNotes(notes);
  await settle();
  assert.equal((await f.getPendingNoteChanges()).length, notes.length);
  f.onSave = undefined;
  f.sent.length = 0;
  await f.processSyncQueue();
  assert.deepEqual(f.sent.map(x => x[1]), notes);
  assert.deepEqual(await f.getPendingNoteChanges(), []);
});

test('保存→削除→再保存と保存→削除は各IDの最終操作だけ送る', async () => {
  const f = fixture();
  for (const v of [1, null, 2]) await f.add('x', v);
  for (const v of [3, null]) await f.add('y', v);
  await f.processSyncQueue();
  assert.deepEqual(f.sent, [['A', { id: 'x', value: 2 }], ['A', 'delete', 'y']]);
  assert.deepEqual(await f.getPendingNoteChanges(), []);
});

test('再送中に追加した同一IDの新しい変更を残す', async () => {
  const f = fixture();
  await f.add('x', 1);
  f.onSave = () => f.add('x', 2);
  await f.processSyncQueue();
  assert.deepEqual(await f.getPendingNoteChanges(), [{ id: 'x', note: { id: 'x', value: 2 } }]);
});

test('送信中に切り替えても失敗したノートは元の所有者だけが再送できる', async () => {
  const f = fixture();
  f.onSave = async () => {
    f.uid = 'B';
    await f.syncNotesFromFirestore();
    throw Error('offline');
  };
  await f.saveNote({ id: 'private' });
  await settle();
  assert.deepEqual(await f.loadNotes(), []);
  assert.deepEqual(await f.getPendingNoteChanges(), []);
  f.onSave = undefined;
  f.sent.length = 0;
  await f.processSyncQueue();
  assert.deepEqual(f.sent, []);
  f.uid = 'A';
  await f.processSyncQueue();
  assert.deepEqual(f.sent, [['A', { id: 'private' }]]);
});

test('再送途中の切り替えで写真の送信を止め、旧共有キューは送信しない', async () => {
  const f = fixture();
  f.db.set('@pivot_log_sync_queue', JSON.stringify([{ type: 'saveNote', data: { id: 'legacy' } }]));
  await f.add('x', 1);
  await f.addToSyncQueue('A', { type: 'uploadDiaryPhoto', targetId: 'photo', data: {} });
  f.onSave = () => { f.uid = 'B'; };
  await f.processSyncQueue();
  await f.processSyncQueue();
  f.uid = null;
  await f.processSyncQueue();
  assert.equal(f.sent.length, 1);
  f.uid = 'A';
  await f.processSyncQueue();
  assert.deepEqual(f.sent, [['A', { id: 'x', value: 1 }], ['A', 'photo']]);
});

test('通常保存・削除が成功した後に古いノートを再送しない', async () => {
  const f = fixture();
  await f.add('x', 1);
  await f.saveNote({ id: 'x', value: 2 });
  await f.add('y', 1);
  await f.deleteNote('y');
  await f.processSyncQueue();
  assert.deepEqual(f.sent, [['A', { id: 'x', value: 2 }], ['A', 'delete', 'y']]);
});

test('読み込み中に追加したノートを古い応答で上書きしない', async () => {
  const f = fixture();
  let finish;
  f.remote = () => new Promise(resolve => { finish = resolve; });
  const sync = f.syncNotesFromFirestore();
  await f.saveNote({ id: 'new' });
  finish({});
  await sync;
  assert.deepEqual(await f.loadNotes(), [{ id: 'new' }]);
});

test('退会時に別ユーザーのキャッシュ・写真・再送待ちを保持する', async () => {
  const f = fixture();
  const keys = uid => ['@pivot_log_cache_' + uid + '_diaries', '@pivot_log_notes_cache_' + uid,
    '@pivot_log_sync_queue_' + uid, '@pivot_log_weekly_goals_v1_' + uid, 'photo/' + uid];
  for (const key of [...keys('A'), ...keys('A_B')]) f.db.set(key, 'data');
  await f.clearAllLocalUserData('A');
  assert.deepEqual([...f.db.keys()], keys('A_B'));
});

test('同時に保存したノートが端末にも両方残る', async () => {
  const f = fixture();
  await Promise.all(['a', 'b'].map(id => f.saveNote({ id })));
  assert.deepEqual(await f.loadNotes(), [{ id: 'a' }, { id: 'b' }]);
});

test('既存の日記の編集後の削除と、削除後の再作成を相殺しない', async () => {
  const f = fixture();
  for (const [id, types] of [['x', ['saveDiary', 'deleteDiary']], ['y', ['deleteDiary', 'saveDiary']]]) {
    for (const type of types) await f.addToSyncQueue('A', { type, targetId: id, data: { id } });
  }
  await f.processSyncQueue();
  assert.deepEqual(f.sent, [['deleteDiary', 'x'], ['saveDiary', 'y']]);
});

test('100件超の別ノートと繰り返し編集を両立する', async () => {
  const f = fixture();
  for (let i = 0; i < 105; i++) await f.add(String(i), i);
  for (let i = 0; i < 105; i++) await f.add('last', i);
  const changes = await f.getPendingNoteChanges();
  assert.equal(changes.length, 106);
  assert.equal(changes[0].id, '0');
  assert.equal(changes.at(-1).note.value, 104);
});

test('退会処理が本人の旧写真だけを移行・削除し、別ユーザーの未送信写真を残す', async () => {
  const files = new Set(['diary-photos/aaaaaaaa.jpg', 'diary-photos/bbbbbbbb.jpg',
    'note-covers/cccccccc_thumb.jpg', 'diary-photos/user-B/dddddddd.jpg']);
  class Directory {
    constructor(...parts) { this.path = parts.map(p => p.path ?? p).filter(Boolean).join('/'); }
    get exists() { return [...files].some(file => file.startsWith(this.path + '/')); }
    create() {}
    delete() { for (const file of files) if (file.startsWith(this.path + '/')) files.delete(file); }
  }
  class File extends Directory {
    get exists() { return files.has(this.path); }
    move(target) { files.delete(this.path); files.add(target.path); }
  }
  const data = {
    '@pivot_log_cache_A_diaries': [{ photo: { id: 'aaaaaaaa' } }],
    '@pivot_log_notes_cache_A': { x: { cover: { id: 'cccccccc' } } },
    '@pivot_log_sync_queue_B': [{ type: 'uploadDiaryPhoto', targetId: 'bbbbbbbb' }],
  };
  const modules = {
    'expo-file-system': { Directory, File, Paths: { document: '' } },
    '@react-native-async-storage/async-storage': { default: { getItem: async key => JSON.stringify(data[key]) ?? null } },
  };
  const exports = {};
  const code = fs.readFileSync(path.join(__dirname, '../src/services/diaryPhoto.ts'), 'utf8');
  new Function('exports', 'require', ts.transpile(code, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
  }))(exports, key => modules[key] ?? {});
  await exports.clearLocalDiaryPhotos('A');
  assert.deepEqual([...files], ['diary-photos/bbbbbbbb.jpg', 'diary-photos/user-B/dddddddd.jpg']);
});

test('未送信の日記と削除を全件・日別・月別・直近の読み込みに反映する', async () => {
  const f = fixture();
  const id = '2026-12-17';
  const entry = { id, date: id, goodTime: 'new' };
  f.diaries = () => [{ ...entry, goodTime: 'old' }];
  await f.addToSyncQueue('A', { type: 'saveDiary', targetId: id, data: entry });
  assert.deepEqual(await f.loadDiaryEntries(), [entry]);
  assert.deepEqual(await f.getDiaryByDate(id), entry);
  assert.deepEqual(await f.loadDiaryEntriesByMonth(2026, 12), [entry]);
  assert.deepEqual(await f.loadDiaryEntriesByMonth(2026, 11), []);
  assert.deepEqual(await f.getRecentDiaryEntries('2026-12-18'), [entry]);
  await f.addToSyncQueue('A', { type: 'deleteDiary', targetId: id, data: null });
  assert.deepEqual(await f.loadDiaryEntries(), []);
  assert.equal(await f.getDiaryByDate(id), null);
});

test('日記取得中に保存済みになった編集を古い応答で戻さない', async () => {
  const f = fixture();
  let finish, start;
  const started = new Promise(resolve => { start = resolve; });
  f.diaries = () => new Promise(resolve => { finish = resolve; start(); });
  const read = f.loadDiaryEntries();
  await started;
  const entry = { id: '2026-12-17', date: '2026-12-17', goodTime: 'new' };
  await f.saveDiaryEntry(entry);
  finish([]);
  assert.deepEqual(await read, [entry]);
});

test('読み込み中のユーザー変更では前のアカウントの日記を返さない', async () => {
  for (const read of [f => f.loadDiaryEntries(), f => f.getDiaryByDate('2026-12-17'),
    f => f.loadDiaryEntriesByMonth(2026, 12), f => f.getRecentDiaryEntries('2026-12-18')]) {
    for (const offline of [true, false]) {
      const f = fixture();
      const old = { id: '2026-12-17', date: '2026-12-17', goodTime: 'private' };
      f.db.set('@pivot_log_cache_A_diaries', JSON.stringify([old]));
      f.diaries = () => {
        f.uid = 'B';
        if (offline) throw Error('offline');
        return [old];
      };
      assert.deepEqual(await read(f) ?? [], []);
    }
  }
});

test('写真送信中の削除は送信完了後にクラウドにも反映する', async () => {
  const f = fixture();
  let finish, start, remote = false, local = true;
  const started = new Promise(resolve => { start = resolve; });
  const photos = f.loadPhotoService({
    Paths: { document: '' }, Directory: class { exists = true; },
    File: class { uri = 'file:///test.jpg'; get exists() { return local; } delete() { local = false; } },
  }, {
    getStorage: () => ({}), ref: (_, name) => name,
    putFile: () => new Promise(resolve => {
      finish = () => { remote = true; resolve(); };
      start();
    }),
    deleteObject: async () => {
      if (!remote) throw { code: 'storage/object-not-found' };
      remote = false;
    },
  });
  const upload = photos.uploadDiaryPhoto('aaaaaaaa');
  await started;
  const deletion = photos.deleteDiaryPhoto('aaaaaaaa');
  await new Promise(resolve => setImmediate(resolve));
  finish();
  await Promise.all([upload, deletion]);
  assert.equal(remote, false);
  assert.equal(local, false);
  assert.deepEqual(JSON.parse(f.db.get('@pivot_log_sync_queue_A')), []);
});

test('同意がクラウドから消えた後、通信失敗でも古い許可を復元しない', async () => {
  const f = fixture();
  const key = '@pivot_log_cache_A_ai_consent';
  f.db.set(key, JSON.stringify({ version: 3, hasConsented: true }));
  f.readConsent = () => null;
  assert.equal(await f.hasValidAIConsent(), false);
  assert.equal(f.db.has(key), false);
  f.readConsent = () => { throw Error('offline'); };
  assert.equal(await f.hasValidAIConsent(), false);
});

test('同意・撤回・再同意がアカウントの保存状態と一致する', async () => {
  const f = fixture();
  f.readConsent = () => f.consent;
  await f.recordAIConsent();
  assert.equal(await f.hasValidAIConsent(), true);
  await f.saveAIConsent({ version: 3, hasConsented: false });
  assert.equal(await f.hasValidAIConsent(), false);
  await f.recordAIConsent();
  assert.equal(await f.hasValidAIConsent(), true);
});

test('圏外で送信が返ってこなくても、日記とノートの保存・削除は終わり、あとで最新だけ届く', async () => {
  const f = fixture();
  const modules = f.modules;
  const hang = [];
  const offline = send => (...args) => new Promise(resolve => hang.push(() => resolve(send(...args))));
  const firestore = modules['../services/firebase/firestore'];
  for (const name of ['saveDiaryEntryToFirestore', 'deleteDiaryEntryFromFirestore', 'saveNoteToFirestore']) {
    firestore[name] = offline(firestore[name]);
  }
  const entry = { id: '2026-12-17', date: '2026-12-17', goodTime: 'a' };
  const finished = await Promise.race([
    (async () => {
      await f.saveDiaryEntry(entry);
      await f.saveDiaryEntry({ ...entry, goodTime: 'b' });
      await f.saveNote({ id: 'n' });
      await f.deleteDiaryEntry('2026-12-16');
      return true;
    })(),
    new Promise(resolve => setTimeout(() => resolve(false), 500)),
  ]);
  assert.equal(finished, true);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.loadDiaryEntries())[0].goodTime, 'b');
  assert.equal(JSON.parse(f.db.get('@pivot_log_sync_queue_A')).length, 3);
  for (let i = 0; i < 5; i++) {
    hang.splice(0).forEach(resume => resume());
    await settle();
  }
  assert.deepEqual(JSON.parse(f.db.get('@pivot_log_sync_queue_A')), []);
});

test('退会時、移行済みなら共通キーの古いデータも消し、移行前なら残す', async () => {
  for (const migrated of [true, false]) {
    const f = fixture();
    f.db.set('@pivot_log_diaries', 'old');
    f.db.set('@pivot_log_settings', 'old');
    if (migrated) f.db.set('@pivot_log_migrated', 'true');
    await f.clearAllLocalUserData('A');
    assert.equal(f.db.has('@pivot_log_diaries'), !migrated);
    assert.equal(f.db.has('@pivot_log_settings'), !migrated);
  }
});

test('削除した日記を遅れて届いたAI結果で復活させない。同じ日を作り直しても無効', async () => {
  const f = fixture();
  const id = '2026-12-01';
  const entry = { id, date: id, goodTime: 'before' };
  await f.saveDiaryEntry(entry);
  const generation = f.diaryGeneration(id);
  await f.deleteDiaryEntry(id);
  await settle();
  f.sent.length = 0;
  assert.equal(await f.updateDiaryAIReflection(id, { text: 'late' }, generation), false);
  await settle();
  assert.deepEqual(f.sent, []);
  await f.saveDiaryEntry({ ...entry, goodTime: 'new' });
  assert.equal(await f.updateDiaryAIReflection(id, { text: 'late' }, generation), false);
});

test('AI保存失敗後の再送は本文を巻き戻さず、削除後は再送しない', async () => {
  for (const remove of [false, true]) {
    const f = fixture();
    const id = '2026-12-01';
    const entry = { id, date: id, goodTime: 'before' };
    const db = f.modules['../services/firebase/firestore'];
    let remote;
    db.saveDiaryEntryToFirestore = async next => { remote = { ...remote, ...next }; };
    db.deleteDiaryEntryFromFirestore = async () => { remote = null; };
    let fail;
    db.updateDiaryAIReflectionInFirestore = () => new Promise((_, reject) => { fail = reject; });
    await f.saveDiaryEntry(entry);
    await settle();
    await f.updateDiaryAIReflection(id, { text: 'result' }, f.diaryGeneration(id));
    await settle();
    if (remove) await f.deleteDiaryEntry(id);
    else await f.saveDiaryEntry({ ...entry, goodTime: 'after' });
    fail(Error('offline'));
    await settle();
    const retries = [];
    db.updateDiaryAIReflectionInFirestore = async (date, ai) => { retries.push([date, ai]); };
    await f.processSyncQueue();
    assert.equal(remote?.goodTime, remove ? undefined : 'after');
    assert.deepEqual(retries, remove ? [] : [[id, { text: 'result' }]]);
  }
});

test('ノート保存時に端末またはキューへの書き込みが失敗しても、再試行で重複しない', async () => {
  for (const prefix of ['@pivot_log_notes', '@pivot_log_sync_queue']) {
    const f = fixture();
    const storage = f.modules['@react-native-async-storage/async-storage'].default;
    const write = storage.setItem;
    storage.setItem = async (key, value) => {
      if (key.startsWith(prefix)) throw Error('full');
      return write(key, value);
    };
    await assert.rejects(f.saveNote({ id: 'failed' }), /full/);
    assert.deepEqual(await f.loadNotes(), []);
    assert.deepEqual(await f.getPendingNoteChanges(), []);
    storage.setItem = write;
    await f.saveNote({ id: 'retry' });
    await settle();
    assert.deepEqual(await f.loadNotes(), [{ id: 'retry' }]);
    assert.deepEqual(f.sent, [['A', { id: 'retry' }]]);
  }
});

test('AI結果の保留中は最新本文を表示し、削除が入ればAIも破棄する', async () => {
  const f = fixture();
  const id = '2026-12-04';
  const ai = { text: 'new' };
  f.diaries = () => [{ id, date: id, goodTime: 'latest' }];
  await f.addToSyncQueue('A', { type: 'updateReflection', targetId: id, data: ai });
  assert.deepEqual(await f.getDiaryByDate(id), { id, date: id, goodTime: 'latest', aiReflection: ai });
  await f.addToSyncQueue('A', { type: 'deleteDiary', targetId: id, data: null });
  assert.deepEqual((await f.getPendingDiaries()).map(x => x.type), ['deleteDiary']);
  assert.equal(await f.getDiaryByDate(id), null);
});

test('別端末で消えた日記のAIは再送せず、本文が未送信のときだけ保留する', async () => {
  for (const pending of [true, false]) {
    const f = fixture();
    const id = '2026-12-05';
    const db = f.modules['../services/firebase/firestore'];
    db.saveDiaryEntryToFirestore = async () => { throw Error('offline'); };
    db.updateDiaryAIReflectionInFirestore = async () => { throw Object.assign(Error('missing'), { code: 'not-found' }); };
    if (pending) await f.addToSyncQueue('A', { type: 'saveDiary', targetId: id, data: { id } });
    await f.addToSyncQueue('A', { type: 'updateReflection', targetId: id, data: { text: 'old' } });
    await f.processSyncQueue();
    assert.deepEqual((await f.getPendingDiaries()).map(x => x.type), pending ? ['saveDiary', 'updateReflection'] : []);
  }
});

test('クラウドからの同期でノートが変わったときだけ、ほかの画面に知らせる', async () => {
  const f = fixture();
  let notified = 0;
  f.subscribeNotesChanged(() => { notified += 1; });
  f.remote = () => ({ a: { id: 'a' }, b: { id: 'b' } });
  await f.syncNotesFromFirestore();
  assert.equal(notified, 1);
  await f.syncNotesFromFirestore();
  assert.equal(notified, 1);
  // 別の端末で消された
  f.remote = () => ({ b: { id: 'b' } });
  await f.syncNotesFromFirestore();
  assert.equal(notified, 2);
  assert.deepEqual((await f.loadNotes()).map(note => note.id), ['b']);
});
