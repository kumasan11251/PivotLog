const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '../assets/aso-en-US/listing-en.md'), 'utf8');
const [appStore, play] = text.split('## Google Play');
const field = (part, name) => part.split(`**${name}**\n`)[1].split('\n')[0];
const section = name => text.split(`## ${name}\n`)[1].split('\n## ')[0].trim();

test('英語のストア掲載文が各ストアの文字数に収まる', () => {
  for (const [value, max] of [
    [field(appStore, 'App name'), 30], [field(appStore, 'Subtitle'), 30], [field(appStore, 'Keywords'), 100],
    [field(appStore, 'Promotional text'), 170], [field(play, 'App name'), 30], [field(play, 'Short description'), 80],
    [section('Description'), 4000], [section("What's new"), 500],
  ]) assert.ok(value.length > 0 && value.length <= max, `${value.length}/${max}: ${value.slice(0, 60)}`);
  assert.doesNotMatch(section('Description'), /[ぁ-ヿ一-龥]/u);
});

test('英語の掲載画像は各ストアの提出サイズで揃っている', () => {
  const root = path.join(__dirname, '../assets/aso-en-US');
  function checkSize(file, width, height) {
    const png = fs.readFileSync(path.join(root, file));
    assert.equal(png.toString('ascii', 1, 4), 'PNG', file);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], file);
  }
  checkSize('featureGraphic.png', 1024, 500);
  for (const [dir, width, height] of [['app-store', 1320, 2868], ['google-play', 1080, 1920]]) {
    const files = fs.readdirSync(path.join(root, dir)).filter(file => file.endsWith('.png')).sort();
    assert.deepEqual(files.map(file => file.slice(0, 2)), ['01', '02', '03', '04', '05']);
    for (const file of files) checkSize(path.join(dir, file), width, height);
  }
});
