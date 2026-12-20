const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const { createInstance } = require('i18next');

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, '../src/i18n', name + '.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('exports', outputText)(exports);
  return exports;
}
const { languageKey, readPreference, resolveLanguage, formatLocale } = load('language');
const { ja, en } = load('messages');
function storage(keys = []) {
  const data = new Map(keys.map(key => [key, 'true']));
  return {
    data,
    getItem: async key => data.get(key) ?? null,
    getAllKeys: async () => [...data.keys()],
    setItem: async (key, value) => data.set(key, value),
  };
}

test('production gate bypasses all language storage', async () => {
  let touches = 0;
  const db = new Proxy({}, { get() { touches++; } });
  assert.equal(await readPreference(false, db), 'ja');
  assert.equal(touches, 0);
});
test('first launch persists system before anonymous login', async () => {
  const db = storage(['unrelated']);
  assert.equal(await readPreference(true, db), 'system');
  db.data.set('@pivot_log_has_signed_in', 'true');
  assert.equal(await readPreference(true, db), 'system');
  db.data.set(languageKey, 'en');
  assert.equal(await readPreference(true, db), 'en');
});
test('legacy, signed out and cached users stay in Japanese', async () => {
  for (const suffix of ['has_signed_in', 'cache_user_settings', 'settings', 'diaries', 'onboarding_complete']) {
    const db = storage(['@pivot_log_' + suffix]);
    assert.equal(await readPreference(true, db), 'ja');
    assert.equal(db.data.get(languageKey), 'ja');
  }
});
test('failed reads never persist a guess, failed writes retry', async () => {
  for (const method of ['getItem', 'getAllKeys']) {
    const db = storage();
    db[method] = async () => { throw Error('offline'); };
    assert.equal(await readPreference(true, db), 'ja');
    assert.equal(db.data.size, 0);
  }
  const db = storage();
  let attempts = 0;
  db.setItem = async () => { if (++attempts === 1) throw Error('busy'); };
  assert.equal(await readPreference(true, db), 'system');
  assert.equal(attempts, 2);
});
test('first supported language wins independently of region', () => {
  assert.equal(resolveLanguage('system', ['fr', 'JA_jp', 'en']), 'ja');
  assert.equal(resolveLanguage('system', ['en-GB', 'ja']), 'en');
  assert.equal(resolveLanguage('system', ['ko']), 'en');
  assert.equal(resolveLanguage('ja', ['en']), 'ja');
  assert.equal(formatLocale('en', 'jp'), 'en-JP');
  assert.equal(formatLocale('ja', null), 'ja-JP');
});
test('all dictionary entries are nonempty with matching variables and complete plurals', () => {
  const variables = text => text.match(/{{\w+}}/g)?.sort() ?? [];
  // 英語は「Add as a goal」のように週の名前を省くほうが自然な文。省いてよいのは {{week}} だけ
  const withoutWeek = ['goalSaved', 'goalAdd', 'goalAddLabel', 'goalFull', 'goalPlace'];
  for (const key of Object.keys(ja)) {
    assert.ok(ja[key].trim() && en[key]?.trim(), key);
    const expected = variables(ja[key]).filter(v => !(withoutWeek.includes(key) && v === '{{week}}'));
    assert.deepEqual(expected, variables(en[key]), key);
    if (ja[key].includes('{{count}}')) {
      for (const suffix of ['one', 'other']) {
        assert.deepEqual(variables(ja[key]), variables(en[key + '_' + suffix]));
      }
    }
  }
});
test('regional language switching and English plurals work offline', async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'en-GB', fallbackLng: 'ja', resources: { en: { translation: en }, ja: { translation: ja } } });
  for (const count of [0, 1, 2]) {
    assert.ok(i18n.t('motivate', { count }).endsWith(count === 1 ? '1 year.' : count + ' years.'));
  }
  await i18n.changeLanguage('ja-US');
  assert.equal(i18n.t('motivate', { count: 1 }), 'この1年を、最高の時間にしよう');
});

