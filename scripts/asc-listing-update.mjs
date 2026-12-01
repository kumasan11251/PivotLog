#!/usr/bin/env node
/**
 * App Store Connect の掲載情報（バージョン単位）を更新する
 *
 *   node scripts/asc-listing-update.mjs text <config.json> [--dry-run]
 *   node scripts/asc-listing-update.mjs screenshots <config.json> [--dry-run]
 *
 * 認証は .env.app-store-connect.local（ASC_ISSUER_ID / ASC_KEY_ID / ASC_APP_ID / ASC_PRIVATE_KEY_PATH）を自動で読む。
 *
 * config.json:
 *   {
 *     "version": "1.0.8",          // 対象の appStoreVersion（iOS）
 *     "locale": "ja",
 *     "attributes": {              // text: appStoreVersionLocalizations に PATCH する値（指定したキーだけ変える）
 *       "keywords": "...", "description": "...", "promotionalText": "...", "whatsNew": "..."
 *     },
 *     "appInfo": {                 // text: 提出準備中の appInfo の appInfoLocalizations（名前・サブタイトル）
 *       "name": "...", "subtitle": "...", "privacyPolicyUrl": "..."
 *     },
 *     "reviewNotes": "...",        // text: App Review に関する情報の「メモ」（未提出の版だけ）
 *     "create": true,              // text: その locale のローカライズが無ければ新しく作る（en-US を足すときなど）
 *     "screenshots": {             // screenshots: 指定したファイルで表示タイプのセットを並び順ごと置き換える
 *       "displayType": "APP_IPHONE_67",
 *       "files": ["tmp/imagegen/....png", ...]
 *     }
 *   }
 *
 * 安全装置: 書き込めるのは未提出の版（PREPARE_FOR_SUBMISSION など）だけ。
 * 公開中の版は promotionalText だけ変えられる（Apple の仕様どおり審査不要の項目）。
 */
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const API = 'https://api.appstoreconnect.apple.com';
const EDITABLE_STATES = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
]);
const TEXT_KEYS = new Set(['keywords', 'description', 'promotionalText', 'whatsNew', 'marketingUrl', 'supportUrl']);
const APP_INFO_KEYS = new Set(['name', 'subtitle', 'privacyPolicyUrl']);

const [mode, configPath] = process.argv.slice(2);
const dryRun = process.argv.includes('--dry-run');

if (!['text', 'screenshots'].includes(mode) || !configPath) {
  console.error('Usage: node scripts/asc-listing-update.mjs <text|screenshots> <config.json> [--dry-run]');
  process.exit(1);
}

function loadEnv() {
  try {
    const raw = readFileSync(resolve('.env.app-store-connect.local'), 'utf8');
    for (const line of raw.split('\n')) {
      if (!line.includes('=') || line.trim().startsWith('#')) continue;
      const i = line.indexOf('=');
      const key = line.slice(0, i).trim();
      const value = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // 環境変数で渡されていればそれを使う
  }
}

function token() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  let keyPath = process.env.ASC_PRIVATE_KEY_PATH.replace(/^~/, process.env.HOME);
  if (!keyPath.startsWith('/')) keyPath = resolve(keyPath);
  const key = createPrivateKey(readFileSync(keyPath));
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64({ alg: 'ES256', kid: process.env.ASC_KEY_ID, typ: 'JWT' })}.${b64({
    iss: process.env.ASC_ISSUER_ID,
    iat: now,
    exp: now + 1100,
    aud: 'appstoreconnect-v1',
  })}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

