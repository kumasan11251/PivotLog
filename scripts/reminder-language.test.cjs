const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(name, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', name + '.ts'), 'utf8');
  const exports = {};
  new Function('exports', 'require', ts.transpile(source, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }))(exports, key => mocks[key]);
  return exports;
}
const messages = load('services/notification/messages', { '../../utils/dateUtils': load('utils/dateUtils') });
const first = 'daily-reminder';
function fixture() {
  const state = {
    locale: 'ja', permission: 'granted', calls: [], prompts: 0,
    settings: { enabled: true, hour: 19, minute: 35, quoteTomorrow: true },
    scheduled: new Map([['other', { identifier: 'other' }]]),
  };
  const notification = {
    setNotificationHandler() {},
    SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date' },
    getPermissionsAsync: async () => ({ status: state.permission }),
    requestPermissionsAsync: async () => { state.prompts++; return { status: 'denied' }; },
    cancelScheduledNotificationAsync: async id => state.scheduled.delete(id),
    getAllScheduledNotificationsAsync: async () => Array.from(state.scheduled.values()),
    scheduleNotificationAsync: async request => {
      state.calls.push(request.identifier);
      if (state.fail === request.identifier) throw new Error('Scheduling failed');
      state.scheduled.set(request.identifier, request);
      return request.identifier;
    },
  };
  const api = load('services/notification/notificationService', {
    'expo-notifications': notification, 'expo-device': { isDevice: true }, 'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { default: { getItem: async () => JSON.stringify(state.settings) } },
    '../../types/reminder': load('types/reminder'), '../../i18n': { generationLanguage: () => state.locale },
    './messages': messages, '../firebase': { logAnalyticsEvent() {} },
  });
  return Object.assign(state, api);
}

test('日次リマインダーは同じ時刻でも言語変更でのみ更新し、権限を再要求しない', async () => {
  const f = fixture();
  await f.initializeReminder();
  const initial = f.scheduled.get(first);
  f.locale = 'en';
  f.permission = 'denied';
  await f.initializeReminder();
  assert.equal(f.calls.length, 1);
  f.permission = 'granted';
  await f.initializeReminder();
  await f.initializeReminder();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.scheduled.get(first).trigger, initial.trigger);
  assert.doesNotMatch(f.scheduled.get(first).content.body, /[ぁ-龠]/);
  assert.equal(f.prompts, 0);
  assert.ok(f.scheduled.has('other'));
  f.settings.enabled = false;
  f.locale = 'ja';
  await f.initializeReminder();
  assert.equal(f.calls.length, 2);
});

test('7件の予約を同一日時・同一IDで更新し、部分失敗時は未反映の予約だけを再試行する', async () => {
  const f = fixture();
  await f.cancelTodayReminderAndReschedule({ tomorrowText: '散歩 $&' });
  const before = [...f.scheduled.values()].slice(1);
  assert.equal(before.length, 7);
  f.locale = 'en';
  f.fail = before[4].identifier;
  await assert.rejects(f.initializeReminder(), /Scheduling failed/);
  f.fail = null;
  f.calls.length = 0;
  await f.initializeReminder();
  assert.deepEqual(f.calls, before.slice(4).map(n => n.identifier));
  for (const old of before) {
    const item = f.scheduled.get(old.identifier);
    assert.deepEqual(item.trigger, old.trigger);
    assert.equal(item.content.data.language, 'en');
    assert.equal(item.content.data.weekend, old.content.data.weekend);
    assert.doesNotMatch(JSON.stringify(item.content.data), /散歩/);
    if (old.content.data.personalized) assert.ok(item.content.body.includes('散歩 $&'));
  }
  f.scheduled.delete(first);
  f.locale = 'ja';
  const switching = f.initializeReminder();
  f.locale = 'en';
  await Promise.all([switching, f.initializeReminder()]);
  // 翌日分が鳴ったあとは、毎日くり返す1件に戻る（予備のままだと7日目で途切れる）
  assert.deepEqual([...f.scheduled.keys()].sort(), [first, 'other'].sort());
  assert.equal(f.scheduled.get(first).trigger.type, 'daily');
  assert.equal(f.scheduled.get(first).content.data.language, 'en');
});

test('毎日の通知に戻せなかったときは予備を消さず、次回やり直す', async () => {
  const f = fixture();
  await f.cancelTodayReminderAndReschedule({});
  f.scheduled.delete(first);
  f.fail = first;
  await f.initializeReminder();
  assert.equal(f.scheduled.size, 7);
  f.fail = null;
  await f.initializeReminder();
  assert.deepEqual([...f.scheduled.keys()].sort(), [first, 'other'].sort());
});

test('英語でも日曜は週末版を優先。長い引用を伏せ、本人の記号や原文は置換しない', () => {
  const sunday = new Date(2026, 11, 20, 19);
  const monday = new Date(2026, 11, 21, 19);
  const options = { english: true, tomorrowText: '散歩 $&', streakDays: 6 };
  const weekend = messages.getScheduledReminderMessage(1, sunday, options);
  assert.equal(weekend.weekend, true);
  assert.equal(weekend.personalized, false);
  const quoted = messages.getScheduledReminderMessage(1, monday, options);
  assert.equal(messages.visibleQuote(quoted.message.body), options.tomorrowText);
  assert.equal(messages.visibleQuote(messages.buildQuoteMessage('x'.repeat(21), monday, true).body), undefined);
  assert.match(messages.getScheduledReminderMessage(1, monday, { english: true, streakDays: 6 }).message.body, /7-day/);
  assert.doesNotMatch(messages.getScheduledReminderMessage(2, monday, options).message.body, /散歩|7-day/);
});
