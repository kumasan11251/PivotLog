#!/usr/bin/env node

import { createPrivateKey, sign } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const TOKEN_URL = 'https://appleid.apple.com/auth/oauth2/token';
const API_BASE_URL = 'https://api.searchads.apple.com/api/v5';

function usage() {
  console.log(`
Apple Ads (Campaign Management API v5) report

Usage:
  node scripts/apple-ads-report.mjs --start 2026-09-27 --end 2026-10-10
  node scripts/apple-ads-report.mjs --start 2026-09-27 --end 2026-10-10 --daily

Required environment variables:
  APPLE_ADS_CLIENT_ID
  APPLE_ADS_TEAM_ID
  APPLE_ADS_KEY_ID
  APPLE_ADS_PRIVATE_KEY_PATH
  APPLE_ADS_ORG_ID           Optional. Defaults to the first org returned by /acls.

Options:
  --start <YYYY-MM-DD>   Start date, inclusive (org time zone).
  --end <YYYY-MM-DD>     End date, inclusive.
  --daily                Also print campaign totals per day.
  --output <dir>         Directory for raw JSON. Default: tmp/apple-ads-report-<end>
  --help                 Show this help.
`);
}

function parseArgs(argv) {
  const args = { daily: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help') args.help = true;
    else if (arg === '--daily') args.daily = true;
    else if (arg === '--start') args.start = argv[++i];
    else if (arg === '--end') args.end = argv[++i];
    else if (arg === '--output') args.output = argv[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  return args;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

// クライアントシークレットは ES256 の JWT（署名は DER ではなく r||s 形式）
async function createClientSecret() {
  const clientId = requireEnv('APPLE_ADS_CLIENT_ID');
  const teamId = requireEnv('APPLE_ADS_TEAM_ID');
  const keyId = requireEnv('APPLE_ADS_KEY_ID');
  const keyPem = await readFile(requireEnv('APPLE_ADS_PRIVATE_KEY_PATH'), 'utf8');

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const payload = base64url(JSON.stringify({
    sub: clientId,
    iss: teamId,
    aud: 'https://appleid.apple.com',
    iat: now,
    exp: now + 60 * 60,
  }));
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), {
    key: createPrivateKey(keyPem),
    dsaEncoding: 'ieee-p1363',
  });
  return { clientId, secret: `${header}.${payload}.${base64url(signature)}` };
}

async function fetchAccessToken() {
  const { clientId, secret } = await createClientSecret();
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: secret,
      scope: 'searchadsorg',
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`Token request failed (${response.status}): ${JSON.stringify(body)}`);
  return body.access_token;
}

