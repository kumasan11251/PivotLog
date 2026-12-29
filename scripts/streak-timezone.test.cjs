const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
function load(name) {
  const source = fs.readFileSync(__dirname + '/../src/utils/' + name + '.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const result = {};
  new Function('exports', 'require', outputText)(result, load);
  return result;
}
const { calculateStreakFromEntries } = load('streakCalculator');
for (const zone of ['America/Los_Angeles', 'Asia/Tokyo']) {
  test('streak through yesterday across DST in ' + zone, (t) => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    t.after(() => {
      if (previous) process.env.TZ = previous;
      else delete process.env.TZ;
    });
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 2, 10, 2).getTime() });
    const entries = ['2026-03-07', '2026-03-09', '2026-03-08'].map((date) => ({ date }));
    assert.equal(calculateStreakFromEntries(entries).streakDays, 3);
    assert.equal(calculateStreakFromEntries(entries.slice(2)).streakDays, 0);
    assert.equal(calculateStreakFromEntries(entries.slice(2), 4).streakDays, 1);
  });
}
