/**
 * LLM 呼び出しの共通層（Gemini / Claude の切り替え）
 *
 * - どちらを使うかは環境変数 AI_PROVIDER で決める（'claude' のときだけ Claude、それ以外は Gemini）。
 *   アプリの AI 同意文・プライバシーポリシー・ストア申告が「Google Gemini」のうちは Gemini のまま動かし、
 *   表記を直したアプリの公開と同時に functions/.env の AI_PROVIDER=claude で切り替える（2026-12-02 決定）。
 * - 呼び出し側には Gemini と同じ意味の finishReason（STOP / MAX_TOKENS / SAFETY / BLOCKED）を返し、
 *   既存のリトライ・エラー処理をそのまま使えるようにしている。
 */

import Anthropic from '@anthropic-ai/sdk';
import { HttpsError } from 'firebase-functions/v2/https';

export type LlmProvider = 'gemini' | 'claude';

/** Claude で使うモデル（日本語の共感文の品質で選定。2026-12-02） */
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';

/** 環境変数から使うプロバイダーを決める（既定は Gemini） */
export const getLlmProvider = (): LlmProvider =>
  process.env.AI_PROVIDER === 'claude' ? 'claude' : 'gemini';

/**
 * Gemini 共通の安全性設定（Claude には相当する設定がないため Gemini のときだけ使う）
 */
const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
];

/**
 * Gemini 3.x 系の思考（thinking）設定
 * 3.x Flash は既定で thinking が "medium" で有効になり、思考トークンは出力トークンとして課金され、
 * maxOutputTokens の枠も消費する。共感文の生成には "low" で十分なため明示的に下げる。
 * 2.5 系は thinkingLevel 非対応（thinkingBudget 方式）のため付与しない。
 */
const getGeminiThinkingConfig = (model: string): { thinkingConfig?: { thinkingLevel: 'low' } } =>
  model.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: 'low' } } : {};

/**
 * 候補（candidate）から思考パート（thought: true）を除いた最初のテキストを取り出す
 */
const extractGeminiAnswerText = (
  candidate: { content?: { parts?: Array<{ text?: string; thought?: boolean }> } } | undefined,
): string | undefined => {
  const parts = candidate?.content?.parts;
  return parts?.find((p) => !p.thought && typeof p.text === 'string')?.text ?? parts?.[0]?.text;
};

/**
 * 課金停止（402: Gemini の前払いクレジット枯渇 / Claude の billing_error）はリトライしても回復しないため即座に打ち切る
 * 利用回数は記録しない（生成成功時のみ記録）
 */
const throwAiServiceUnavailable = (provider: LlmProvider): never => {
  console.error(
    provider === 'gemini'
      ? '[Gemini] 402 Payment Required: 前払いクレジットが枯渇しています（AI Studio の「お支払い」で購入）'
      : '[Claude] 402 billing_error: クレジット残高または支払い設定を確認してください（Claude Console の Billing）',
  );
  throw new HttpsError('unavailable', 'ただいまAI機能をご利用いただけません。時間をおいてもう一度お試しください。', {
    code: 'AI_SERVICE_UNAVAILABLE',
    retryable: true,
  });
};

/**
 * Gemini 形式（OpenAPI サブセット）のスキーマを Claude の structured outputs 用 JSON Schema に変換する
 * - オブジェクトには additionalProperties: false が必須
 * - Gemini 専用の propertyOrdering、Claude が対応しない配列・文字列・数値の制約は外す
 *   （maxItems などの上限はプロンプトの指示と呼び出し側のパース処理で担保する）
 */
const UNSUPPORTED_SCHEMA_KEYS = new Set([
  'propertyOrdering',
  'maxItems',
  'minItems',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'multipleOf',
  'nullable',
]);

export const toClaudeJsonSchema = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(toClaudeJsonSchema);
  }
  if (!schema || typeof schema !== 'object') {
    return schema;
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object') {
      result.properties = Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([name, sub]) => [name, toClaudeJsonSchema(sub)]),
      );
    } else if (key === 'items') {
      result.items = toClaudeJsonSchema(value);
    } else {
      result[key] = value;
    }
  }
  if (result.type === 'object') {
    result.additionalProperties = false;
  }
  return result;
};