async function api(token, orgId, method, path, body) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (orgId) headers['X-AP-Context'] = `orgId=${orgId}`;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(json)}`);
  return json;
}

function reportBody(start, end, { granularity, withNoMetrics = true } = {}) {
  return {
    startTime: start,
    endTime: end,
    timeZone: 'ORTZ',
    ...(granularity ? { granularity } : {}),
    selector: {
      orderBy: [{ field: 'impressions', sortOrder: 'DESCENDING' }],
      pagination: { offset: 0, limit: 1000 },
    },
    returnRowTotals: !granularity,
    returnGrandTotals: !granularity,
    returnRecordsWithNoMetrics: withNoMetrics,
  };
}

function metrics(total = {}) {
  const installs = total.totalInstalls ?? total.tapInstalls ?? total.installs ?? 0;
  const spend = Number(total.localSpend?.amount ?? 0);
  return {
    impressions: total.impressions ?? 0,
    taps: total.taps ?? 0,
    installs,
    spend,
    cpt: total.taps ? Math.round(spend / total.taps) : '-',
    cpa: installs ? Math.round(spend / installs) : '-',
  };
}

function printTable(title, rows) {
  console.log(`\n## ${title}`);
  if (rows.length === 0) {
    console.log('(データなし)');
    return;
  }
  console.log('| 名前 | 表示 | タップ | インストール | 費用(円) | CPT | CPA |');
  console.log('|---|---|---|---|---|---|---|');
  for (const { name, m } of rows) {
    console.log(`| ${name} | ${m.impressions} | ${m.taps} | ${m.installs} | ${m.spend} | ${m.cpt} | ${m.cpa} |`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.start || !args.end) {
    usage();
    process.exit(args.help ? 0 : 1);
  }
  const outputDir = resolve(args.output ?? `tmp/apple-ads-report-${args.end}`);
  await mkdir(outputDir, { recursive: true });

  const token = await fetchAccessToken();
  let orgId = process.env.APPLE_ADS_ORG_ID;
  if (!orgId) {
    const acls = await api(token, null, 'GET', '/acls');
    orgId = String(acls.data?.[0]?.orgId ?? '');
    console.log(`orgId: ${orgId}（${acls.data?.[0]?.orgName ?? ''}）`);
  }

  const campaignReport = await api(token, orgId, 'POST', '/reports/campaigns', reportBody(args.start, args.end));
  await writeFile(`${outputDir}/campaigns.json`, JSON.stringify(campaignReport, null, 2));
  const campaignRows = campaignReport.data?.reportingDataResponse?.row ?? [];
  printTable(`キャンペーン（${args.start}〜${args.end}）`, campaignRows.map((row) => ({
    name: `${row.metadata.campaignName}（${row.metadata.displayStatus ?? row.metadata.campaignStatus}）`,
    m: metrics(row.total),
  })));
  const grand = campaignReport.data?.reportingDataResponse?.grandTotals?.total;
  if (grand) printTable('合計', [{ name: '全キャンペーン', m: metrics(grand) }]);

  if (args.daily) {
    const daily = await api(token, orgId, 'POST', '/reports/campaigns', reportBody(args.start, args.end, { granularity: 'DAILY' }));
    await writeFile(`${outputDir}/campaigns-daily.json`, JSON.stringify(daily, null, 2));
    const byDate = new Map();
    for (const row of daily.data?.reportingDataResponse?.row ?? []) {
      for (const day of row.granularity ?? []) {
        const m = metrics(day);
        const acc = byDate.get(day.date) ?? { impressions: 0, taps: 0, installs: 0, spend: 0 };
        acc.impressions += m.impressions;
        acc.taps += m.taps;
        acc.installs += m.installs;
        acc.spend += m.spend;
        byDate.set(day.date, acc);
      }
    }
    printTable('日別（全キャンペーン）', [...byDate.entries()].sort().map(([date, acc]) => ({
      name: date,
      m: { ...acc, cpt: acc.taps ? Math.round(acc.spend / acc.taps) : '-', cpa: acc.installs ? Math.round(acc.spend / acc.installs) : '-' },
    })));
  }

  for (const row of campaignRows) {
    const { campaignId, campaignName } = row.metadata;
    const keywords = await api(token, orgId, 'POST', `/reports/campaigns/${campaignId}/keywords`, reportBody(args.start, args.end));
    await writeFile(`${outputDir}/keywords-${campaignId}.json`, JSON.stringify(keywords, null, 2));
    printTable(`キーワード：${campaignName}`, (keywords.data?.reportingDataResponse?.row ?? []).map((k) => ({
      name: `${k.metadata.keyword}（${k.metadata.matchType}・上限${k.metadata.bidAmount?.amount ?? '-'}円）`,
      m: metrics(k.total),
    })));

    // 検索語レポートは指標のない行を返せない
    const terms = await api(token, orgId, 'POST', `/reports/campaigns/${campaignId}/searchterms`, reportBody(args.start, args.end, { withNoMetrics: false }));
    await writeFile(`${outputDir}/searchterms-${campaignId}.json`, JSON.stringify(terms, null, 2));
    printTable(`検索語：${campaignName}`, (terms.data?.reportingDataResponse?.row ?? []).map((t) => ({
      name: `${t.metadata.searchTermText ?? '（少数のため非表示）'} ← ${t.metadata.keyword ?? '検索マッチ'}`,
      m: metrics(t.total),
    })));
  }

  console.log(`\nRaw JSON: ${outputDir}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
