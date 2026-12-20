// ウィジェット選択画面の文言：日英の漏れと、android/ に反映済みかを確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (root, file) => fs.readFileSync(path.join(__dirname, '..', root, file), 'utf8');
const SOURCE = 'widgets/android/src/main/res';
const APP = 'android/app/src/main/res';
const FILES = ['values/widget_strings.xml', 'values-ja/widget_strings.xml', 'layout/pivot_log_widget_preview.xml'];
const keys = xml => [...xml.matchAll(/<string name="([^"]+)">/g)].map(m => m[1]).sort();

test('見本の文言は日英そろっていて、既定（日本語以外の端末）は英語', () => {
  const en = read(SOURCE, FILES[0]);
  assert.deepEqual(keys(en), keys(read(SOURCE, FILES[1])));
  assert.doesNotMatch(en, /[\u3040-\u30ff\u4e00-\u9fff]/);
  const layout = read(SOURCE, FILES[2]);
  const used = [...layout.matchAll(/@string\/(\w+)/g)].map(m => m[1]);
  for (const key of used) assert.ok(keys(en).includes(key), key);
  assert.doesNotMatch(layout, /(?:text|contentDescription)="[^"@]*[\u3040-\u30ff\u4e00-\u9fff]/);
});

test('android/ 側も同じ内容で、説明文が二重に定義されていない', () => {
  for (const file of FILES) assert.equal(read(APP, file), read(SOURCE, file), file);
  assert.doesNotMatch(read(APP, 'values/strings.xml'), /widget_description/);
});
