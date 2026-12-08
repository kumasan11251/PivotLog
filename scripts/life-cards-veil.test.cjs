const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む（scripts/review-prompt.test.cjs と同じ方式）
function load(file) {
  file = path.resolve(__dirname, '..', file);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}

const { decideLifeCardsVeil, parseRevealedDate } = load('src/utils/lifeCardsVeil.ts');

test('今日まだめくっていなければぼかす', () => {
  assert.equal(decideLifeCardsVeil({ revealedDate: '2026-12-01', today: '2026-12-02', totalDays: 5 }), 'veiled');
  assert.equal(decideLifeCardsVeil({ revealedDate: null, today: '2026-12-02', totalDays: 1 }), 'veiled');
});

test('今日めくっていればぼかさない', () => {
  assert.equal(decideLifeCardsVeil({ revealedDate: '2026-12-02', today: '2026-12-02', totalDays: 5 }), 'revealed');
  assert.equal(decideLifeCardsVeil({ revealedDate: '2026-12-02', today: '2026-12-02', totalDays: 0 }), 'revealed');
});

test('記録がまだ無い日はぼかさない', () => {
  assert.equal(decideLifeCardsVeil({ revealedDate: null, today: '2026-12-02', totalDays: 0 }), 'skipped');
  assert.equal(decideLifeCardsVeil({ revealedDate: '2026-11-30', today: '2026-12-02', totalDays: 0 }), 'skipped');
});

test('保存値は日付の形だけ受け付ける', () => {
  assert.equal(parseRevealedDate('2026-12-02'), '2026-12-02');
  assert.equal(parseRevealedDate(null), null);
  assert.equal(parseRevealedDate(''), null);
  assert.equal(parseRevealedDate('1764633600000'), null);
});
