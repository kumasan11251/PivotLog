const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（scripts/paywall.test.cjs と同じ方式）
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
const {
  deriveReviewPromptTrigger,
  isReviewPromptHistoryEligible,
  normalizeReviewPromptHistory,
  AI_REFLECTION_REVIEW_MIN_TOTAL_DAYS,
} = load('src/utils/reviewPrompt.ts');
const {
  queueReviewPromptTrigger,
  takePendingReviewPromptTrigger,
  peekPendingReviewPromptTrigger,
  clearPendingReviewPromptTrigger,
} = load('src/utils/reviewPromptQueue.ts');

const daysAgo = (now, days) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

test('マイルストーン → トリガー: 連続3・7日と累計10・50・100日が対象', () => {
  assert.equal(deriveReviewPromptTrigger(3, null), 'streak3');
  assert.equal(deriveReviewPromptTrigger(7, null), 'streak7');
  assert.equal(deriveReviewPromptTrigger(null, 10), 'total10');
  assert.equal(deriveReviewPromptTrigger(null, 50), 'total50');
  assert.equal(deriveReviewPromptTrigger(null, 100), 'total100');
});

test('マイルストーン → トリガー: 14日以降の連続・200日以降の累計・未達成は対象外', () => {
  assert.equal(deriveReviewPromptTrigger(14, null), null);
  assert.equal(deriveReviewPromptTrigger(30, null), null);
  assert.equal(deriveReviewPromptTrigger(null, 200), null);
  assert.equal(deriveReviewPromptTrigger(null, null), null);
});

test('マイルストーン → トリガー: 同時成立は累計を優先', () => {
  assert.equal(deriveReviewPromptTrigger(3, 10), 'total10');
  assert.equal(deriveReviewPromptTrigger(7, 50), 'total50');
});

test('履歴の正規化: 新しいトリガー種別を有効値として残し、不明な値は捨てる', () => {
  const now = new Date('2026-09-23T00:00:00Z');
  const raw = {
    attempts: [
      { at: daysAgo(now, 40), trigger: 'ai_reflection', appVersion: '1.0.7' },
      { at: daysAgo(now, 41), trigger: 'weekly_insight', appVersion: '1.0.7' },
      { at: daysAgo(now, 42), trigger: 'streak7', appVersion: '1.0.7' },
      { at: daysAgo(now, 43), trigger: 'total10', appVersion: '1.0.7' },
      { at: daysAgo(now, 44), trigger: 'unknown_thing', appVersion: '1.0.7' },
    ],
  };
  const history = normalizeReviewPromptHistory(raw);
  assert.deepEqual(
    history.attempts.map((a) => a.trigger),
    ['ai_reflection', 'weekly_insight', 'streak7', 'total10'],
  );
});

test('eligibility: 前回から30日未満なら別トリガーでも出さない', () => {
  const now = new Date('2026-09-23T00:00:00Z');
  const history = { attempts: [{ at: daysAgo(now, 10), trigger: 'streak3', appVersion: '1.0.7' }] };
  assert.equal(isReviewPromptHistoryEligible(history, 'ai_reflection', now), false);
  assert.equal(isReviewPromptHistoryEligible(history, 'weekly_insight', now), false);
});

test('eligibility: 30日以上あいていれば新しいトリガーは出せる、同じトリガーは年1回', () => {
  const now = new Date('2026-09-23T00:00:00Z');
  const history = { attempts: [{ at: daysAgo(now, 45), trigger: 'ai_reflection', appVersion: '1.0.7' }] };
  assert.equal(isReviewPromptHistoryEligible(history, 'weekly_insight', now), true);
  assert.equal(isReviewPromptHistoryEligible(history, 'ai_reflection', now), false);
});

test('eligibility: 直近365日で3回試行していたら出さない', () => {
  const now = new Date('2026-09-23T00:00:00Z');
  const history = {
    attempts: [
      { at: daysAgo(now, 40), trigger: 'streak3', appVersion: '1.0.7' },
      { at: daysAgo(now, 100), trigger: 'ai_reflection', appVersion: '1.0.6' },
      { at: daysAgo(now, 200), trigger: 'total10', appVersion: '1.0.6' },
    ],
  };
  assert.equal(isReviewPromptHistoryEligible(history, 'weekly_insight', now), false);
});

test('キュー: 預けたトリガーは一度だけ取り出せ、後から預けた方が残る', () => {
  clearPendingReviewPromptTrigger();
  assert.equal(peekPendingReviewPromptTrigger(), null);
  queueReviewPromptTrigger('ai_reflection');
  queueReviewPromptTrigger('weekly_insight');
  assert.equal(peekPendingReviewPromptTrigger(), 'weekly_insight');
  assert.equal(takePendingReviewPromptTrigger(), 'weekly_insight');
  assert.equal(takePendingReviewPromptTrigger(), null);
});

test('ai_reflection の最低記録日数は3日', () => {
  assert.equal(AI_REFLECTION_REVIEW_MIN_TOTAL_DAYS, 3);
});
