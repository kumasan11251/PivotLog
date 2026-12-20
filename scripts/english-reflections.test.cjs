const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');

function load(name, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', name + '.ts'), 'utf8');
  const exports = {};
  new Function('exports', 'require', ts.transpile(source, {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }))(exports, key => mocks[key]);
  return exports;
}

const english = load('functions/src/englishReflections');
const errors = load('src/utils/reflectionErrorCode');
class HttpsError extends Error {
  constructor(code, message, details) { super(message); this.code = code; this.details = details; }
}
let generation;
let failure;
const server = load('functions/src/index', {
  './englishReflections': english,
  'firebase-functions/v2/https': { onCall: (_, fn) => fn, HttpsError },
  'firebase-functions/params': { defineSecret: () => ({ value: () => '' }) },
  'firebase-admin/firestore': { getFirestore: () => ({}) },
  'firebase-admin/app': { getApps: () => [{}] },
  './llm': { hasLlmApiKey: () => true, generateJson: async req => {
    generation = req;
    if (failure) throw failure;
    return { content: '{}', finishReason: 'STOP' };
  } },
  './wishStep': {}, './accountDeletion': {},
});
const entry = { goodTime: '散歩', wastedTime: '', tomorrow: 'Read a book', date: '2026-12-01' };
const habits = { habits: [], weeklyGoals: [], achievedDayCount: 0 };

test('日次・週次は未指定と未知の言語で従来のプロンプトを保ち、英語でも原文を維持する', () => {
  const data = { ...entry, currentAge: 28, remainingYears: 50, remainingDays: 18000, entries: [entry], weekStartDate: entry.date, weekEndDate: '2026-12-07' };
  for (const locale of [undefined, 'fr', 'ja', 'en-US', {}]) {
    assert.equal(server.generateUserPrompt({ ...data, locale }), server.generateUserPrompt(data));
    assert.equal(server.generateWeeklyInsightV3UserPrompt({ ...data, locale }, habits), server.generateWeeklyInsightV3UserPrompt(data, habits));
  }
  const request = { ...data, locale: 'en', privateField: 'never forward' };
  assert.equal(JSON.parse(server.generateUserPrompt(request)).goodTime, entry.goodTime);
  // 残り年数を「目標年齢」と読み違えない名前で渡す
  assert.equal(JSON.parse(server.generateUserPrompt(request)).yearsUntilTargetAge, 50);
  const week = JSON.parse(server.generateWeeklyInsightV3UserPrompt(request, habits));
  assert.deepEqual(week.entries, [entry]);
  assert.equal(week.privateField, undefined);
  assert.equal(server.composeReflectionText('A.', 'B.', 'Why? How?', 'en'), 'A.\n\nB. Why?');
  assert.equal(server.composeReflectionText('朝。', '昼。', '夜？次？'), '朝。\n\n昼。夜？');
  assert.equal(server.parseAIResponseV2('{"receive":"A quiet day."}', 'en').understanding, 'A quiet day.');
});

test('後悔か明日が書かれた日は必ず問いを求め、どちらも無い日は求めない', () => {
  for (const [wastedTime, tomorrow, asks] of [['late', '', true], ['', 'walk', true], ['late', 'walk', true], ['', ' ', false]]) {
    const lines = english.dailyGuidance({ wastedTime, tomorrow, diaryDate: '2026-12-18', hasRecentEntries: false, hasPreviousQuestion: false }).join('\n');
    assert.equal(/Write both clue and question/.test(lines), asks);
    assert.equal(/Leave out clue and question/.test(lines), !asks);
    assert.match(lines, /in English, whatever language/);
    assert.doesNotMatch(lines, /undefined|NaN/);
    assert.equal(english.dailyEnglishSchema(asks).required.includes('question'), asks);
  }
  const angle = diaryDate => english.dailyGuidance({ wastedTime: 'late', diaryDate, hasRecentEntries: true, hasPreviousQuestion: false }).join();
  assert.notEqual(angle('2026-12-18'), angle('2026-12-19'));
  assert.doesNotMatch(english.dailyGuidance({ wastedTime: 'late', hasRecentEntries: true, hasPreviousQuestion: true }).join(), /undefined|NaN/);
});

