// Run after npm run build with node scripts/check-english.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const read = file => readFile(new URL(file, dist), 'utf8');
const sitemap = await read('sitemap.xml');
const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
const english = urls.filter(url => new URL(url).pathname.startsWith('/en'));
assert(english.length >= 7);
const htmlFor = url => read(new URL(url).pathname.slice(1) + (new URL(url).pathname === '/' ? '' : '/') + 'index.html');

for (const url of english) {
  const html = await htmlFor(url);
  assert(html.includes('<html lang="en">'), url);
  assert(html.includes(`rel="canonical" href="${url}"`), url);
  assert(!html.includes('noindex'), url);
  assert(!html.includes('ja_JP'), url);
  assert.equal(html.includes('type="module"'), url.endsWith('/tools/life-countdown'), url);
  const data = JSON.parse(html.match(/<script id="structured-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert(data['@graph'].some(node => node.url === url && node.inLanguage === 'en'), url);
  for (const [, path] of html.matchAll(/href="(\/en[^"#]*)/g)) {
    const target = new URL(path, url);
    if (!['/en/privacy', '/en/terms', '/en/account-deletion'].includes(path)) {
      assert(english.includes(target.href), path);
    }
    await htmlFor(target);
  }
  if (!url.includes('/articles/')) {
    const ja = html.match(/hreflang="ja" href="([^"]+)"/)[1];
    assert(urls.includes(ja), ja);
    const counterpart = await htmlFor(ja);
    for (const link of [`hreflang="ja" href="${ja}"`, `hreflang="en" href="${url}"`]) {
      assert(html.includes(link) && counterpart.includes(link), link);
    }
  }
}
console.log(`Verified ${english.length} English sitemap entries and their page metadata.`);