async function api(method, path, body) {
  // Apple 側の一時的な 5xx は少し待って再試行する
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(path.startsWith('http') ? path : API + path, {
      method,
      headers: { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (res.ok) return text ? JSON.parse(text) : null;
    if (res.status >= 500 && attempt < 4) {
      console.log(`  ${method} ${path} → ${res.status}、${attempt * 5}秒後に再試行`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
      continue;
    }
    throw new Error(`${method} ${path} → ${res.status}\n${text.slice(0, 1500)}`);
  }
}

async function findLocalization(version, locale, create) {
  const appId = process.env.ASC_APP_ID;
  const versions = await api(
    'GET',
    `/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${encodeURIComponent(version)}`,
  );
  const v = versions.data[0];
  if (!v) throw new Error(`バージョン ${version} が見つかりません`);
  const locs = await api('GET', `/v1/appStoreVersions/${v.id}/appStoreVersionLocalizations`);
  const loc = locs.data.find((l) => l.attributes.locale === locale);
  if (!loc && !create) throw new Error(`ローカライズ ${locale} が見つかりません（作るときは config に "create": true）`);
  return { versionId: v.id, state: v.attributes.appStoreState, loc: loc ?? null };
}

async function runText(config, ctx) {
  const attrs = config.attributes ?? {};
  for (const key of Object.keys(attrs)) {
    if (!TEXT_KEYS.has(key)) throw new Error(`未対応の項目: ${key}`);
  }
  const editable = EDITABLE_STATES.has(ctx.state);
  if (config.appInfo) await runAppInfo(config);
  if (config.reviewNotes !== undefined) await runReviewNotes(config, ctx, editable);
  // appInfo のローカライズを作ると、Apple が版のローカライズも空で作ることがあるので読み直す
  if (!ctx.loc && config.appInfo && !dryRun) {
    ctx.loc = (await findLocalization(config.version, config.locale, true)).loc;
  }
  if (!ctx.loc) {
    if (!editable) throw new Error(`${config.version} は ${ctx.state} のためローカライズを追加できません`);
    console.log(`- ${config.locale} のローカライズを新しく作成: ${Object.keys(attrs).join(', ')}`);
    if (dryRun) return console.log('(dry-run: 書き込みはしていません)');
    const res = await api('POST', '/v1/appStoreVersionLocalizations', {
      data: {
        type: 'appStoreVersionLocalizations',
        attributes: { locale: config.locale, ...attrs },
        relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: ctx.versionId } } },
      },
    });
    for (const [k, v] of Object.entries(attrs)) {
      if (res.data.attributes[k] !== v) throw new Error(`${k} が反映されていません`);
    }
    console.log('作成して読み直しで一致を確認しました');
    return;
  }
  const changes = Object.entries(attrs).filter(([k, v]) => ctx.loc.attributes[k] !== v);
  for (const [k] of changes) {
    if (!editable && k !== 'promotionalText') {
      throw new Error(`${config.version} は ${ctx.state} のため ${k} は変更できません（未提出の版だけ書き込めます）`);
    }
  }
  if (changes.length === 0) {
    console.log('変更なし');
    return;
  }
  for (const [k, v] of changes) {
    const before = ctx.loc.attributes[k] ?? '(空)';
    console.log(`- ${k}: ${String(before).length}字 → ${String(v).length}字`);
  }
  if (dryRun) return console.log('(dry-run: 書き込みはしていません)');
  const res = await api('PATCH', `/v1/appStoreVersionLocalizations/${ctx.loc.id}`, {
    data: { type: 'appStoreVersionLocalizations', id: ctx.loc.id, attributes: Object.fromEntries(changes) },
  });
  for (const [k, v] of changes) {
    if (res.data.attributes[k] !== v) throw new Error(`${k} が反映されていません`);
  }
  console.log('反映して読み直しで一致を確認しました');
}

// App Review に関する情報の「メモ」は版ごとの appStoreReviewDetail にある
async function runReviewNotes(config, ctx, editable) {
  if (!editable) throw new Error(`${config.version} は ${ctx.state} のため審査メモは変更できません`);
  const detail = await api('GET', `/v1/appStoreVersions/${ctx.versionId}/appStoreReviewDetail`);
  if (!detail.data) throw new Error('審査用の連絡先情報がまだありません（App Store Connect で一度保存してください）');
  const before = detail.data.attributes.notes ?? '';
  if (before === config.reviewNotes) return console.log('- reviewNotes: 変更なし');
  console.log(`- reviewNotes: ${before.length}字 → ${config.reviewNotes.length}字`);
  if (dryRun) return;
  const res = await api('PATCH', `/v1/appStoreReviewDetails/${detail.data.id}`, {
    data: { type: 'appStoreReviewDetails', id: detail.data.id, attributes: { notes: config.reviewNotes } },
  });
  if (res.data.attributes.notes !== config.reviewNotes) throw new Error('reviewNotes が反映されていません');
  console.log('- reviewNotes: 反映して読み直しで一致を確認しました');
}

// 名前・サブタイトルは版ではなく appInfo 側にある。書き込めるのは提出準備中の appInfo だけ
async function runAppInfo(config) {
  const attrs = config.appInfo;
  for (const key of Object.keys(attrs)) {
    if (!APP_INFO_KEYS.has(key)) throw new Error(`appInfo の未対応の項目: ${key}`);
  }
  if (attrs.name && [...attrs.name].length > 30) throw new Error('name は30字以内です');
  if (attrs.subtitle && [...attrs.subtitle].length > 30) throw new Error('subtitle は30字以内です');
  const infos = await api('GET', `/v1/apps/${process.env.ASC_APP_ID}/appInfos`);
  const info = infos.data.find((i) => EDITABLE_STATES.has(i.attributes.state ?? i.attributes.appStoreState));
  if (!info) throw new Error('提出準備中の appInfo がありません（先に新しい版を作ってください）');
  const locs = await api('GET', `/v1/appInfos/${info.id}/appInfoLocalizations`);
  const loc = locs.data.find((l) => l.attributes.locale === (config.locale ?? 'ja'));
  if (!loc) {
    if (!config.create) throw new Error(`appInfo のローカライズ ${config.locale} が見つかりません（作るときは "create": true）`);
    console.log(`- appInfo: ${config.locale} を新しく作成: ${Object.keys(attrs).join(', ')}`);
    if (dryRun) return;
    const res = await api('POST', '/v1/appInfoLocalizations', {
      data: {
        type: 'appInfoLocalizations',
        attributes: { locale: config.locale, ...attrs },
        relationships: { appInfo: { data: { type: 'appInfos', id: info.id } } },
      },
    });
    for (const [k, v] of Object.entries(attrs)) {
      if (res.data.attributes[k] !== v) throw new Error(`appInfo の ${k} が反映されていません`);
    }
    return;
  }
  const changes = Object.entries(attrs).filter(([k, v]) => loc.attributes[k] !== v);
  for (const [k, v] of changes) console.log(`- appInfo.${k}: ${loc.attributes[k] ?? '(空)'} → ${v}`);
  if (changes.length === 0 || dryRun) return;
  const res = await api('PATCH', `/v1/appInfoLocalizations/${loc.id}`, {
    data: { type: 'appInfoLocalizations', id: loc.id, attributes: Object.fromEntries(changes) },
  });
  for (const [k, v] of changes) {
    if (res.data.attributes[k] !== v) throw new Error(`appInfo の ${k} が反映されていません`);
  }
}

