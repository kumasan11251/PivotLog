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

const {
  getCountdownGapLevel,
  formatCountdownGap,
  getCountdownGapCaption,
  parseLastCountdownView,
} = load('src/utils/countdownGap.ts');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('6時間未満は出さない、6時間〜2日は控えめ、2日以上はおかえりなさい', () => {
  assert.equal(getCountdownGapLevel(0), 'none');
  assert.equal(getCountdownGapLevel(6 * HOUR - 1), 'none');
  assert.equal(getCountdownGapLevel(6 * HOUR), 'subtle');
  assert.equal(getCountdownGapLevel(2 * DAY - 1), 'subtle');
  assert.equal(getCountdownGapLevel(2 * DAY), 'strong');
  assert.equal(getCountdownGapLevel(400 * DAY), 'strong');
});

test('時計の巻き戻り・不正な値は出さない', () => {
  assert.equal(getCountdownGapLevel(-HOUR), 'none');
  assert.equal(getCountdownGapLevel(NaN), 'none');
  assert.equal(getCountdownGapLevel(Infinity), 'none');
});

test('経過時間の書式', () => {
  assert.equal(formatCountdownGap(22 * HOUR + 14 * MIN), '22時間14分');
  assert.equal(formatCountdownGap(6 * HOUR), '6時間');
  assert.equal(formatCountdownGap(DAY), '1日');
  assert.equal(formatCountdownGap(3 * DAY + 3 * HOUR + 59 * MIN), '3日と3時間');
  assert.equal(formatCountdownGap(7 * DAY + 5 * HOUR), '7日');
  assert.equal(formatCountdownGap(1234 * DAY), '1,234日');
});

test('文言：責める言い方をせず、事実だけを伝える', () => {
  assert.equal(getCountdownGapCaption(HOUR), null);
  assert.equal(getCountdownGapCaption(22 * HOUR + 14 * MIN), '前回ひらいてから、22時間14分');
  assert.equal(getCountdownGapCaption(3 * DAY + 3 * HOUR), 'おかえりなさい。前回ひらいてから、3日と3時間');
});

test('保存値の読み取り：壊れた値・未来の値は無かったことにする', () => {
  const now = 1_800_000_000_000;
  assert.equal(parseLastCountdownView(null, now), null);
  assert.equal(parseLastCountdownView('', now), null);
  assert.equal(parseLastCountdownView('abc', now), null);
  assert.equal(parseLastCountdownView('0', now), null);
  assert.equal(parseLastCountdownView(String(now + 1), now), null);
  assert.equal(parseLastCountdownView(String(now - DAY), now), now - DAY);
});