test('switching language during editing keeps the date and original text across save and reload', async () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const written = [];
  const events = [];
  let english = true;
  const dependencies = {
    react: React,
    '../i18n': { useCopy: () => ({ english }) },
    '../utils/storage': {
      saveDiaryEntry: async entry => written.push(entry),
      getDiaryByDate: async date => written.find(entry => entry.date === date),
      loadUserSettings: async () => null,
    },
    '../services/firebase': {
      getCurrentUser: () => ({ uid: 'test' }),
      logAnalyticsEvent: (name, params) => events.push([name, params]),
    },
    '../utils/dateUtils': { getEffectiveToday: () => '2026-12-21' },
    '../utils/previousFocus': { normalizePreviousFocusResult: value => value ?? null },
    '../constants/diaryEntry': load('../constants/diaryEntry'),
    '../services/notification': {},
    '../services/diaryPhoto': {},
    '../utils/streakCalculator': {},
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/hooks/useDiaryEntry.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const hooks = {};
  new Function('require', 'exports', outputText)(name => dependencies[name], hooks);
  let current;
  function Form() {
    current = hooks.useDiaryEntry('2026-12-20');
    return null;
  }
  let root;
  const previous = global.IS_REACT_ACT_ENVIRONMENT;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => { root = create(React.createElement(Form)); });
    assert.match(current.encouragement.title, /^[A-Z]/);
    const body = 'A walk in the park 公園を散歩';
    await act(async () => current.setFieldValue('goodTime', body));
    english = false;
    await act(async () => root.update(React.createElement(Form)));
    assert.equal(current.formState.goodTime, body);
    assert.match(current.encouragement.title, /[ぁ-龥]/);
    await act(async () => { assert.equal(await current.flushPendingSave(), true); });
    assert.equal(written.length, 1);
    assert.equal(written[0].date, '2026-12-20');
    assert.equal(written[0].goodTime, body);
    assert.equal(written[0].tomorrow, '');
    assert.deepEqual(events, [['diary_saved', { is_new: 1, filled_fields: 1, has_photo: 0 }]]);
    english = true;
    await act(async () => root.update(React.createElement(Form, { key: 'reload' })));
    assert.equal(current.formState.goodTime, body);
    await act(async () => { await current.flushPendingSave(); });
    assert.equal(written.length, 1);
  } finally {
    await act(async () => root?.unmount());
    global.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

test('daily perspectives retain selection rules, IDs and all countdown tokens', () => {
  const { PERSPECTIVE_MESSAGES } = load('../constants/perspectives');
  const { englishPerspectives, localizePerspective } = load('perspectives');
  assert.deepEqual(Object.keys(englishPerspectives).sort(), PERSPECTIVE_MESSAGES.map(m => m.id).sort());
  const tokens = s => s.match(/{\w+}/g)?.sort() ?? [];
  for (const original of PERSPECTIVE_MESSAGES) {
    const copy = localizePerspective(Object.freeze(original), true);
    assert.equal(copy.id, original.id);
    assert.equal(copy.displayCondition, original.displayCondition);
    assert.ok(copy.template && copy.subtext);
    assert.doesNotMatch(copy.template + copy.subtext, /[ぁ-龥]/);
    assert.deepEqual(tokens(copy.template), tokens(original.template), original.id);
    assert.equal(localizePerspective(original, false), original);
  }
});

test('all three diary examples and headings rotate on the same schedule in both languages', () => {
  const { PLACEHOLDERS, ENGLISH_PLACEHOLDERS, ENCOURAGEMENT_MESSAGES, ENGLISH_ENCOURAGEMENT, getDiaryPrompts } = load('../constants/diaryEntry');
  assert.equal(ENCOURAGEMENT_MESSAGES.length, ENGLISH_ENCOURAGEMENT.length);
  for (const k of Object.keys(PLACEHOLDERS)) {
    assert.equal(ENGLISH_PLACEHOLDERS[k].length, PLACEHOLDERS[k].length);
  }
  for (let day = 1; day <= 366; day++) {
    const date = new Date(2028, 0, day);
    const english = getDiaryPrompts(date, true);
    const japanese = getDiaryPrompts(date, false);
    assert.equal(english.encouragement.emoji, japanese.encouragement.emoji);
    assert.doesNotMatch(JSON.stringify(english), /[ぁ-龥]/);
    for (const k of Object.keys(PLACEHOLDERS)) {
      const index = PLACEHOLDERS[k].indexOf(japanese.placeholders[k]);
      assert.equal(english.placeholders[k], ENGLISH_PLACEHOLDERS[k][index]);
    }
  }
});

test('calendar display keeps local dates in US and UK English, including leap days', () => {
  const { periodLabel, monthYear, EN_WEEKDAYS } = load('dates');
  assert.equal(EN_WEEKDAYS[0], 'Mon');
  assert.equal(EN_WEEKDAYS[6], 'Sun');
  assert.equal(monthYear(2028, 2, 'en-US'), 'Feb 2028');
  assert.equal(periodLabel('2028-02-29', '2028-03-01', 'en-US'), 'Feb 29 – Mar 1');
  assert.equal(periodLabel('2026-12-28', '2027-01-03', 'en-GB'), '28 Dec – 3 Jan');
});

test('English previews keep the Japanese sample schema and contain no Japanese text', () => {
  const originals = load('../constants/sampleInsights');
  const examples = load('sampleInsights');
  function shape(v) {
    if (Array.isArray(v)) return v.map(shape);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x]) => [k, shape(x)]));
    return typeof v;
  }
  assert.deepEqual(shape(examples), shape(originals));
  assert.doesNotMatch(JSON.stringify(examples), /[ぁ-龥]/);
  assert.equal(examples.SAMPLE_WEEKLY_INSIGHT_V3.schemaVersion, 3);
});

