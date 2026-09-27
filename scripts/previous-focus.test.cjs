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
  normalizePreviousFocusResult,
  containsPreviousFocus,
  carryPreviousFocus,
  appendPreviousFocus,
  uncarryPreviousFocus,
} = load('src/utils/previousFocus.ts');

test('保存値は done / carried 以外を未回答（null）に寄せる', () => {
  assert.equal(normalizePreviousFocusResult('done'), 'done');
  assert.equal(normalizePreviousFocusResult('carried'), 'carried');
  assert.equal(normalizePreviousFocusResult(null), null);
  assert.equal(normalizePreviousFocusResult(undefined), null);
  assert.equal(normalizePreviousFocusResult('failed'), null);
});

test('また明日：空欄なら昨日の言葉を入れ、書いてあれば上書きしない', () => {
  assert.equal(carryPreviousFocus('', '母に電話する'), '母に電話する');
  assert.equal(carryPreviousFocus('  \n', ' 母に電話する '), '母に電話する');
  assert.equal(carryPreviousFocus('早く寝る', '母に電話する'), '早く寝る');
});

test('足す：末尾に改行して足し、すでに入っていれば二重にしない', () => {
  assert.equal(appendPreviousFocus('早く寝る', '母に電話する'), '早く寝る\n母に電話する');
  assert.equal(appendPreviousFocus('早く寝る\n', '母に電話する'), '早く寝る\n母に電話する');
  assert.equal(appendPreviousFocus('', '母に電話する'), '母に電話する');
  assert.equal(appendPreviousFocus('今日も母に電話する', '母に電話する'), '今日も母に電話する');
});

test('取り消し：持ち越した言葉が手つかずのときだけ外す', () => {
  assert.equal(uncarryPreviousFocus('母に電話する', '母に電話する'), '');
  assert.equal(uncarryPreviousFocus('早く寝る\n母に電話する', '母に電話する'), '早く寝る');
  // 本人が書き換えていたら触らない
  assert.equal(uncarryPreviousFocus('母に電話して、週末の予定を聞く', '母に電話する'), '母に電話して、週末の予定を聞く');
  assert.equal(uncarryPreviousFocus('早く寝る', '母に電話する'), '早く寝る');
});

test('含まれているかの判定は空の言葉を含まない扱いにする', () => {
  assert.equal(containsPreviousFocus('母に電話する', '母に電話する'), true);
  assert.equal(containsPreviousFocus('早く寝る', '母に電話する'), false);
  assert.equal(containsPreviousFocus('早く寝る', '  '), false);
});