async function uploadScreenshot(setId, file) {
  const buf = readFileSync(file);
  const created = await api('POST', '/v1/appScreenshots', {
    data: {
      type: 'appScreenshots',
      attributes: { fileName: basename(file), fileSize: statSync(file).size },
      relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: setId } } },
    },
  });
  const shot = created.data;
  for (const op of shot.attributes.uploadOperations) {
    const headers = Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value]));
    const res = await fetch(op.url, { method: op.method, headers, body: buf.subarray(op.offset, op.offset + op.length) });
    if (!res.ok) throw new Error(`アップロード失敗 ${basename(file)}: ${res.status}`);
  }
  await api('PATCH', `/v1/appScreenshots/${shot.id}`, {
    data: {
      type: 'appScreenshots',
      id: shot.id,
      attributes: { uploaded: true, sourceFileChecksum: createHash('md5').update(buf).digest('hex') },
    },
  });
  return shot.id;
}

async function runScreenshots(config, ctx) {
  if (!EDITABLE_STATES.has(ctx.state)) {
    throw new Error(`${config.version} は ${ctx.state} のためスクショは変更できません`);
  }
  const { displayType, files } = config.screenshots ?? {};
  if (!displayType || !Array.isArray(files) || files.length === 0) throw new Error('screenshots.displayType と files が必要です');
  for (const f of files) statSync(f);

  const sets = await api('GET', `/v1/appStoreVersionLocalizations/${ctx.loc.id}/appScreenshotSets`);
  let set = sets.data.find((s) => s.attributes.screenshotDisplayType === displayType);
  const existing = set ? (await api('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots`)).data : [];
  console.log(`${displayType}: 現在 ${existing.length}枚 → 新しく ${files.length}枚に置き換え`);
  files.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  if (dryRun) return console.log('(dry-run: 書き込みはしていません)');

  if (!set) {
    set = (
      await api('POST', '/v1/appScreenshotSets', {
        data: {
          type: 'appScreenshotSets',
          attributes: { screenshotDisplayType: displayType },
          relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: ctx.loc.id } } },
        },
      })
    ).data;
  }
  // 先に新しい画像を上げ切ってから古いものを消す（途中で失敗してもセットが空にならないように）。
  // やり直し時は、処理済みの同名ファイルを使い回して二重に上げない
  const reusable = new Map(
    existing
      .filter((s) => s.attributes.assetDeliveryState?.state === 'COMPLETE')
      .map((s) => [s.attributes.fileName, s.id]),
  );
  const newIds = [];
  for (const f of files) {
    const reuseId = reusable.get(basename(f));
    if (reuseId) {
      reusable.delete(basename(f));
      newIds.push(reuseId);
    } else {
      newIds.push(await uploadScreenshot(set.id, f));
    }
  }
  for (const old of existing) {
    if (!newIds.includes(old.id)) await api('DELETE', `/v1/appScreenshots/${old.id}`);
  }
  await api('PATCH', `/v1/appScreenshotSets/${set.id}/relationships/appScreenshots`, {
    data: newIds.map((id) => ({ type: 'appScreenshots', id })),
  });

  // 処理完了（assetDeliveryState）を待って確認
  for (let i = 0; i < 20; i++) {
    const now = (await api('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots`)).data;
    const states = now.map((s) => s.attributes.assetDeliveryState?.state);
    if (states.every((s) => s === 'COMPLETE')) {
      console.log(`反映完了: ${now.map((s) => s.attributes.fileName).join(' / ')}`);
      return;
    }
    if (states.some((s) => s === 'FAILED')) throw new Error(`処理に失敗した画像があります: ${JSON.stringify(states)}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log('アップロード済み（Apple 側の処理はまだ続いています）');
}

loadEnv();
const config = JSON.parse(readFileSync(resolve(configPath), 'utf8'));
const ctx = await findLocalization(config.version, config.locale ?? 'ja', mode === 'text' && config.create);
console.log(`対象: ${config.version}（${ctx.state}）/ ${config.locale ?? 'ja'}${ctx.loc ? '' : '（未作成）'}`);
if (mode === 'text') await runText(config, ctx);
else await runScreenshots(config, ctx);
