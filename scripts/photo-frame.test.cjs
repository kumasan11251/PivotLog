const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const module_ = { exports: {} };
new Function('module', 'exports', ts.transpileModule(
  fs.readFileSync(path.resolve(__dirname, '../src/utils/photoFrame.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText)(module_, module_.exports);
const { getDiaryPhotoFrame, getFocusPosition, moveFocus, canAdjustFocus, COVER_ASPECT } = module_.exports;

const portrait = { width: 1200, height: 1600 };
const landscape = { width: 1600, height: 1200 };
const frame = { width: 320, height: 180 };

test('日記の写真: 枠は写真と同じ比率。3:4 までは幅いっぱい、それより縦長は細くして高さをそろえる', () => {
  assert.deepEqual(getDiaryPhotoFrame(portrait), { width: '100%', aspectRatio: 0.75 });
  assert.deepEqual(getDiaryPhotoFrame(landscape), { width: '100%', aspectRatio: 4 / 3 });
  const tall = getDiaryPhotoFrame({ width: 900, height: 1800 });
  assert.equal(tall.aspectRatio, 0.5);
  // 高さ（幅 ÷ 比率）は 3:4 の写真と同じ
  assert.ok(Math.abs(parseFloat(tall.width) / 100 / tall.aspectRatio - 4 / 3) < 1e-9);
});

test('日記の写真: 極端な比率は枠だけ限度で止め、大きさが壊れていても枠を出す', () => {
  assert.equal(getDiaryPhotoFrame({ width: 100, height: 1600 }).aspectRatio, 1 / 3);
  assert.equal(getDiaryPhotoFrame({ width: 1600, height: 100 }).aspectRatio, 4);
  assert.deepEqual(getDiaryPhotoFrame({ width: 0, height: 0 }), { width: '100%', aspectRatio: 1 });
});

test('表紙: 位置を選んでいない写真は今までどおり真ん中', () => {
  assert.deepEqual(getFocusPosition(portrait, COVER_ASPECT), { left: '50%', top: '50%' });
  assert.deepEqual(getFocusPosition({ ...portrait, focus: { x: NaN } }, COVER_ASPECT), { left: '50%', top: '50%' });
});

test('表紙: 指で下に動かすと写真の上のほうが見え、端で止まる', () => {
  const moved = moveFocus(portrait, undefined, { dx: 0, dy: 20 }, frame);
  assert.ok(moved.y < 0.5);
  assert.equal(moved.x, 0.5);
  const top = moveFocus(portrait, undefined, { dx: 500, dy: 5000 }, frame);
  assert.deepEqual(getFocusPosition({ ...portrait, focus: top }, COVER_ASPECT), { left: '50%', top: '0%' });
  const bottom = moveFocus(portrait, top, { dx: 0, dy: -5000 }, frame);
  assert.deepEqual(getFocusPosition({ ...portrait, focus: bottom }, COVER_ASPECT), { left: '50%', top: '100%' });
});

test('表紙: 写真は指と同じ距離だけ動く', () => {
  const moved = moveFocus(portrait, undefined, { dx: 0, dy: 30 }, frame);
  const renderedHeight = frame.width / 0.75;
  assert.ok(Math.abs((0.5 - moved.y) * renderedHeight - 30) < 1e-9);
});

test('表紙: 一覧の正方形でも選んだところが見える', () => {
  const top = moveFocus(portrait, undefined, { dx: 0, dy: 5000 }, frame);
  assert.equal(getFocusPosition({ ...portrait, focus: top }, 1).top, '0%');
  assert.equal(getFocusPosition({ ...landscape, focus: { x: 0.5, y: 0.4 } }, 1).left, '50%');
});

test('表紙: 枠と同じ形の写真はずらせない', () => {
  assert.equal(canAdjustFocus({ width: 1600, height: 900 }, COVER_ASPECT), false);
  assert.equal(canAdjustFocus(portrait, COVER_ASPECT), true);
  assert.equal(canAdjustFocus({ width: 3200, height: 900 }, COVER_ASPECT), true);
});