test('初回起動と24時間以内の保存は端末ごとに各1回。言語変更や再編集で重複しない', async () => {
  const db = storage();
  const events = [];
  const modules = {
    '@react-native-async-storage/async-storage': { default: db },
    '@react-native-firebase/analytics': { getAnalytics() {}, logEvent: (_, name, params) => events.push({ name, params }) },
  };
  const init = async (activated, language) => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/firebase/analytics.ts'), 'utf8');
    const exports = {};
    new Function('exports', 'require', ts.transpile(source, {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    }))(exports, key => modules[key]);
    let fresh = false;
    await readPreference(activated, db, () => { fresh = true; });
    if (activated) exports.setAnalyticsLanguage(language, fresh);
    return exports;
  };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const entry = { is_new: 1, filled_fields: 2, has_photo: 0 };
  const production = await init(false, 'ja');
  production.logAnalyticsEvent('diary_saved', entry);
  await flush();
  assert.equal(db.data.size, 0);
  assert.deepEqual(events.pop().params, entry);
  const app = await init(true, 'en');
  app.setAnalyticsLanguage('ja');
  app.logAnalyticsEvent('diary_saved', entry);
  app.logAnalyticsEvent('diary_saved', { ...entry, is_new: 0 });
  await flush();
  const restarted = await init(true, 'ja');
  restarted.logAnalyticsEvent('diary_saved', entry);
  restarted.logAnalyticsEvent('paywall_viewed', { source: 'settings' });
  restarted.logAnalyticsEvent('purchase_completed', { source: 'settings', plan: 'annual' });
  await flush();
  assert.deepEqual(events.filter(e => e.name === 'language_first_open').map(e => e.params),
    [{ initial_language: 'en', app_language: 'en' }]);
  assert.deepEqual(events.filter(e => e.name === 'first_diary_saved_24h').map(e => e.params),
    [{ initial_language: 'en', app_language: 'ja' }]);
  assert.deepEqual(events.at(-1).params, { app_language: 'ja', source: 'settings', plan: 'annual' });
  assert.deepEqual(events.at(-2).params, { app_language: 'ja', source: 'settings' });
  db.data.clear();
  events.length = 0;
  db.data.set('@pivot_log_has_signed_in', 'true');
  const legacy = await init(true, 'ja');
  legacy.logAnalyticsEvent('diary_saved', entry);
  await flush();
  assert.deepEqual(events.map(e => e.name), ['diary_saved']);
  db.data.set('@pivot_log_language_cohort', JSON.stringify({ language: 'en', startedAt: Date.now() - 86400000 }));
  const expired = await init(true, 'en');
  expired.logAnalyticsEvent('diary_saved', entry);
  await flush();
  assert.deepEqual(events.map(e => e.name), ['diary_saved', 'diary_saved']);
});
