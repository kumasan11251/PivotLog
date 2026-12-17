#!/usr/bin/env node
/**
 * GA4 Data API でペイウォールのファネルを取得する
 *
 *   set -a && . ./.env.google-play.local && set +a
 *   node scripts/ga4-paywall-funnel.mjs [--start 2026-07-25] [--end today] [--property 514742172]
 *
 * 認証は Google Play レポート用と同じサービスアカウント JSON を使う。
 * 前提: (1) Firebase プロジェクトで Google Analytics Data API が有効
 *       (2) GA4 プロパティにサービスアカウントが「閲覧者」として追加済み
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createPrivateKey, createSign } from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const DEFAULT_PROPERTY = '514742172';

const FUNNEL_EVENTS = [
  'welcome_offer_started',
  'welcome_offer_card_viewed',
  'welcome_offer_card_tapped',
  'welcome_offer_auto_opened',
  'welcome_offer_monthly_link_tapped',
  'ai_limit_reached',
  'notes_limit_reached',
  'note_created',
  'insight_teaser_viewed',
  'paywall_viewed',
  'paywall_plans_shown',
  'paywall_offerings_failed',
  'trial_eligibility_checked',
  'purchase_started',
  'purchase_completed',
  'purchase_cancelled',
  'purchase_failed',
  'purchase_pending',
];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function readServiceAccount() {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY;
  if (raw) return JSON.parse(raw);
  const keyPath = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_KEY_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!keyPath) throw new Error('Missing GOOGLE_PLAY_SERVICE_ACCOUNT_KEY_PATH or GOOGLE_APPLICATION_CREDENTIALS.');
  return JSON.parse(await readFile(resolve(keyPath), 'utf8'));
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlJson = (v) => b64url(Buffer.from(JSON.stringify(v)));

async function createAccessToken(sa) {
  const iat = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: sa.private_key_id };
  const payload = { iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 };
  const input = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const sig = createSign('RSA-SHA256').update(input).end().sign(createPrivateKey(sa.private_key));
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${input}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`token request failed: ${res.status}\n${await res.text()}`);
  return (await res.json()).access_token;
}

async function runReport(token, property, body) {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`runReport failed: ${res.status}\n${text}`);
  return JSON.parse(text);
}

function rowsToTable(report, dims) {
  const out = [];
  for (const row of report.rows ?? []) {
    const rec = {};
    dims.forEach((d, i) => { rec[d] = row.dimensionValues[i].value; });
    rec.eventCount = Number(row.metricValues[0].value);
    rec.totalUsers = Number(row.metricValues[1].value);
    out.push(rec);
  }
  return out;
}

async function main() {
  const property = arg('property', DEFAULT_PROPERTY);
  const startDate = arg('start', '2026-08-01'); // Analytics入りビルドの一般ユーザー流通後。7月は開発者テストが混ざる
  const endDate = arg('end', 'today');
  const sa = await readServiceAccount();
  console.log(`service account: ${sa.client_email}`);
  console.log(`property: ${property}  range: ${startDate} 〜 ${endDate}\n`);
  const token = await createAccessToken(sa);

  const metrics = [{ name: 'eventCount' }, { name: 'totalUsers' }];
  const dateRanges = [{ startDate, endDate }];

  // 1. ファネル全体（イベント名 × プラットフォーム）
  const overall = await runReport(token, property, {
    dateRanges,
    dimensions: [{ name: 'eventName' }, { name: 'platform' }],
    metrics,
    dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: FUNNEL_EVENTS } } },
  });
  console.log('## ファネル（イベント × OS）');
  console.table(rowsToTable(overall, ['eventName', 'platform']));

  // 2. paywall_viewed の source 内訳
  const bySource = await runReport(token, property, {
    dateRanges,
    dimensions: [{ name: 'eventName' }, { name: 'customEvent:source' }],
    metrics,
    dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { value: 'paywall_viewed' } } },
  }).catch((e) => ({ error: e.message }));
  console.log('## paywall_viewed の source 内訳（カスタムディメンション未登録なら (not set) になる）');
  if (bySource.error) console.log(bySource.error); else console.table(rowsToTable(bySource, ['eventName', 'source']));

  // 3. purchase_* の plan 内訳
  const byPlan = await runReport(token, property, {
    dateRanges,
    dimensions: [{ name: 'eventName' }, { name: 'customEvent:plan' }],
    metrics,
    dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ['purchase_started', 'purchase_completed', 'purchase_cancelled', 'purchase_failed', 'purchase_pending', 'trial_eligibility_checked'] } } },
  }).catch((e) => ({ error: e.message }));
  console.log('## purchase_* / trial_eligibility_checked の plan 内訳');
  if (byPlan.error) console.log(byPlan.error); else console.table(rowsToTable(byPlan, ['eventName', 'plan']));

  // 4. 月別 × OS の分母つきファネル（first_open / diary_saved / ai_reflection_requested も並べる）
  const monthlyByOs = await runReport(token, property, {
    dateRanges,
    dimensions: [{ name: 'yearMonth' }, { name: 'platform' }, { name: 'eventName' }],
    metrics,
    dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ['first_open', 'diary_saved', 'ai_reflection_requested', ...FUNNEL_EVENTS] } } },
    orderBys: [{ dimension: { dimensionName: 'yearMonth' } }, { dimension: { dimensionName: 'platform' } }],
  });
  console.log('## 月別 × OS（分母つき。7月分は開発者の動作確認・サンドボックス購入が混ざるので除いて読む）');
  console.table(rowsToTable(monthlyByOs, ['yearMonth', 'platform', 'eventName']));

  // 5. 月別の paywall_viewed / purchase_completed
  const monthly = await runReport(token, property, {
    dateRanges,
    dimensions: [{ name: 'yearMonth' }, { name: 'eventName' }],
    metrics,
    dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: ['paywall_viewed', 'purchase_started', 'purchase_completed'] } } },
    orderBys: [{ dimension: { dimensionName: 'yearMonth' } }],
  });
  console.log('## 月別');
  console.table(rowsToTable(monthly, ['yearMonth', 'eventName']));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