export interface GenerateJsonOptions {
  /** ログの接頭辞（例: 'generateReflection'） */
  label: string;
  systemPrompt: string;
  userPrompt: string;
  /** Gemini 形式のレスポンススキーマ（Claude 用には自動変換する） */
  schema: Record<string, unknown>;
  /** Gemini の maxOutputTokens（Claude は思考分を見込んで別に確保する） */
  maxOutputTokens: number;
  /** Gemini の temperature（Claude Sonnet 5.5 は既定値以外を受け付けないため使わない） */
  temperature: number;
  /** Claude 呼び出しのタイムアウト（ミリ秒）。関数の timeoutSeconds より短くする */
  timeoutMs: number;
  apiKeys: { gemini: string; claude: string };
  /** 使うモデルの上書き（エミュレーターでの比較用）。'claude-' で始まれば Claude、'gemini-' なら Gemini */
  modelOverride?: string;
  /** Claude の effort（既定 'low'。reflection-lab での比較用） */
  claudeEffort?: 'low' | 'medium' | 'high';
  /** 既定の Gemini モデル */
  geminiModel: string;
  /**
   * Gemini のプロンプトの渡し方
   * - 'system-with-fallback': systemInstruction で送り、失敗したら連結方式で再送（リフレクション）
   * - 'combined': system と user を連結して1つのメッセージで送る（インサイト系）
   */
  geminiPromptMode: 'system-with-fallback' | 'combined';
}

export interface GenerateJsonResult {
  /** 生成された JSON 文字列（思考部分を除く） */
  content?: string;
  /**
   * Gemini と同じ意味の終了理由
   * - STOP: 正常終了 / MAX_TOKENS: 出力上限で途中終了 / SAFETY: 安全性で停止（Claude の refusal）
   * - BLOCKED: プロンプト自体がブロックされ、候補が返らなかった（Gemini の promptFeedback.blockReason）
   */
  finishReason: 'STOP' | 'MAX_TOKENS' | 'SAFETY' | 'BLOCKED' | 'OTHER';
  /** プロバイダーが返した生の終了理由（ログ用） */
  rawFinishReason?: string;
  /** 実際に応答したモデル（保存する modelVersion に使う） */
  modelVersion: string;
  provider: LlmProvider;
}

/** 使うプロバイダーとモデルを決める */
export const resolveLlmTarget = (
  geminiModel: string,
  modelOverride?: string,
): { provider: LlmProvider; model: string } => {
  if (modelOverride?.startsWith('claude-')) return { provider: 'claude', model: modelOverride };
  if (modelOverride?.startsWith('gemini-')) return { provider: 'gemini', model: modelOverride };
  const provider = getLlmProvider();
  return { provider, model: provider === 'claude' ? DEFAULT_CLAUDE_MODEL : geminiModel };
};

/** 今のプロバイダーで必要な API キーがあるか */
export const hasLlmApiKey = (apiKeys: { gemini: string; claude: string }, modelOverride?: string): boolean => {
  const { provider } = resolveLlmTarget('', modelOverride);
  return Boolean(provider === 'claude' ? apiKeys.claude : apiKeys.gemini);
};

/** 今のプロバイダーで使う API キーのシークレット名（設定漏れのログ用） */
export const activeApiKeyName = (modelOverride?: string): string =>
  resolveLlmTarget('', modelOverride).provider === 'claude' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY';

/**
 * JSON を返す生成を1回行う（リトライは呼び出し側）
 * HTTP エラーは Error を投げ、課金停止（402）は HttpsError を投げる
 */
export const generateJson = async (options: GenerateJsonOptions): Promise<GenerateJsonResult> => {
  const { provider, model } = resolveLlmTarget(options.geminiModel, options.modelOverride);
  console.log(`[${options.label}] Calling ${provider} (${model})...`);
  return provider === 'claude'
    ? generateJsonWithClaude(options, model)
    : generateJsonWithGemini(options, model);
};

// ------------------------------------------------------------
// Claude
// ------------------------------------------------------------

