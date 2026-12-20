const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const cache = {};
function load(file) {
  if (cache[file]) return cache[file];
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file + '.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = cache[file] = {};
  new Function('exports', 'require', outputText)(exports, name =>
    load(path.join(path.dirname(file), name)));
  return exports;
}
const home = load('constants/home');
const copy = load('i18n/celebrations');
const { getLifeMilestoneCopy } = load('utils/lifeMilestones');
const japanese = /[ぁ-ヿ一-龥]/u;

test('every celebration and restart message has its own English version with the same emoji', () => {
  for (const [list, english] of [
    [home.CELEBRATION_MESSAGES, copy.EN_CELEBRATIONS], [home.RESTART_MESSAGES, copy.EN_RESTARTS],
  ]) {
    assert.equal(list.length, english.length);
    const seen = new Set();
    for (const message of list) {
      const result = copy.localizeCelebration(message, true);
      assert.equal(result.emoji, message.emoji);
      assert.doesNotMatch(result.text + result.subtext, japanese);
      seen.add(result.text);
      assert.equal(copy.localizeCelebration(message, false), message);
    }
    assert.equal(seen.size, list.length);
  }
});

test('every streak and total milestone is translated with its own number', () => {
  for (const [list, english, isStreak] of [
    [home.MILESTONE_MESSAGES, copy.EN_STREAKS, true], [home.TOTAL_MILESTONE_MESSAGES, copy.EN_TOTALS, false],
  ]) {
    assert.deepEqual(Object.keys(list), Object.keys(english));
    for (const days of Object.keys(list).map(Number)) {
      const args = isStreak ? [days, null] : [null, days];
      const result = copy.milestoneMessageFor(...args, true);
      assert.ok(result.title.replace(',', '').startsWith(String(days)));
      assert.doesNotMatch(result.title + result.subtitle, japanese);
      assert.equal(copy.milestoneMessageFor(...args, false), list[days]);
    }
  }
  assert.equal(copy.milestoneMessageFor(null, null, true), null);
  // 連続と累計が重なった日は、日本語と同じく連続を優先する
  assert.equal(copy.milestoneMessageFor(100, 100, true).title, '100 days in a row');
});

test('life milestone cards keep the number and emoji in both languages', () => {
  for (const [kind, value] of [['progress_percent', 50], ['progress_percent', 25], ['remaining_days', 10000], ['lived_days', 12345], ['remaining_weeks', 1000]]) {
    const ja = getLifeMilestoneCopy({ kind, value });
    const en = getLifeMilestoneCopy({ kind, value }, true);
    assert.equal(en.number, ja.number);
    assert.equal(en.emoji, ja.emoji);
    assert.doesNotMatch(Object.values(en).join(''), japanese);
  }
});
