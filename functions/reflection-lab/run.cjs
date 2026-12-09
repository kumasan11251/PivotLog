#!/usr/bin/env node
/**
 * AIリフレクションの実験台（本番と同じプロンプト・同じ generateJson() で生成して見比べる）
 *
 * 使い方（functions/ で）:
 *   npm run build && node reflection-lab/run.cjs
 *   node reflection-lab/run.cjs --case grief,shallow --runs 2
 *   node reflection-lab/run.cjs --model claude-sonnet-5-5,claude-opus-5-5
 *   node reflection-lab/run.cjs --effort medium
 *   node reflection-lab/run.cjs --system reflection-lab/prompts/v3.txt --label v3
 *
 * - キーは functions/.secret.local の ANTHROPIC_API_KEY / GEMINI_API_KEY を読む（環境変数があればそちら優先）
 * - 結果は reflection-lab/out/ に Markdown（読む用）と JSON（比較用）で保存する
 * - Firestore は読まない（直近日記は cases.json の recentEntries だけを使う）
 * - cases.json は公開リポジトリに載せない（.gitignore）。手元で用意する
 */

const fs = require('fs');
const path = require('path');

const LAB_DIR = __dirname;
const FUNCTIONS_DIR = path.join(LAB_DIR, '..');

// ---- 引数 ----
const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const models = getArg('model', 'claude-sonnet-5-5').split(',');
const caseFilter = getArg('case', '');
const runs = Number(getArg('runs', '1'));
const effort = getArg('effort', 'low');
const systemFile = getArg('system', '');
const casesFile = getArg('cases', path.join(LAB_DIR, 'cases.json'));
const label = getArg('label', systemFile ? path.basename(systemFile, path.extname(systemFile)) : 'prod');

// ---- キー ----
const readSecrets = () => {
  const file = path.join(FUNCTIONS_DIR, '.secret.local');
  const secrets = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (match) secrets[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
  return secrets;
};
const secrets = readSecrets();
const apiKeys = {
  claude: process.env.ANTHROPIC_API_KEY || secrets.ANTHROPIC_API_KEY || '',
  gemini: process.env.GEMINI_API_KEY || secrets.GEMINI_API_KEY || '',
};

// ---- 本番コード（ビルド済み） ----
// index.js は読み込み時に firebase-admin を初期化するが、Firestore には触らないので認証情報は不要
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'reflection-lab';
const lib = require(path.join(FUNCTIONS_DIR, 'lib', 'index.js'));
const { generateJson } = require(path.join(FUNCTIONS_DIR, 'lib', 'llm.js'));

const systemPrompt = systemFile
  ? fs.readFileSync(path.resolve(systemFile), 'utf8')
  : lib.REFLECTION_SYSTEM_PROMPT_V2;

// ---- 料金（USD / 100万トークン）。概算表示用 ----
const PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const estimateCost = (model, usage) => {
  const price = Object.entries(PRICES).find(([key]) => model.startsWith(key))?.[1];
  if (!price || !usage) return undefined;
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite) /
    1_000_000
  );
};

// generateJson のログから usage を拾い、それ以外のログは黙らせる
// 並列で呼ぶため、console の差し替えは一度だけにして AsyncLocalStorage で呼び出しごとに振り分ける
const { AsyncLocalStorage } = require('async_hooks');
const quietStore = new AsyncLocalStorage();
const originalLog = console.log;
const originalWarn = console.warn;
const routeLog = (fallback) => (...items) => {
  const store = quietStore.getStore();
  if (!store) return fallback(...items);
  const match = items.map(String).join(' ').match(/Claude usage: (\{.*\})/);
  if (match) store.usage = JSON.parse(match[1]);
};
console.log = routeLog(originalLog);
console.warn = routeLog(originalWarn);
const runQuietly = async (fn) => {
  const store = {};
  const value = await quietStore.run(store, fn);
  return { value, usage: store.usage };
};

const len = (text) => (text ? [...text].length : 0);

const generateOnce = async (testCase, model) => {
  const userPrompt = lib.generateUserPrompt(
    { ...testCase, remainingDays: testCase.remainingYears * 365 },
    (testCase.recentEntries ?? []).slice().sort((a, b) => a.date.localeCompare(b.date)),
    testCase.diaryDate,
  );
  const started = Date.now();
  const { value: generated, usage } = await runQuietly(() =>
    generateJson({
      label: 'reflection-lab',
      systemPrompt,
      userPrompt,
      schema: lib.REFLECTION_V2_RESPONSE_SCHEMA,
      temperature: 0.7,
      maxOutputTokens: 4096,
      timeoutMs: 60_000,
      apiKeys,
      modelOverride: model,
      geminiModel: 'gemini-3.7-flash',
      geminiPromptMode: 'system-with-fallback',
      claudeEffort: effort,
    }),
  );
  const ms = Date.now() - started;
  const raw = generated.content ? JSON.parse(generated.content) : undefined;
  const { value: parsed } = await runQuietly(async () =>
    generated.content ? lib.parseAIResponseV2(generated.content) : undefined,
  );
  return {
    model: generated.modelVersion,
    finishReason: generated.finishReason,
    ms,
    usage,
    cost: estimateCost(model, usage),
    raw,
    parsed,
    userPrompt,
  };
};