test('週の提案は英語で40文字以内のみ採用し、旧版の処理を維持する', () => {
  const candidates = [39, 40, 41].map(n => ({ title: String(n).padEnd(n, 'a'), reason: 'A plan' }));
  const json = JSON.stringify({ good: { body: 'Good' }, change: { body: 'Change' }, nextWeek: { candidates } });
  assert.deepEqual(server.parseWeeklyInsightV3Response(json, 'en').nextWeek.candidates, candidates.slice(0, 2));
  assert.equal(server.parseWeeklyInsightV3Response(json).nextWeek.candidates.length, 3);
  assert.equal(english.englishWeekFallback([entry], 40).good.quotes[0].quote, entry.goodTime);
  assert.deepEqual(english.englishWeekFallback([{ ...entry, tomorrow: 'a'.repeat(41) }], 40).nextWeek.candidates, []);
});

test('月次Callableの英語スキーマはdescriptionフィールドを保持し、不正な応答には英語の代替文を使う', async () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({ ...entry, date: '2026-12-' + String(i + 1).padStart(2, '0') }));
  const data = { entries, currentAge: 30, remainingYears: 50, remainingDays: 18000, yearMonth: '2026-12',
    monthStartDate: '2026-12-01', monthEndDate: '2026-12-31', locale: 'en' };
  const result = await server.generateMonthlyInsight({ auth: { uid: 'fake' }, data });
  assert.equal(generation.systemPrompt, english.monthlyEnglish);
  assert.equal(generation.schema.properties.highlights.items.properties.description.type, 'string');
  assert.doesNotMatch(JSON.stringify(generation.schema), /[ぁ-龠]/);
  assert.equal(JSON.parse(generation.userPrompt).entries[0].goodTime, '散歩');
  assert.equal(result.modelVersion, 'fallback');
  assert.match(result.summary, /December 2026/);
  assert.equal(result.highlights[0].quote, '散歩');
  const legacy = await server.generateMonthlyInsight({ auth: { uid: 'fake' }, data: { ...data, locale: 'other' } });
  assert.match(legacy.summary, /2026年12月/);
});

test('月次はAIの停止（402）だけエラーで返し、それ以外の失敗は代替文を使う', async (t) => {
  t.after(() => { failure = undefined; });
  const entries = Array.from({ length: 10 }, (_, i) => ({ ...entry, date: '2026-12-' + String(i + 1).padStart(2, '0') }));
  const data = { entries, currentAge: 30, remainingYears: 50, remainingDays: 18000, yearMonth: '2026-12',
    monthStartDate: '2026-12-01', monthEndDate: '2026-12-31' };
  for (const locale of [undefined, 'en']) {
    const call = () => server.generateMonthlyInsight({ auth: { uid: 'fake' }, data: { ...data, locale } });
    failure = new HttpsError('unavailable', 'stopped', { code: 'AI_SERVICE_UNAVAILABLE' });
    await assert.rejects(call, error => errors.reflectionErrorCode(error) === 'AI_SERVICE_UNAVAILABLE');
    failure = new Error('timeout');
    assert.equal((await call()).modelVersion, 'fallback');
  }
});

test('AIエラーは記録不足・上限・安全性を区別して生のエラーメッセージを隠す', () => {
  for (const code of ['MONTHLY_LIMIT_REACHED', 'DAILY_LIMIT_REACHED', 'REGENERATE_NOT_ALLOWED', 'MODEL_SAFETY_BLOCKED', 'AI_SERVICE_UNAVAILABLE']) {
    assert.equal(errors.reflectionErrorCode({ details: { code } }), code);
  }
  assert.equal(errors.reflectionErrorCode(new Error('INSUFFICIENT_DATA')), 'INSUFFICIENT_DATA');
  assert.equal(errors.reflectionErrorCode(new Error('private')), 'AI_GENERATION_FAILED');
  // AI側の停止（402）を通信環境のせいにしない
  assert.equal(errors.reflectionErrorMessageKey('AI_SERVICE_UNAVAILABLE'), 'aiUnavailable');
  assert.equal(errors.reflectionErrorMessageKey('AI_GENERATION_FAILED'), 'noteNetwork');
});