const generateJsonWithClaude = async (
  options: GenerateJsonOptions,
  model: string,
): Promise<GenerateJsonResult> => {
  // リトライは呼び出し側のループで行うため SDK の自動リトライは止める
  const client = new Anthropic({ apiKey: options.apiKeys.claude, maxRetries: 0, timeout: options.timeoutMs });

  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create({
      model,
      // 思考トークンも max_tokens に含まれるため、Gemini の枠に余裕を足す
      max_tokens: options.maxOutputTokens + 8192,
      // 思考は常に有効（Sonnet 5.5 では無効化できない）。共感文の生成には浅い思考で十分なので low にする
      output_config: {
        effort: options.claudeEffort ?? 'low',
        format: { type: 'json_schema', schema: toClaudeJsonSchema(options.schema) as Record<string, unknown> },
      },
      // システムプロンプトは毎回同じなのでキャッシュする（2回目以降の入力料金が約1/10になる）
      system: [{ type: 'text', text: options.systemPrompt, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: options.userPrompt }],
      // 安全性分類器による辞退（refusal）時は、サーバー側で辞退理由に合ったモデルに自動で引き継ぐ
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (error) {
    if (error instanceof Anthropic.APIError && error.status === 402) {
      throwAiServiceUnavailable('claude');
    }
    if (error instanceof Anthropic.APIError) {
      throw new Error(`Claude API error: ${error.status} ${error.type ?? ''} - ${error.message}`);
    }
    throw error;
  }

  console.log(`[${options.label}] Claude stop_reason:`, response.stop_reason, 'model:', response.model);
  console.log(`[${options.label}] Claude usage:`, JSON.stringify(response.usage));

  const content = response.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');

  let finishReason: GenerateJsonResult['finishReason'];
  switch (response.stop_reason) {
    case 'end_turn':
      finishReason = 'STOP';
      break;
    case 'max_tokens':
      finishReason = 'MAX_TOKENS';
      break;
    case 'refusal':
      console.warn(`[${options.label}] Claude refusal:`, JSON.stringify(response.stop_details));
      finishReason = 'SAFETY';
      break;
    default:
      finishReason = 'OTHER';
  }

  return {
    content: content || undefined,
    finishReason,
    rawFinishReason: response.stop_reason ?? undefined,
    modelVersion: response.model,
    provider: 'claude',
  };
};

// ------------------------------------------------------------
// Gemini（従来の挙動をそのまま保つ）
// ------------------------------------------------------------

const generateJsonWithGemini = async (
  options: GenerateJsonOptions,
  model: string,
): Promise<GenerateJsonResult> => {
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${options.apiKeys.gemini}`;
  const generationConfig = {
    ...getGeminiThinkingConfig(model),
    temperature: options.temperature,
    maxOutputTokens: options.maxOutputTokens,
    responseMimeType: 'application/json',
    responseSchema: options.schema,
  };
  const combinedPrompt = `${options.systemPrompt}\n\n---\n\n${options.userPrompt}`;

  const post = async (body: Record<string, unknown>): Promise<Response> => {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, generationConfig, safetySettings: GEMINI_SAFETY_SETTINGS }),
    });
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[${options.label}] Gemini API error:`, response.status, errorText);
      if (response.status === 402) throwAiServiceUnavailable('gemini');
      throw new Error(`Gemini API error: ${response.status} - ${errorText}`);
    }
    return response;
  };

  const combinedBody = { contents: [{ parts: [{ text: combinedPrompt }] }] };
  // systemInstruction方式の有効/無効（環境変数で恒久切替可能）
  const useSystemInstruction =
    options.geminiPromptMode === 'system-with-fallback' && process.env.DISABLE_SYSTEM_INSTRUCTION !== 'true';

  let response: Response;
  if (useSystemInstruction) {
    try {
      response = await post({
        systemInstruction: { parts: [{ text: options.systemPrompt }] },
        contents: [{ parts: [{ text: options.userPrompt }] }],
      });
    } catch (sysInstructionError) {
      if (sysInstructionError instanceof HttpsError) throw sysInstructionError;
      // systemInstruction方式が失敗した場合、旧方式（contents連結）にフォールバック
      console.warn(`[${options.label}] systemInstruction failed, falling back to combined prompt:`, sysInstructionError);
      response = await post(combinedBody);
    }
  } else {
    response = await post(combinedBody);
  }

  const responseData = await response.json();
  console.log(`[${options.label}] usageMetadata:`, JSON.stringify(responseData.usageMetadata));

  // promptFeedback.blockReason（プロンプト自体がブロックされ、candidates が空になるケース）
  const blockReason = responseData.promptFeedback?.blockReason;
  if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    console.warn(`[${options.label}] Prompt blocked by safety filter: ${blockReason}`);
    return { finishReason: 'BLOCKED', rawFinishReason: blockReason, modelVersion: model, provider: 'gemini' };
  }

  const candidate = responseData.candidates?.[0];
  const rawFinishReason: string | undefined = candidate?.finishReason;
  console.log(`[${options.label}] Finish reason:`, rawFinishReason);

  let finishReason: GenerateJsonResult['finishReason'];
  if (!rawFinishReason || rawFinishReason === 'STOP') finishReason = 'STOP';
  else if (rawFinishReason === 'MAX_TOKENS') finishReason = 'MAX_TOKENS';
  else if (rawFinishReason === 'SAFETY') finishReason = 'SAFETY';
  else finishReason = 'OTHER';

  return {
    content: extractGeminiAnswerText(candidate),
    finishReason,
    rawFinishReason,
    modelVersion: model,
    provider: 'gemini',
  };
};
