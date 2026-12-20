// アプリが開く規約のURLが、サイト側のページとして実在することを確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('アプリの英語の規約リンクは、サイトのルートに存在する', () => {
  const links = [...read('src/constants/legal.ts').matchAll(/\/en\/[a-z-]+/g)].map(m => m[0]);
  assert.ok(links.length >= 2);
  const routes = read('website/src/lib/site.ts');
  for (const link of links) assert.ok(routes.includes(link), link);
});