const formatResult = (result, runIndex) => {
  const lines = [];
  const head = `#### ${result.model}${runs > 1 ? `（${runIndex + 1}回目）` : ''}`;
  const meta = [
    `${(result.ms / 1000).toFixed(1)}秒`,
    result.finishReason,
    result.usage ? `出力${result.usage.output_tokens}tok` : null,
    result.cost !== undefined ? `約$${result.cost.toFixed(4)}` : null,
  ]
    .filter(Boolean)
    .join(' / ');
  lines.push(head, `_${meta}_`, '');
  if (!result.raw) {
    lines.push('（生成なし）', '');
    return lines.join('\n');
  }
  if (result.raw.receive !== undefined) {
    const { receive, clue, question } = result.raw;
    const parts = [`受け止め${len(receive)}字`, clue ? `手がかり${len(clue)}字` : null, question ? `問い${len(question)}字` : null].filter(Boolean);
    const shown = result.parsed?.understanding ?? '';
    lines.push(`**表示される文章**（${len(shown.replace(/\n/g, ''))}字：${parts.join('＋')}）`, '');
    shown.split('\n').forEach((line) => lines.push(`> ${line}`));
    lines.push('');
    return lines.join('\n');
  }
  const { understanding, perspective, insight, experiments } = result.raw;
  lines.push(`**今日のあなたへ**（${len(understanding)}字）`, '', `> ${understanding}`, '');
  if (perspective) lines.push(`**人生という視点で**（${len(perspective)}字）`, '', `> ${perspective}`, '');
  if (insight) lines.push(`**今日の気づき**（${len(insight)}字）`, '', `> ${insight}`, '');
  if (Array.isArray(experiments) && experiments.length > 0) {
    lines.push(`**明日、試してみるなら**（${experiments.length}件）`, '');
    experiments.forEach((item, index) => lines.push(`${index + 1}. ${item}（${len(item)}字）`));
    lines.push('');
  }
  return lines.join('\n');
};

const main = async () => {
  for (const model of models) {
    const needs = model.startsWith('claude-') ? 'claude' : 'gemini';
    if (!apiKeys[needs]) {
      console.error(`${model} を使うキーがありません（.secret.local に ${needs === 'claude' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY'} を）`);
      process.exit(1);
    }
  }

  const allCases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
  const cases = caseFilter ? allCases.filter((c) => caseFilter.split(',').includes(c.id)) : allCases;
  if (cases.length === 0) {
    console.error('該当するケースがありません');
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const outBase = path.join(LAB_DIR, 'out', `${stamp}-${label}`);
  const md = [
    `# リフレクション実験 ${stamp}（${label}）`,
    '',
    `- モデル: ${models.join(', ')} / effort: ${effort} / 各${runs}回`,
    `- システムプロンプト: ${systemFile || '本番（REFLECTION_SYSTEM_PROMPT_V2）'}`,
    '',
  ];
  const json = [];
  let totalCost = 0;

  for (const testCase of cases) {
    md.push(`## ${testCase.id}`, '', `_${testCase.note ?? ''}_`, '');
    md.push(`- 良かった: ${testCase.goodTime || '（なし）'}`);
    md.push(`- 後悔: ${testCase.wastedTime || '（なし）'}`);
    md.push(`- 明日: ${testCase.tomorrow || '（なし）'}`);
    if (testCase.previousFocus) md.push(`- 昨日の言葉: 「${testCase.previousFocus.text}」→ ${testCase.previousFocus.result}`);
    if (testCase.recentEntries?.length) md.push(`- 直近の日記: ${testCase.recentEntries.length}日分`);
    md.push('');

    // ケース内はモデル・回数を並列で投げる
    const jobs = models.flatMap((model) => Array.from({ length: runs }, (_, run) => ({ model, run })));
    const results = await Promise.all(
      jobs.map(async ({ model, run }) => {
        try {
          return { model, run, result: await generateOnce(testCase, model) };
        } catch (error) {
          return { model, run, error: error instanceof Error ? error.message : String(error) };
        }
      }),
    );
    for (const { model, run, result, error } of results) {
      if (error) {
        md.push(`#### ${model}`, '', `エラー: ${error}`, '');
        console.log(`✗ ${testCase.id} / ${model}: ${error}`);
        continue;
      }
      totalCost += result.cost ?? 0;
      md.push(formatResult(result, run));
      json.push({ case: testCase.id, run, ...result, userPrompt: undefined });
      console.log(`✓ ${testCase.id} / ${result.model} (${(result.ms / 1000).toFixed(1)}s)`);
    }
    md.push('---', '');
  }

  md.push(`合計の概算: 約$${totalCost.toFixed(3)}`);
  fs.writeFileSync(`${outBase}.md`, md.join('\n'));
  fs.writeFileSync(`${outBase}.json`, JSON.stringify(json, null, 2));
  console.log(`\n保存: ${outBase}.md`);
  console.log(`合計の概算: 約$${totalCost.toFixed(3)}`);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
