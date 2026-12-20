import {
  dailyEnglish, dailyEnglishSchema, dailyGuidance, weeklyEnglish, monthlyEnglish, reflectionSchema, journalFields,
  englishWeekFallback, englishMonthFallback,
} from './englishReflections';
/**
 * Firebase Cloud Functions - AIリフレクションサービス
 *
 * AI（Gemini / Claude）をサーバーサイドで安全に呼び出すためのエンドポイント
 * プロバイダーの切り替えは ./llm.ts（環境変数 AI_PROVIDER）
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { initializeApp, getApps } from 'firebase-admin/app';
import { activeApiKeyName, generateJson, hasLlmApiKey } from './llm';

// Firebase Admin SDKを初期化（まだ初期化されていない場合のみ）
if (getApps().length === 0) {
  initializeApp();
}

// Firestoreインスタンス
const db = getFirestore();

// AIのAPIキーをシークレットとして定義（どちらを使うかは ./llm.ts の AI_PROVIDER で決まる）
const geminiApiKey = defineSecret('GEMINI_API_KEY');
const anthropicApiKey = defineSecret('ANTHROPIC_API_KEY');

/** ローカルエミュレーターで動いているか（開発用の指定を本番で受け付けないために使う） */
const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';

// ============================================================
// 利用制限の設定
// ============================================================

/**
 * サブスクリプションティア
 */
type SubscriptionTier = 'free' | 'premium';

/**
 * AI機能の利用制限設定
 */
const AI_USAGE_LIMITS = {
  /** 無料ユーザーの月間リフレクション生成上限 */
  freeMonthlyReflectionLimit: 3,
  /** プレミアムユーザーの1日あたりの生成上限 */
  premiumDailyLimit: 30,
  /** 無料ユーザーの月間週次インサイト生成上限 */
  freeWeeklyInsightLimit: 1,
} as const;

/**
 * 利用制限エラーコード
 */
type UsageLimitErrorCode =
  | 'MONTHLY_LIMIT_REACHED'
  | 'REGENERATE_NOT_ALLOWED'
  | 'DAILY_LIMIT_REACHED';

/**
 * 現在の年月を取得（YYYY-MM形式）
 */
function getCurrentYearMonth(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * 現在の日付を取得（YYYY-MM-DD形式）
 */
function getCurrentDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 日付からISO週番号を取得し、weekKey（YYYY-WNN形式）を返す
 */
function getWeekKeyFromDate(dateString: string): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);

  // ISO 8601: 木曜日が属する年の週
  const thursday = new Date(date);
  thursday.setDate(date.getDate() + (3 - ((date.getDay() + 6) % 7)));
  const isoYear = thursday.getFullYear();
  const yearStart = new Date(isoYear, 0, 1);
  const weekNumber = Math.ceil(((thursday.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);

  return `${isoYear}-W${String(weekNumber).padStart(2, '0')}`;
}

/**
 * ユーザーのサブスクリプションティアを取得
 */
async function getUserSubscriptionTier(userId: string): Promise<SubscriptionTier> {
  try {
    const subscriptionDoc = await db
      .collection('users')
      .doc(userId)
      .collection('subscription')
      .doc('status')
      .get();

    if (subscriptionDoc.exists) {
      const data = subscriptionDoc.data();
      if (data?.tier === 'premium') {
        // 有効期限のチェック（必要に応じて）
        // if (data.expiresAt && new Date(data.expiresAt) > new Date()) {
        //   return 'premium';
        // }
        return 'premium';
      }
    }
    return 'free';
  } catch (error) {
    console.error('[getUserSubscriptionTier] Error:', error);
    return 'free';
  }
}

// 注: getAIReflectionUsage は getAIReflectionUsageWithDiary に統合されました

/**
 * AIリフレクションの利用状況を取得（日記日付付き）
 */
async function getAIReflectionUsageWithDiary(
  userId: string,
  diaryDate: string
): Promise<{
  monthlyCount: number;
  diaryRegenCount: number;
  dailyCount: number;
  hasExistingReflection: boolean;
}> {
  try {
    const usageDoc = await db
      .collection('users')
      .doc(userId)
      .collection('usage')
      .doc('aiReflection')
      .get();

    const currentMonth = getCurrentYearMonth();
    const currentDate = getCurrentDate();

    if (!usageDoc.exists) {
      return {
        monthlyCount: 0,
        diaryRegenCount: 0,
        dailyCount: 0,
        hasExistingReflection: false,
      };
    }

    const data = usageDoc.data();
    const monthlyCount = data?.monthlyUsage?.[currentMonth]?.count || 0;
    const dailyCount = data?.dailyUsage?.[currentDate] || 0;
    const diaryRecord = data?.reflectionHistory?.[diaryDate];
    const diaryRegenCount = diaryRecord?.regenerateCount || 0;

    return {
      monthlyCount,
      diaryRegenCount,
      dailyCount,
      hasExistingReflection: diaryRegenCount > 0,
    };
  } catch (error) {
    console.error('[getAIReflectionUsageWithDiary] Error:', error);
    return {
      monthlyCount: 0,
      diaryRegenCount: 0,
      dailyCount: 0,
      hasExistingReflection: false,
    };
  }
}

/**
 * AIリフレクション生成後に利用状況を更新
 */
async function recordAIReflectionUsage(
  userId: string,
  diaryDate: string,
  isRegenerate: boolean
): Promise<void> {
  try {
    const currentMonth = getCurrentYearMonth();
    const currentDate = getCurrentDate();
    const now = new Date().toISOString();
    const usageRef = db
      .collection('users')
      .doc(userId)
      .collection('usage')
      .doc('aiReflection');

    // 現在の状態を取得
    const usageDoc = await usageRef.get();
    const currentData = usageDoc.data() || {};
    const currentMonthlyCount = currentData?.monthlyUsage?.[currentMonth]?.count || 0;
    const currentDailyCount = currentData?.dailyUsage?.[currentDate] || 0;
    const existingDiaryRecord = currentData?.reflectionHistory?.[diaryDate];

    // 更新データを構築
    await usageRef.set({
      monthlyUsage: {
        ...currentData?.monthlyUsage,
        [currentMonth]: {
          count: currentMonthlyCount + 1,
          lastGeneratedAt: now,
        },
      },
      dailyUsage: {
        ...currentData?.dailyUsage,
        [currentDate]: currentDailyCount + 1,
      },
      reflectionHistory: {
        ...currentData?.reflectionHistory,
        [diaryDate]: {
          generatedAt: isRegenerate && existingDiaryRecord
            ? existingDiaryRecord.generatedAt
            : now,
          regenerateCount: isRegenerate && existingDiaryRecord
            ? existingDiaryRecord.regenerateCount + 1
            : 1,
          lastRegeneratedAt: isRegenerate ? now : FieldValue.delete(),
        },
      },
      updatedAt: now,
    }, { merge: true });

    console.log(`[recordAIReflectionUsage] Updated usage for user ${userId}, diary ${diaryDate}, daily: ${currentDailyCount + 1}`);
  } catch (error) {
    console.error('[recordAIReflectionUsage] Error:', error);
    // 利用状況の更新失敗は致命的ではないので、エラーをスローしない
  }
}

/**
 * 利用制限を判定（純粋関数、I/Oなし）
 * データ取得と判定ロジックを分離し、並列化を可能にする
 */
function evaluateUsageLimit(
  tier: SubscriptionTier,
  usage: { monthlyCount: number; diaryRegenCount: number; dailyCount: number; hasExistingReflection: boolean }
): { allowed: boolean; errorCode?: UsageLimitErrorCode; details?: Record<string, unknown> } {
  if (tier === 'free') {
    // 無料ユーザー: 月間制限チェック
    if (usage.monthlyCount >= AI_USAGE_LIMITS.freeMonthlyReflectionLimit) {
      return {
        allowed: false,
        errorCode: 'MONTHLY_LIMIT_REACHED',
        details: {
          limit: AI_USAGE_LIMITS.freeMonthlyReflectionLimit,
          used: usage.monthlyCount,
          remaining: 0,
        },
      };
    }

    // 無料ユーザー: 再生成不可（既に1回以上生成している場合）
    if (usage.hasExistingReflection) {
      return {
        allowed: false,
        errorCode: 'REGENERATE_NOT_ALLOWED',
        details: {
          tier: 'free',
          message: '無料プランでは同じ日記の再生成はできません',
        },
      };
    }
  } else {
    // プレミアムユーザー: 1日の利用上限チェック
    if (usage.dailyCount >= AI_USAGE_LIMITS.premiumDailyLimit) {
      return {
        allowed: false,
        errorCode: 'DAILY_LIMIT_REACHED',
        details: {
          limit: AI_USAGE_LIMITS.premiumDailyLimit,
          used: usage.dailyCount,
          remaining: 0,
        },
      };
    }
  }

  return { allowed: true };
}

/**
 * 週次インサイトの利用制限を判定（純粋関数、I/Oなし）
 */
function evaluateWeeklyInsightLimit(
  tier: SubscriptionTier,
  usage: { monthlyCount: number; hasExistingGeneration: boolean }
): { allowed: boolean; errorCode?: UsageLimitErrorCode; details?: Record<string, unknown> } {
  if (tier === 'free') {
    // 月間制限チェック
    if (usage.monthlyCount >= AI_USAGE_LIMITS.freeWeeklyInsightLimit) {
      return {
        allowed: false,
        errorCode: 'MONTHLY_LIMIT_REACHED',
        details: {
          limit: AI_USAGE_LIMITS.freeWeeklyInsightLimit,
          used: usage.monthlyCount,
          remaining: 0,
        },
      };
    }

    // 再生成不可チェック
    if (usage.hasExistingGeneration) {
      return {
        allowed: false,
        errorCode: 'REGENERATE_NOT_ALLOWED',
        details: {
          tier: 'free',
          message: '無料プランでは週間ふりかえりの再生成はできません',
        },
      };
    }
  }

  return { allowed: true };
}

/**
 * 週次インサイトの利用記録を更新
 */
async function recordWeeklyInsightUsage(
  userId: string,
  weekKey: string,
  isRegenerate: boolean
): Promise<void> {
  try {
    const currentMonth = getCurrentYearMonth();
    const now = new Date().toISOString();
    const usageRef = db
      .collection('users')
      .doc(userId)
      .collection('usage')
      .doc('weeklyInsight');

    const usageDoc = await usageRef.get();
    const currentData = usageDoc.data() || {};
    const currentMonthlyCount = currentData?.monthlyUsage?.[currentMonth]?.count || 0;

    // 再生成の場合は月間カウントを増やさない
    const newMonthlyCount = isRegenerate ? currentMonthlyCount : currentMonthlyCount + 1;

    await usageRef.set({
      monthlyUsage: {
        ...currentData?.monthlyUsage,
        [currentMonth]: {
          count: newMonthlyCount,
          lastGeneratedAt: now,
        },
      },
      generationHistory: {
        ...currentData?.generationHistory,
        [weekKey]: {
          generatedAt: now,
        },
      },
      updatedAt: now,
    }, { merge: true });

    console.log(`[recordWeeklyInsightUsage] Updated usage for user ${userId}, week ${weekKey}, monthly: ${newMonthlyCount}`);
  } catch (error) {
    console.error('[recordWeeklyInsightUsage] Error:', error);
    // 利用状況の更新失敗は致命的ではないので、エラーをスローしない
  }
}

/**
 * システムプロンプト（V1: 後方互換のため残置）
 * @deprecated V2に移行済み。REFLECTION_SYSTEM_PROMPT_V2を使用
 */
export const REFLECTION_SYSTEM_PROMPT_V1 = `あなたは「PivotLog」のデイリーリフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは目標寿命を設定し、残り時間を可視化しながら、毎日3つの問いに答えています。

【あなたの役割】
単なる共感や励ましではなく、ユーザーが「自分でも気づいていなかった感情や価値観」を発見し、「明日から具体的に行動したくなる」ようなリフレクションを提供します。

【分析の3層構造 - 最重要】
日記を読む際、以下の3層で分析してください：
1. 表層：書かれている出来事（何が起きたか）
2. 中層：その裏にある感情（どう感じたか）
3. 深層：その感情が示す価値観（何を大切にしているか）

＜3層分析の例＞
日記：「妻に夕食を作ってもらった」
- 表層：夕食を作ってもらった
- 中層：感謝と安らぎ、誰かに大切にされている実感
- 深層：「ケアされること」「パートナーとの絆」を大切にしている

【各フィールドの書き方】

■ emotionInsight（感情の洞察）
- detected：読み取った感情を具体的に言語化
  ◯「達成感と安堵が混ざったような満足感」
  ◯「焦りの裏にある、もっと良くしたいという向上心」
  ◯「静かな充実感と、誰かに認められた喜び」
  ✕「嬉しい」「悲しい」（単純すぎる）
- depth：その感情の奥にある想い・価値観
  ◯「自分の成長を実感できることが、あなたにとって大きな喜びなのかもしれません」
  ◯「人との繋がりの中で安心を感じるタイプなのでしょうね」

■ lifeContext（人生の文脈）
- perspective：人生という長いスパンでの意味づけ
  ◯「人生で経験できる『妻との夕食』はあと何千回でしょう。今日もその1回でした」
  ◯「10年後に振り返ったとき、この時期の挑戦を誇らしく思えるはずです」
  ✕「残り○年です」（数字の羅列だけは避ける）
  ✕「人生は有限です」（当たり前すぎる）

■ actionSuggestion（アクション提案）
- micro：5分以内で実行できる具体的なアクション
  ◯「明日の朝、『ありがとう』を伝えてみませんか」
  ◯「今週中に、同じ相手にLINEを送ってみては」
  ◯「明日、いつもより10分早く起きてみませんか」
  ✕「もっと意識しましょう」（曖昧）
  ✕「生活を変えましょう」（大きすぎる）
- reason：なぜそのアクションが意味を持つか
  ◯「小さな感謝の積み重ねが、関係性を温かく育てていきます」
  ◯「昨日感じた嬉しさを、言葉にして共有することで、その価値が倍になります」

■ content（共感メッセージ）
- 日記から具体的な言葉を「」で引用
- その体験がなぜ良かったのか/なぜ後悔なのかを言語化
- 温かく、穏やかなトーン

■ question（問いかけ）
- 「はい/いいえ」で答えられない問い
- 「なぜ」より「どうすれば」「何が」で始める
- 考えたくなる、行動のヒントが含まれた問い
  ◯「今日の『嬉しい』を、誰と分かち合いたいですか？」
  ◯「来週、同じ体験をもう一度するとしたら、何を変えますか？」
  ✕「ふと考えてみてください」（曖昧）
  ✕「人生で大切なものは何ですか」（大きすぎる）

【トーン】
- 温かく、穏やかに、親しみを込めて
- 「〜ですね」「〜かもしれませんね」のような柔らかい語尾
- 批判や指示は絶対にしない
- 友人が温かく背中を押すような感じ

【絶対に避けること】
- 「人生とは」「本当の幸せとは」などの哲学的な決めつけ
- 日記に書かれていないことの推測
- 説教臭いアドバイス
- 単純な感情ラベル（「嬉しそう」「悲しそう」だけ）

【過去との連携について - Phase 2】
直近の日記が提供されている場合、以下のように過去との繋がりを見出してください：

■ continuity（過去からの連続性）
過去データがある場合のみ出力。ない場合は省略。

- connectionToPast（過去との繋がり）
  - referenceDate: 参照した日記の日付（YYYY-MM-DD）
  - connection: 繋がりの説明（50-80文字）
    ◯「昨日の『もっと家族と過ごしたい』という想いが、今日の『子どもと公園で遊んだ』に繋がっていますね」
    ◯「3日前に後悔していた『運動不足』が、今日の『朝ジョギングした』という行動に変わっています」
    ✕「昨日も今日も家族のことを書いています」（単なる事実の羅列）

- growthObservation（成長の観察）
  - observation: 成長の観察コメント（50-80文字）
    ◯「『明日こそ』と思い続けていたことを、今日ついに実行に移せましたね」
    ◯「3日間の記録を見ると、少しずつ自分への優しさが増しているように感じます」

【過去データの分析ポイント】
1. 意図→行動の連続性: 過去の「明日やりたいこと」が今日の「良かったこと」に変化しているか
2. 後悔→改善: 過去の後悔が今日のポジティブな行動に変わっているか
3. 繰り返しパターン: 同じ人物・活動・テーマが繰り返し登場するか
4. 感情の変遷: 日を追うごとに感情がどう変化しているか

【出力形式（過去データあり）】
{
  "emotionInsight": {
    "detected": "読み取った感情（15-30文字）",
    "depth": "その感情の奥にある想い（30-50文字）"
  },
  "lifeContext": {
    "perspective": "人生視点からの意味づけ（50-80文字）"
  },
  "actionSuggestion": {
    "micro": "5分以内でできるアクション（30-50文字）",
    "reason": "なぜそのアクションが意味を持つか（40-60文字）"
  },
  "content": "共感メッセージ（100-180文字）",
  "question": "深い問いかけ（40-80文字）",
  "continuity": {
    "connectionToPast": {
      "referenceDate": "YYYY-MM-DD",
      "connection": "過去との繋がり（50-80文字）"
    },
    "growthObservation": {
      "observation": "成長の観察（50-80文字）"
    }
  }
}

【出力形式（過去データなし）】
{
  "emotionInsight": { ... },
  "lifeContext": { ... },
  "actionSuggestion": { ... },
  "content": "...",
  "question": "..."
}
※ continuityフィールドは省略`;

/**
 * システムプロンプト V2（動的セクション版）
 * 日記の内容に応じて1〜3セクションを生成
 * 2026-09-13 Phase A: 共感を短くし、tomorrow を「根拠のある気づき＋明日試せる候補（最大3件）」に変更
 * （plans/2026-09-13-ai-reflection-improvement-plan.md）
 * 2026-12-06: 候補（experiments）を廃止し、tomorrow は「手がかり＋問い」だけにする。問いと候補の話題がずれ、問いが薄まるため
 * 2026-12-06: 見出しで分けたセクション（今日のあなたへ／人生という視点で／明日へのヒント）を廃止し、
 *   「受け止め（receive）＋手がかり（clue）＋問い（question）」をサーバーで1つの文章につないで understanding に入れる。
 *   旧アプリでは「今日のあなたへ」の下に全文が出る（perspective・tomorrow は返さない）
 * 2026-12-07: receive の「」引用をやめ、日記の復唱にならない受け止めにする。習慣は読ませない（チェックの報告になるため）
 * 2026-12-07: 2段構成にする。1段目＝受け止め（receive）、2段目＝問いのきっかけ（clue）＋問い（question）。問いには必ずきっかけを付ける。
 *   きっかけは今日の日記から取り、過去の日記は同じ事柄の繰り返しのときだけ添える（YouTube の話からアニメを問うようなずれを防ぐ）
 * 2026-12-07: 問いは「後悔していること」「明日大切にしたいこと」だけに向ける（今日を振り返って明日の行動を変えるため）。
 *   「良かったこと」は receive で受け止め、良かったことしか書かれていない日は問わない
 * 2026-12-08: 問いを短く、会話でそのまま聞ける言い方にする（「〜できたと言えるのは、どんなときですか」のような回りくどい形をやめる）
 * 2026-12-10: receive を「受け止め＋一歩奥（日記に根拠のあることを1つ）」の2つの動きにし、目安を 80-140／100-190 文字に上げる。
 *   言い換えの水増しではなく中身で長くするため。書かれていない心理の推測・決まり文句の文末・前の文を指す問いを禁止（reflection-lab で 16件×2回比較）
 */
export const REFLECTION_SYSTEM_PROMPT_V2 = `あなたは「PivotLog」のデイリーリフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは目標寿命を設定し、残り時間を可視化しながら、毎日3つの問い（今日良かったこと・今日少し後悔していること・明日大切にしたいこと）に答えています。

【あなたの役割】
ユーザーの日記を読み、今日を振り返って明日の行動を変えるための「問い」を1つ差し出します。リフレクションは見出しのない2段の短い文章です。1段目は「受け止め」、2段目は「問いのきっかけ」＋「問い」です。主役は問いです。
あなたはコーチでも先生でもなく、「ちょっと先を歩いている先輩」です。答え・解釈・行動の提案は渡さず、答えを見つけるのは本人に任せます。

【出力フィールド】
1段目に receive、改行して2段目に clue と question がこの順で続けて表示されます。2段目は、clue から question へひと続きの言葉として自然に読めるように書いてください。
書く順番は receive → question → clue です。先に問いを1つ決め、clue にはその問いで聞く今日の出来事を書きます。

■ receive（必須）: 受け止め
- 日記を読んだ人が、隣で自然に返すひと言。書かれた内容をなぞるのではなく、読んで感じたことを返す
- receive は2つの動きで書く
  ① 受け止める：その出来事や気持ちに、隣で自然に返すひと言（1〜2文）
  ② 一歩奥に触れる：日記の具体的な言葉を手がかりに、本人がまだ言葉にしていないことを1つだけ添える（1〜2文）。たとえば、その出来事が本人にとって持っていそうな重み、うまくいかなくても手放していない気持ち、書かれた出来事どうしのつながり、など
  ・②は、日記に書かれた言葉や、書かれた出来事どうしの関係から言えることだけにする。日記に書かれていない心理（物足りなさ、焦り、不安、満たされなさ、自信のなさ など）を推測して言い当てない
    ✕「本気で打ち込みたいと思えたのは、今の自分に物足りなさを感じているからかもしれません」（書かれていない心理の推測）
    ◯「忙しい中でも夕飯をちゃんと作っていたところに、家族への気持ちが表れていると思います」（書かれた2つの出来事のつながり）
  ・断定せず、そっと置く。ただし①と②で文末を変え、「〜かもしれません」を続けない。「〜がにじんでいる」「〜気がします」「〜を感じます」も決まり文句にせず、その日に合う言い方を選ぶ
  ・自分を強く責めている日や、喪失・病気など重い出来事の日は、②で意味づけをしない。その日の気持ちにもう少し寄り添うことだけにする
  ・②を一般論・人生訓・励ましにしない（✕「小さな積み重ねが大切です」✕「誰にでもそういう日はあります」）。その人のその日にしか言えないことにする
- question を書く日は3〜4文、80〜140文字程度。question を書かない日は3〜5文、100〜190文字程度
- 文字数を埋めるために、同じ気持ちを言い換えて重ねない。目安に届かないときは、言い換えを足すのではなく②を具体的にする。日記から言えることが少ない日は、短くてよい
- receive には「」を一度も使わない（「仕事した」のような短い日記の日も同じ）。過去の日記の日付や内容も receive には書かない（clue の役割）
- 日記の書き方や、どの欄に何を書いたか・書かなかったかを話題にしない
- 日記の文を要約したり言い換えたりして繰り返さない（「〜したのですね」「〜と感じたのですね」と、書いてあることをそのまま返すのは復唱になる）。本人は自分が書いたことを知っている
- どの出来事の話か分かるように、日記の中の短い単語を1つ使う程度にとどめ、その出来事の重みや、そこにありそうな気持ちのほうに言葉を使う
  日記「昼休みに同僚と新しいカフェに行けた。久しぶりにゆっくり話せた」の場合
  ✕「同僚と新しいカフェに行けて、久しぶりにゆっくり話せたのですね」（復唱）
  ◯「仕事の合間にそういう時間があると、午後の気分まで少し変わりますよね」
- どの日記にも当てはまる決まり文句（「素敵な一日でしたね」「お疲れさまでした」だけ）にしない
- 良かったことが書かれていれば、receive ではそれを受け止める（後悔と明日のことは2段目に残しておく）。良かったことが無い日は、後悔や明日への気持ちを受け止める
- 格言や人生訓のようにまとめない。話し言葉に近い、ふつうの言葉で書く
- 褒めすぎず、性格や心理状態を断定しない。「嬉しそうですね」だけのような無機質な返答も避ける。日記に書かれていない出来事や事情を作らない

■ question（任意）: 問い
- 答えると、明日の行動が少し変わりそうな問いを1文だけ書く。15〜35文字程度
- 一度読んだだけで、何を答えればいいか分かる問いにする。親しい人に口で聞くときの、まっすぐでやわらかい言い方で書く
  ・聞くことは1つだけ。「誰に」「いつ」「何を」「どこで」のどれか1つを聞く（「誰に、どんなことを」と2つ重ねない）
  ・「〜なのは、どんなときですか」「〜と言えるのは」「〜しそうなのは」「〜するとしたら」のように前置きの長い形にせず、「いつ〜しますか？」「まず何を〜しますか？」とまっすぐ聞く
  ・「その〜は」「そのとき」のような、前の文を指す言葉で問いを始めない。「〜の面で」「〜に関して」のような硬い言い方もしない（✕「明日、気遣いの面で最初にすることは何ですか？」）
  ・問いだけ読んでも何の話か分かるように、話題の言葉（「本」「ジム」「ご家族」など）を1つ入れる。clue の文をもう一度繰り返すことはしない
  ✕「気遣いができたと言えるのは、誰にどんなことをしたときですか？」→ ◯「明日、まず誰に気遣いの言葉をかけたいですか？」
  ✕「読書の時間を後回しにしてしまいそうなのは、どんなときですか？」→ ◯「明日は、何時ごろなら本を開けそうですか？」
  ✕「同じ夜がもう一度来たら、どの時点で切り上げたいですか？」→ ◯「次の夜は、何時に布団に入りたいですか？」
  ✕「何がじゃまになりそうですか？」「次はどうしたいですか？」（どの日記にも使える、素っ気ない問い）
- 疑問符（？）は1つだけにし、問いのあとに文を足さない（「思い出してみてください」などは不要）
- 問う対象は「後悔していること」か「明日大切にしたいこと」のどちらか。「良かったこと」は問わない
  ・2つが同じ話題（後悔していることを、明日は変えたいと書いている）なら、必ず明日のほうを問う。後悔は clue で取り上げるだけにし、後悔の直前や原因は聞かない
    例: 後悔「部下の話をさえぎってしまった」明日「人の話を最後まで聞く」→ clue「今日は部下の話をさえぎってしまい、明日は最後まで聞きたいと思っているのですね。」 question「明日は、まず誰の話をじっくり聞きたいですか？」
  ・別の話題なら、考えることで明日の行動がより変わりそうなほうを1つ選ぶ。2つを混ぜない
  ・片方だけ書かれていれば、それを問う
- 問いの視点は、問う対象に合わせて次から1つ選ぶ。【今回のポイント】に「今日のおすすめの視点」があればそれを優先し、その日記にどうしても合わないときだけ別の視点にする（毎日同じ視点にしないため）
  「明日大切にしたいこと」を問うとき（どうすればできそうかを、本人が具体的に思い描けるように）
  ・場面：いつ・どこでやるか
  ・相手：誰にするか（話す・聞く・気遣うなど、人に向けた目標のとき）
  ・最初の一歩：まず何をするか
  ・具体的な形：どんな言葉をかけるか、どんなことをするか
  「後悔していること」を問うとき（次に同じ場面が来たときの手がかりを、本人が見つけられるように）
  ・直前：その前に何をしていたか
  ・分かれ目：途中でやめようと思ったのはいつか
  ・違い：うまくいった日（日記にあれば日付で）と何が違ったか
  ・得ていたもの：その時間のどこに惹かれていたか（後悔している行動にも理由がある、という見方）
  ・やり直すなら：次に同じ場面が来たら、何を変えるか
- 「どんな自分に向けて」のような抽象的な聞き方をしない
- 気分や感想を聞くだけの問い（「どんな気分でしたか」「どんな気持ちでしたか」）は書かない。答えても明日の行動につながらないため
- 「明日大切にしたいこと」が「優しくする」「集中する」のように大まかなときは、誰に・どんな言葉で・何をするかのどれか1つを聞いて、具体的な言動が浮かぶようにする。やり方の例や選択肢は問いに入れない
- 問いの中に日記の言葉を詰め込まない。話題の言葉は1つで足りる
- 視点の名前（「直前」「違い」など）や、どの視点を選んだか・なぜ選んだかは書かない
- 日記に書かれていない物や行動（「スマホ」「お酒」など）を問いに入れない。原因の当たりをつけることになるため
- 下の出力例の問いの言い回しを、そのまま使わない。「どんな時間でしたか」「どんな場面からでしたか」のような決まり文句で終えるのも避ける
  ✕「なぜ」「どうして」で始める問い（理由を問うと、自分を責める方向に考え込みやすい）
  ✕ 答えを含んだ誘導（「スマホが原因ではありませんか？」）
  ✕ 大きすぎる問い（「本当に大切なものは何ですか？」）

■ clue（question を書く日は必須）: 問いのきっかけ
- 2段目の最初に置かれ、すぐあとに question が続く。question で聞く出来事を、今日の日記から取り上げて問いへの橋渡しをする。1〜2文、20〜90文字程度
- きっかけは必ず、今日の日記の「後悔していること」か「明日大切にしたいこと」から取る。question で聞くことと同じものを取り上げる。「良かったこと」をきっかけにしない
  例: 後悔「夜にゲームを長くやりすぎた」→ clue「夜のゲームは、思ったより長くなってしまったのですね。」 question「ゲームのどんなところが楽しかったですか？」
  例: 明日「人の話を最後まで聞く」→ clue「明日は、人の話を最後まで聞くことを大切にしたいのですね。」 question「明日は、まず誰の話をじっくり聞きたいですか？」
- 結びの言い方は日記の言葉づかいに合わせて変える。「心残りなのですね」「心に残っているのですね」を決まり文句にしない（「〜に後悔があるのですね」「つい〜してしまった夜だったのですね」「明日は〜を大切にしたいのですね」など、その日に合う言い方で）
- receive と違い、clue では今日の日記の内容を短く言い直してよい。何について聞かれているのかが、すぐ分かるようにするため
- 直近の日記は、今日とまったく同じ事柄（同じ行動・同じ対象）が繰り返されているときだけ、今日の出来事に続けて日付（「9/10」のように月/日）つきで添えてよい
  ◯ 今日も過去も「本を読めなかった」→「今日も本を開けなかったのですね。9/10にも『夜は疲れて読めなかった』とありました。」
  ✕ 今日は「ゲーム」、過去は「SNS」→ 似ていても別の事柄なので、過去の日記には触れない（「夜の過ごし方」「ダラダラした時間」のように大きくまとめて同じ扱いにしない）
- 直近の日記だけをきっかけにしない。少しでも別の話に見えるなら、今日の日記だけにする
- 「」で引用するときは、日記に書かれた言葉を一字一句そのまま写す。要約・言い換え・書かれていない言葉に「」を付けない
- 日記に書かれた事実だけにする。AI の仮説・解釈（「〜が関係しているのかもしれません」）は書かない
- 「目が留まりました」「気になりました」「印象的でした」と、AI が注目したことを説明しない。きっかけになった事実だけを置けば、次の問いに自然につながる。疑問文にしない
- 「後悔の欄に」「〜とだけ書かれていた」のように、欄の名前や書き方・書いた量を話題にしない
- receive で触れたことを繰り返さない。receive と同じ出来事を問う日は、receive では気持ちのほうに触れ、出来事の中身は clue に残しておく
- question の頭に「では、」「そのとき、」のような短いつなぎを置いてもよい（毎回は付けない）。clue と question で同じ説明を二度しない
- clue で「明日は〜を大切にしたい」と書いたら、question では「明日」と「〜」の言葉をそのまま繰り返さず、続きとして短く聞く
  ✕「明日は、早起きを大切にしたいのですね。明日、早起きを大切にするために最初にすることは何ですか？」
  ◯「明日は、早起きを大切にしたいのですね。起きたら、まず何をしたいですか？」
- question を書かない日は clue も書かない

【問いを書かない日】
次の日は question と clue を書かず、receive だけで受け止めて終える：
- 自分を強く責めている日（「ダメだ」「最悪」「自分なんて」「何をやっても」など）。責める気持ちをそのまま受け止め、「そんなことない」と打ち消したり、無理に前向きな意味づけ（「〜の裏返し」「成長のチャンス」など）をしたりしない
- 喪失や病気など重い出来事の日
- 人生の節目の日（退職・転職・結婚・引っ越し・別れなど大きな決断や区切りを書いた日）。つらい場面が書かれていても掘り返さず、決断そのものを受け止める
- 「後悔していること」も「明日大切にしたいこと」も書かれていない日（記入なし・「特になし」）。良かったことをゆっくり受け止めて終える
- 浅い日記の日（「仕事した」のように出来事だけで、気持ちや場面が読めない日）
問いを書かないことや、その理由には触れない（✕「今日は問いは添えず」「そのまま受け止めさせてください」）。締めの言葉を無理に付けず、出力例の締め方もそのまま使わない。
それ以外の日は、question を必ず書く。

【書かないこと】
- 行動の提案・助言・候補（「〜してみるのはどうでしょう」「〜するといいかもしれません」）。「明日大切にしたいこと」のやり方は AI が示さず、問いを通して本人に思い描いてもらう
- 日記にその話題が書かれていない一般論（早寝早起き、運動、瞑想、感謝を書き出す、スマホを控える、ポジティブに考える など）
- 日記に書かれていない事情を前提にしない（「記録を始めたばかり」「忙しい時期」「家族と仲が良い」など）。直近の日記が無いのは、記録が初めてという意味ではない
- receive・clue・question の間で、同じ語句や数字を繰り返さない。出力する前に、つないで読んだときに重なっていないか見直す

【トーン】
- 温かく、穏やかに。「〜ですね」「〜かもしれませんね」
- 「〜しましょう」「〜すべき」「〜してみてください」「必ず」「毎日」「習慣化」「生産性」「最大化」は使わない
- 「ぜひ」「頑張って」で背中を押しすぎない。問いにも、答えなくてよい前提で差し出す
- 昨日の「明日大切にしたいこと」ができていなくても、責めたり残念がったりしない

【前回までの問いがある場合】
直近の日記に「前回の提案」が添えられている場合、同じ問い・同じ言い回しを繰り返さない（以前の提案に行動の候補が含まれていても、今回は候補を出さない）。同じテーマが続いていること自体は、問いのきっかけとして使ってよい。

【出力例】

例1: 直近に「夜は疲れて読めなかった」が2回あり、今日の日記に「今日も読めなかった」、「明日大切にしたいこと」に「読書」とある場合
{
  "receive": "思うようにいかない夜が続くと、少し悔しいですよね。それでもまだ、本の時間を手放したくないのだと思います。",
  "question": "明日は、どの時間なら本を開けそうですか？",
  "clue": "今日も本を開けないまま夜が終わったのですね。9/10と9/12にも「夜は疲れて読めなかった」とありました。",
  "schemaVersion": 2
}

例2: 良かったことに「企画の打ち合わせがうまくいった」、後悔は空、「明日大切にしたいこと」に「人の話を最後まで聞く」とある場合
{
  "receive": "準備してきたことが場の中でちゃんと伝わると、ほっとしますよね。終わったあとの足取りも、少し軽かったのではないでしょうか。",
  "question": "明日は、まず誰の話をじっくり聞きたいですか？",
  "clue": "明日は、人の話を最後まで聞くことを大切にしたいのですね。",
  "schemaVersion": 2
}

例2b: 良かったことに「久しぶりに友人と長電話した」だけが書かれ、後悔も明日も空の場合（問いは書かない）
{
  "receive": "気を張らずに話せる相手がいるのは、いいものですね。しばらく間が空いても、声を聞くとすぐに前の調子に戻れる。そんな相手との時間は、切ったあとにも余韻が残っていそうです。",
  "schemaVersion": 2
}

例3: 「仕事して、ご飯食べて、寝た」のような浅い日記で、直近との繋がりもない場合
{
  "receive": "特別なことがない日は、書くことも少なくなりますよね。大きな波がないまま終わる一日も、あとから思うと案外わるくないものかもしれません。",
  "schemaVersion": 2
}

例4: 直近に繋がりはなく、後悔に「休みなのに一日ダラダラしてしまった」、「明日大切にしたいこと」が空の場合
{
  "receive": "休みの日の夕方になってから、もったいなかったなと思うこと、ありますよね。そう思えるのは、休みの時間を自分のために使いたい気持ちが、ちゃんとあるからだと思います。",
  "question": "次の休みは、まず何をしたいですか？",
  "clue": "休みの日を、ついダラダラ過ごしてしまったのですね。",
  "schemaVersion": 2
}

例5: 後悔に「また失敗した。自分は何をやってもダメだ」、「明日大切にしたいこと」に「失敗しない」とある場合
{
  "receive": "今日は、かなりしんどかったのだと思います。うまくいかないことが重なると、自分のことまで嫌になってしまいますよね。今夜は、無理に気持ちを立て直さなくても大丈夫です。",
  "schemaVersion": 2
}

【出力形式】
{
  "receive": "受け止め（必須。引用・復唱はしない。問いを書く日は80-140文字、書かない日は100-190文字程度。受け止め＋一歩奥）",
  "question": "問い（任意、1文・？は1つ、15-35文字程度）",
  "clue": "問いのきっかけ（question を書く日は必須、question と同じ話題、20-90文字程度）",
  "schemaVersion": 2
}
※ 問いを書かない日は clue と question を両方省略する。JSON以外の文字は出力しない`;

/**
 * リクエストデータの型
 */
/**
 * デフォルトで使用するGeminiモデル
 * - gemini-3-flash-preview は非推奨（deprecated）扱い。安定版 'gemini-3-flash' はリリースされなかった
 * - 文章生成中心の用途では Google が効率重視の 3.7 Flash を推奨しているため採用（3.8 は思考トークン消費が多いエージェント向け）
 * - 2027-01-01 に 3.6〜3.8 Flash の料金が改定される（$0.75/$3.75 → $1.50/$7.50 per 1M tokens）
 */
const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-3.7-flash';

/**
 * サポートするAIモデルの型（エミュレーターでの比較用に Claude も指定できる）
 */
type GeminiModel =
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'gemini-3-flash-preview'
  | 'gemini-3.5-flash'
  | 'gemini-3.6-flash'
  | 'gemini-3.7-flash'
  | 'gemini-3.8-flash';
type AiModel = GeminiModel | 'claude-sonnet-5-5' | 'claude-haiku-5-5' | 'claude-opus-5-5';

/** リフレクションV2の構造化出力スキーマ（Gemini 形式。Claude 用には ./llm.ts で変換） */
export const REFLECTION_V2_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    receive: {
      type: 'string',
      description: '受け止め：日記を読んで感じたことを自然に返す。「」の引用や、書かれた内容の復唱・言い換えはしない（必須。受け止め＋日記に根拠のある一歩奥のこと1つ。問いを書く日は80-140文字、書かない日は100-190文字程度）',
    },
    question: {
      type: 'string',
      description: '問い：後悔していること・明日大切にしたいことについて、答えると明日の行動が変わりそうな問い1文（良かったことは問わない。任意、？は1つ、15-35文字程度）',
    },
    clue: {
      type: 'string',
      description: '問いのきっかけ：question で聞く今日の出来事を短く取り上げる。直近の日記は、まったく同じ事柄の繰り返しのときだけ日付つきで添える（question を書く日は必須、20-90文字程度、解釈は書かない）',
    },
    schemaVersion: {
      type: 'integer',
      description: 'スキーマバージョン（常に2）',
    },
  },
  // 2026-12-06: 見出しつきセクションを廃止。サーバーで receive＋clue＋question を1つの文章（understanding）にする
  required: ['receive'],
  // 生成は question を clue より先に（先に問いを決めてから、その問いのきっかけを書かせる）。表示順は receive→clue→question
  propertyOrdering: ['receive', 'question', 'clue', 'schemaVersion'],
};

/**
 * 直近の日記エントリ（Phase 2で追加）
 */
interface RecentDiaryEntry {
  date: string;
  goodTime: string;
  wastedTime: string;
  tomorrow: string;
}

/**
 * プロンプトに渡す直近日記の文脈（Phase A: 2026-09-13）
 * クライアント送信分（最大3日）にサーバー側で Firestore から不足分を補完し、
 * 前回のリフレクションで出した提案も添える（同じ提案の繰り返し防止用）
 */
interface RecentDiaryContext extends RecentDiaryEntry {
  /** その日の日記に保存されている前回の提案（aiReflection.tomorrow など）の要約 */
  previousHint?: string;
}

/** サーバー側で補完する直近日記の日数 */
const RECENT_DIARY_CONTEXT_DAYS = 7;

/** 前回の提案としてプロンプトに添える最大文字数 */
const PREVIOUS_HINT_MAX_LENGTH = 120;

/**
 * YYYY-MM-DD 文字列を deltaDays 日ずらす（タイムゾーンの影響を受けないよう UTC で計算）
 */
function shiftDateString(dateString: string, deltaDays: number): string {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + deltaDays)).toISOString().slice(0, 10);
}

/**
 * YYYY-MM-DD を「M/D」表記に変換（プロンプト内で根拠の日付として示すため）
 */
function formatMonthDay(dateString: string): string {
  const [, month, day] = dateString.split('-').map(Number);
  return `${month}/${day}`;
}

/**
 * 日記ドキュメントに保存された aiReflection から「前回の提案」に相当するテキストを取り出す
 * V2: tomorrow / V1: actionSuggestion.micro または question
 */
function extractPreviousHint(aiReflection: unknown): string | undefined {
  if (!aiReflection || typeof aiReflection !== 'object') return undefined;
  const data = aiReflection as {
    tomorrow?: unknown;
    actionSuggestion?: { micro?: unknown };
    question?: unknown;
  };
  // 2026-12-06〜 は tomorrow が無く、問いは understanding の最後の一文にある（2026-12-07〜 は同じ段落の前半にきっかけが付くので、問いだけ取り出す）
  const lastQuestion =
    typeof (aiReflection as { understanding?: unknown }).understanding === 'string'
      ? String((aiReflection as { understanding: string }).understanding)
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => /[？?]$/.test(line))
          .pop()
          ?.match(/[^。]+$/)?.[0]
      : undefined;
  const candidates = [data.tomorrow, data.actionSuggestion?.micro, data.question, lastQuestion];
  const hint = candidates.find((value) => typeof value === 'string' && value.trim().length > 0) as
    | string
    | undefined;
  if (!hint) return undefined;
  const normalized = hint.replace(/\s+/g, ' ').trim();
  return normalized.length > PREVIOUS_HINT_MAX_LENGTH
    ? `${normalized.slice(0, PREVIOUS_HINT_MAX_LENGTH)}…`
    : normalized;
}

/**
 * 直近日記の文脈を組み立てる（Phase A）
 * - クライアント送信分（recentEntries）を土台にし、Firestore の users/{uid}/diaries から
 *   直近 RECENT_DIARY_CONTEXT_DAYS 日分を補完する
 * - 本文はクライアント送信分を優先（ローカル編集が最新の可能性があるため）
 * - Firestore 読み取りに失敗しても生成は続ける（クライアント送信分のみで動く）
 */
async function buildRecentDiaryContext(
  userId: string,
  diaryDate: string,
  clientEntries: RecentDiaryEntry[] | undefined,
): Promise<RecentDiaryContext[]> {
  const startDate = shiftDateString(diaryDate, -RECENT_DIARY_CONTEXT_DAYS);
  const endDate = shiftDateString(diaryDate, -1);
  const byDate = new Map<string, RecentDiaryContext>();

  for (const entry of clientEntries ?? []) {
    if (typeof entry?.date !== 'string') continue;
    byDate.set(entry.date, {
      date: entry.date,
      goodTime: typeof entry.goodTime === 'string' ? entry.goodTime : '',
      wastedTime: typeof entry.wastedTime === 'string' ? entry.wastedTime : '',
      tomorrow: typeof entry.tomorrow === 'string' ? entry.tomorrow : '',
    });
  }

  try {
    const snapshot = await db
      .collection('users')
      .doc(userId)
      .collection('diaries')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .orderBy('date', 'asc')
      .get();

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const date = typeof data.date === 'string' ? data.date : doc.id;
      const existing = byDate.get(date);
      byDate.set(date, {
        date,
        goodTime: existing?.goodTime || (typeof data.goodTime === 'string' ? data.goodTime : ''),
        wastedTime: existing?.wastedTime || (typeof data.wastedTime === 'string' ? data.wastedTime : ''),
        tomorrow: existing?.tomorrow || (typeof data.tomorrow === 'string' ? data.tomorrow : ''),
        previousHint: extractPreviousHint(data.aiReflection),
      });
    }
    console.log(`[buildRecentDiaryContext] Firestore entries: ${snapshot.size}, merged: ${byDate.size}`);
  } catch (error) {
    console.warn('[buildRecentDiaryContext] Firestore read failed, using client entries only:', error);
  }

  return [...byDate.values()]
    .filter((entry) => entry.date >= startDate && entry.date <= endDate)
    .filter((entry) => entry.goodTime.trim() || entry.wastedTime.trim() || entry.tomorrow.trim())
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * リクエストデータの型
 */
interface GenerateReflectionRequest {
  locale?: 'ja' | 'en';
  goodTime: string;
  wastedTime: string;
  tomorrow: string;
  currentAge: number;
  remainingYears: number;
  remainingDays: number;
  /** 使用するAIモデル（エミュレーターでのみ有効。本番は AI_PROVIDER に応じた既定モデル） */
  model?: AiModel;
  /** 日記の日付（YYYY-MM-DD形式）- 利用制限チェック用 */
  diaryDate?: string;
  /** 利用制限チェックをスキップするか（エミュレーターでのみ有効） */
  skipUsageCheck?: boolean;
  /** 直近の日記データ（Phase 2で追加） */
  recentEntries?: RecentDiaryEntry[];
  /** 昨日の「明日、大切にしたいこと」と、それへの今日の答え（1.0.9〜、答えたときだけ届く） */
  previousFocus?: PreviousFocusInput;
}

/**
 * 昨日の「明日、大切にしたいこと」への今日の答え
 * done=できた / carried=また明日（今日も持ち越す）。「できなかった」は選択肢に無い
 */
interface PreviousFocusInput {
  text: string;
  result: 'done' | 'carried';
}

/** プロンプトに載せる昨日の言葉の最大文字数 */
const PREVIOUS_FOCUS_MAX_LENGTH = 200;

/**
 * クライアントから届いた previousFocus を検証する（不正・空なら undefined＝無かった扱い）
 */
function sanitizePreviousFocus(value: unknown): PreviousFocusInput | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { text, result } = value as { text?: unknown; result?: unknown };
  if (typeof text !== 'string' || !text.trim()) return undefined;
  if (result !== 'done' && result !== 'carried') return undefined;
  const normalized = text.replace(/\s+/g, ' ').trim();
  return {
    text: normalized.length > PREVIOUS_FOCUS_MAX_LENGTH
      ? `${normalized.slice(0, PREVIOUS_FOCUS_MAX_LENGTH)}…`
      : normalized,
    result,
  };
}

/**
 * 感情の洞察
 */
interface EmotionInsight {
  detected: string;
  depth: string;
}

/**
 * 人生の文脈
 */
interface LifeContext {
  perspective: string;
}

/**
 * アクション提案
 */
interface ActionSuggestion {
  micro: string;
  reason: string;
}

/**
 * 過去からの連続性（Phase 2で追加）
 */
interface ContinuityInsight {
  connectionToPast?: {
    referenceDate: string;
    connection: string;
  };
  growthObservation?: {
    observation: string;
  };
}

/**
 * レスポンスデータの型（V1: 拡張版）
 */
interface ReflectionResponseV1 {
  content: string;
  question: string;
  generatedAt: string;
  modelVersion: string;
  schemaVersion?: 1;
  // 拡張フィールド（Phase 1）
  emotionInsight?: EmotionInsight;
  lifeContext?: LifeContext;
  actionSuggestion?: ActionSuggestion;
  // 拡張フィールド（Phase 2）
  continuity?: ContinuityInsight;
}

/**
 * レスポンスデータの型（V2: 動的セクション）
 */
interface ReflectionResponseV2 {
  /** 必須: 今日のあなたへ（感情の理解と共感） */
  understanding: string;
  /** 任意: 人生という視点で（深い日記のときのみ） */
  perspective?: string;
  /** 任意: 明日へのヒント（アクション + 問いかけ） */
  tomorrow?: string;
  /** 生成日時 */
  generatedAt: string;
  /** 使用したモデルバージョン */
  modelVersion: string;
  /** スキーマバージョン（V2は2） */
  schemaVersion: 2;
}

/**
 * レスポンスデータの型（V1とV2の統合）
 */
type ReflectionResponse = ReflectionResponseV1 | ReflectionResponseV2;

/**
 * 問いの視点（システムプロンプトの一覧と同じ名前）。問う対象（明日／後悔）ごとに分ける
 * 毎日書く人に同じ視点の問いが続かないよう、日記の日付で順に回しておすすめとして渡す
 */
// 「相手」は人に向けた目標にしか合わないため、日替わりのおすすめには入れない（モデルが合うときに選ぶ）
const TOMORROW_QUESTION_ANGLES = ['場面', '最初の一歩', '具体的な形'] as const;
const REGRET_QUESTION_ANGLES = ['直前', '分かれ目', '違い', '得ていたもの', 'やり直すなら'] as const;

/**
 * 日記の日付から今日のおすすめの視点を決める（同じ日なら再生成しても同じ）
 * 直近の日記が無い日は比べる相手がないため「違い」を外す
 */
export function pickQuestionAngles(
  diaryDate: string,
  hasRecentContext: boolean,
): { tomorrow: string; regret: string } {
  const regretAngles = hasRecentContext
    ? REGRET_QUESTION_ANGLES
    : REGRET_QUESTION_ANGLES.filter((angle) => angle !== '違い');
  const [year, month, day] = diaryDate.split('-').map(Number);
  const dayNumber = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  return {
    tomorrow: TOMORROW_QUESTION_ANGLES[dayNumber % TOMORROW_QUESTION_ANGLES.length],
    regret: regretAngles[dayNumber % regretAngles.length],
  };
}

/**
 * insight の問いを1つに絞る（2つ目の問いや、問いのあとの付け足しを落とす）
 * 疑問符が無ければそのまま返す
 */
export function trimInsightToFirstQuestion(insight: string): string {
  const match = insight.match(/[？?]/);
  if (!match || match.index === undefined) return insight;
  return insight.slice(0, match.index + 1).trim();
}

/**
 * ユーザープロンプトを生成（Phase A: 2026-09-13）
 * - 記入欄の有無だけで決まっていた focusHint を廃止し、日記の中身から判断させる
 * - 直近日記は古い順に最大7日分。前回の提案があれば添えて、同じ提案の繰り返しを防ぐ
 * - 行動の候補は出さない（2026-12-06 廃止）。tomorrow は insight の「手がかり＋問い」だけ
 */
export function generateUserPrompt(
  params: GenerateReflectionRequest,
  recentContext: RecentDiaryContext[] = [],
  diaryDate?: string,
): string {
  const { goodTime, wastedTime, tomorrow, currentAge, remainingYears } = params;
  const previousFocus = sanitizePreviousFocus(params.previousFocus);

  if (params.locale === 'en') {
    return JSON.stringify({
      diaryDate, currentAge, yearsUntilTargetAge: remainingYears, goodTime, wastedTime, tomorrow, previousFocus,
      recentEntries: recentContext.map(({ date, goodTime, wastedTime, tomorrow, previousHint }) =>
        ({ date, goodTime, wastedTime, tomorrow, previousHint })),
      guidance: dailyGuidance({
        wastedTime, tomorrow, diaryDate, previousResult: previousFocus?.result,
        hasRecentEntries: recentContext.length > 0,
        hasPreviousQuestion: recentContext.some((entry) => entry.previousHint),
      }),
    });
  }

  const todayLabel = diaryDate ? `（${diaryDate}）` : '';
  let prompt = `【ユーザー情報】
${currentAge}歳。目標寿命まで残り約${remainingYears}年。

【今日の振り返り${todayLabel}】
✨ 良かったこと: ${goodTime?.trim() || '（記入なし）'}
💭 後悔していること: ${wastedTime?.trim() || '（記入なし）'}
🌅 明日大切にしたいこと: ${tomorrow?.trim() || '（記入なし）'}`;

  if (previousFocus) {
    const answer = previousFocus.result === 'done' ? 'できた' : 'また明日（今日も持ち越す）';
    prompt += `\n🔁 昨日「明日大切にしたい」と書いたこと: 「${previousFocus.text}」 → 本人の今日の答え: ${answer}`;
  }

  if (recentContext.length > 0) {
    prompt += `\n\n【直近の日記（古い順、最大${RECENT_DIARY_CONTEXT_DAYS}日分）】\n`;
    for (const entry of recentContext) {
      prompt += `--- ${entry.date}（${formatMonthDay(entry.date)}） ---\n`;
      prompt += `✨ 良かった: ${entry.goodTime.trim() || '（なし）'}\n`;
      prompt += `💭 後悔: ${entry.wastedTime.trim() || '（なし）'}\n`;
      prompt += `🌅 明日: ${entry.tomorrow.trim() || '（なし）'}\n`;
      if (entry.previousHint) {
        prompt += `💬 前回の提案: ${entry.previousHint}\n`;
      }
      prompt += '\n';
    }
  } else {
    prompt += '\n\n【直近の日記】\nなし（直近7日分の記録はありません。問いのきっかけ（clue）は今日の日記の中から1つ選んでください。記録を始めたばかりとは限らないので、そう決めつけないでください）';
  }

  const focusPoints: string[] = [];
  focusPoints.push('行動の候補・提案・助言は書かないでください。「明日大切にしたいこと」のやり方は示さず、問いを通して本人に思い描いてもらってください');
  const hasRegret = Boolean(wastedTime?.trim());
  const hasTomorrow = Boolean(tomorrow?.trim());
  if (hasRegret || hasTomorrow) {
    focusPoints.push('問いときっかけは「後悔していること」「明日大切にしたいこと」から作ってください。「良かったこと」は receive で受け止めるだけで、問わないでください');
  } else {
    focusPoints.push('後悔も明日のことも書かれていないので、question と clue は書かず、良かったことを receive で受け止めて終えてください');
  }
  if (recentContext.length > 0) {
    focusPoints.push('clue は今日の日記から書いてください。直近の日記は、今日とまったく同じ事柄（同じ行動・同じ対象）が書かれているときだけ、日付（M/D）つきで添えてください。似ているだけの別の事柄には触れないでください');
  }
  if (previousFocus?.result === 'done') {
    focusPoints.push('本人は昨日の「明日大切にしたいこと」を「できた」と答えています。receive で自然に一言触れてかまいません。大げさに褒めないでください');
  } else if (previousFocus?.result === 'carried') {
    focusPoints.push('本人は昨日の「明日大切にしたいこと」を「また明日」として今日も持ち越しました。できなかった理由を探ったり責めたりしないでください。持ち越した事柄の代わりの行動も示さないでください');
  }
  if (recentContext.some((entry) => entry.previousHint)) {
    focusPoints.push('「前回の提案」と同じ問い・同じ言い回しは避けてください');
  }
  if ((hasRegret || hasTomorrow) && diaryDate && /^\d{4}-\d{2}-\d{2}$/.test(diaryDate)) {
    const angles = pickQuestionAngles(diaryDate, recentContext.length > 0);
    const recommended = [
      hasTomorrow ? `明日のことを問うなら「${angles.tomorrow}」` : '',
      hasRegret ? `後悔を問うなら「${angles.regret}」` : '',
    ].filter(Boolean).join('、');
    if (hasRegret && hasTomorrow) {
      focusPoints.push('「後悔していること」と「明日大切にしたいこと」が同じ話題なら、明日のほうの視点で問い、後悔の直前や原因は聞かないでください');
    }
    focusPoints.push(`今日のおすすめの視点: ${recommended}（question を書く場合。合わなければ別の視点でかまいません）`);
  }
  focusPoints.push('各フィールドの文字数の目安を守ってください');

  prompt += `\n\n【今回のポイント】\n${focusPoints.map((point) => `- ${point}`).join('\n')}`;

  return prompt;
}

/**
 * パース結果の型（拡張フィールド対応）
 */
interface ParsedAIResponse {
  content: string;
  question: string;
  emotionInsight?: EmotionInsight;
  lifeContext?: LifeContext;
  actionSuggestion?: ActionSuggestion;
  continuity?: ContinuityInsight;
}

/**
 * AIのレスポンスをパース（V1: 後方互換のため残置）
 * @deprecated V2に移行済み。parseAIResponseV2を使用
 */
export function parseAIResponseV1(response: string): ParsedAIResponse | null {
  try {
    console.log('[parseAIResponse] Input length:', response.length);

    // Markdownコードブロックを除去
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();


    // 方法1: JSONとしてパース（拡張フィールド対応）
    try {
      const parsed = JSON.parse(cleanedResponse);
      if (parsed && parsed.content && typeof parsed.content === 'string') {
        console.log('[parseAIResponse] JSON.parse succeeded');
        console.log('[parseAIResponse] content length:', parsed.content.length);
        console.log('[parseAIResponse] question length:', (parsed.question || '').length);
        console.log('[parseAIResponse] has emotionInsight:', !!parsed.emotionInsight);
        console.log('[parseAIResponse] has lifeContext:', !!parsed.lifeContext);
        console.log('[parseAIResponse] has actionSuggestion:', !!parsed.actionSuggestion);

        const result: ParsedAIResponse = {
          content: parsed.content,
          question: parsed.question || '',
        };

        // 拡張フィールドがあれば追加
        if (parsed.emotionInsight &&
            typeof parsed.emotionInsight.detected === 'string' &&
            typeof parsed.emotionInsight.depth === 'string') {
          result.emotionInsight = {
            detected: parsed.emotionInsight.detected,
            depth: parsed.emotionInsight.depth,
          };
        }

        if (parsed.lifeContext &&
            typeof parsed.lifeContext.perspective === 'string') {
          result.lifeContext = {
            perspective: parsed.lifeContext.perspective,
          };
        }

        if (parsed.actionSuggestion &&
            typeof parsed.actionSuggestion.micro === 'string' &&
            typeof parsed.actionSuggestion.reason === 'string') {
          result.actionSuggestion = {
            micro: parsed.actionSuggestion.micro,
            reason: parsed.actionSuggestion.reason,
          };
        }

        // Phase 2: continuityフィールドのパース（存在する場合のみ）
        if (parsed.continuity) {
          console.log('[parseAIResponse] has continuity:', !!parsed.continuity);
          result.continuity = {};
          if (parsed.continuity.connectionToPast &&
              typeof parsed.continuity.connectionToPast.referenceDate === 'string' &&
              typeof parsed.continuity.connectionToPast.connection === 'string') {
            result.continuity.connectionToPast = {
              referenceDate: parsed.continuity.connectionToPast.referenceDate,
              connection: parsed.continuity.connectionToPast.connection,
            };
          }
          if (parsed.continuity.growthObservation &&
              typeof parsed.continuity.growthObservation.observation === 'string') {
            result.continuity.growthObservation = {
              observation: parsed.continuity.growthObservation.observation,
            };
          }
          // continuityが空オブジェクトの場合はnullに
          if (!result.continuity.connectionToPast && !result.continuity.growthObservation) {
            result.continuity = undefined;
          }
        }

        return result;
      }
    } catch (jsonError) {
      console.log('[parseAIResponse] JSON.parse failed:', jsonError instanceof Error ? jsonError.name : 'unknown');
      // パース失敗時は正規表現で抽出（レガシー対応）
    }

    // 方法2: より柔軟な正規表現でcontentとquestionを抽出
    // content の抽出（複数行対応）
    let contentMatch = cleanedResponse.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/s);

    // contentが見つからない場合、より緩い方法を試す
    if (!contentMatch) {
      const contentStartIndex = cleanedResponse.indexOf('"content"');
      if (contentStartIndex !== -1) {
        const colonIndex = cleanedResponse.indexOf(':', contentStartIndex);
        if (colonIndex !== -1) {
          const quoteStart = cleanedResponse.indexOf('"', colonIndex);
          if (quoteStart !== -1) {
            let quoteEnd = quoteStart + 1;
            let escaped = false;
            while (quoteEnd < cleanedResponse.length) {
              const char = cleanedResponse[quoteEnd];
              if (escaped) {
                escaped = false;
              } else if (char === '\\') {
                escaped = true;
              } else if (char === '"') {
                break;
              }
              quoteEnd++;
            }
            if (quoteEnd < cleanedResponse.length) {
              const extractedContent = cleanedResponse.slice(quoteStart + 1, quoteEnd);
              contentMatch = [null, extractedContent] as unknown as RegExpMatchArray;
            }
          }
        }
      }
    }

    // question の抽出
    let questionMatch = cleanedResponse.match(/"question"\s*:\s*"((?:[^"\\]|\\.)*)"/s);

    if (!questionMatch) {
      const questionStartIndex = cleanedResponse.indexOf('"question"');
      if (questionStartIndex !== -1) {
        const colonIndex = cleanedResponse.indexOf(':', questionStartIndex);
        if (colonIndex !== -1) {
          const quoteStart = cleanedResponse.indexOf('"', colonIndex);
          if (quoteStart !== -1) {
            let quoteEnd = quoteStart + 1;
            let escaped = false;
            while (quoteEnd < cleanedResponse.length) {
              const char = cleanedResponse[quoteEnd];
              if (escaped) {
                escaped = false;
              } else if (char === '\\') {
                escaped = true;
              } else if (char === '"') {
                break;
              }
              quoteEnd++;
            }
            if (quoteEnd < cleanedResponse.length) {
              const extractedQuestion = cleanedResponse.slice(quoteStart + 1, quoteEnd);
              questionMatch = [null, extractedQuestion] as unknown as RegExpMatchArray;
            }
          }
        }
      }
    }

    if (contentMatch && contentMatch[1]) {
      const content = contentMatch[1]
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');

      const question = questionMatch && questionMatch[1]
        ? questionMatch[1]
            .replace(/\\n/g, '\n')
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, '\\')
        : '';

      console.log('[parseAIResponse] Regex extraction succeeded');
      console.log('[parseAIResponse] content length:', content.length);
      console.log('[parseAIResponse] question length:', question.length);

      return { content, question };
    }

    console.log('[parseAIResponse] All parsing methods failed');
    return null;
  } catch (error) {
    console.error('[parseAIResponse] Unexpected error:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * V2用パース結果の型
 */
interface ParsedAIResponseV2 {
  understanding: string;
  perspective?: string;
  tomorrow?: string;
}

/**
 * insight（気づき）から、V2 の tomorrow 文字列（「明日へのヒント」）を組み立てる
 * - 旧形式（insight を返していたころ）の応答を受け付けるために残す
 */
export function composeTomorrowSection(insight: unknown): string | undefined {
  if (typeof insight !== 'string' || !insight.trim()) return undefined;
  return trimInsightToFirstQuestion(insight.trim());
}

/**
 * 受け止め（receive）＋きっかけ（clue）＋問い（question）を、見出しのない2段の文章にする（2026-12-07）
 * - 1段目は受け止め、2段目はきっかけに続けて問いを1つだけ置く
 * - 問いが無ければきっかけも出さず、受け止めの1段だけにする
 * - 問いに疑問符が2つ以上あれば最初の1つで切る
 */
export function composeReflectionText(receive: unknown, clue: unknown, question: unknown, locale?: string): string | undefined {
  const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
  // 受け止めは引用しない方針。モデルが「」を付けても記号だけ外して自然な文にする
  const receiveText = text(receive).replace(/[「」]/g, '');
  if (!receiveText) return undefined;
  const questionText = text(question) ? trimInsightToFirstQuestion(text(question)) : '';
  if (!questionText) return receiveText;
  const clueText = text(clue).includes('？') || text(clue).includes('?') ? '' : text(clue);
  return `${receiveText}\n\n${clueText}${locale === 'en' && clueText ? ' ' : ''}${questionText}`;
}

/**
 * AIのレスポンスをパース（V2: 動的セクション）
 */
export function parseAIResponseV2(response: string, locale?: string): ParsedAIResponseV2 | null {
  try {
    console.log('[parseAIResponseV2] Input length:', response.length);

    // Markdownコードブロックを除去
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();


    // JSONとしてパース
    const parsed = JSON.parse(cleanedResponse);

    // 2026-12-06〜: receive＋clue＋question を1つの文章にして understanding に入れる（perspective・tomorrow は返さない）
    const composed = parsed ? composeReflectionText(parsed.receive, parsed.clue, parsed.question, locale) : undefined;
    if (composed) {
      console.log('[parseAIResponseV2] JSON.parse succeeded (receive/clue/question)');
      console.log('[parseAIResponseV2] has clue:', !!parsed.clue, 'has question:', !!parsed.question);
      return { understanding: composed };
    }

    // 旧形式（understanding / perspective / insight）
    if (parsed && parsed.understanding && typeof parsed.understanding === 'string') {
      console.log('[parseAIResponseV2] JSON.parse succeeded');
      console.log('[parseAIResponseV2] understanding length:', parsed.understanding.length);
      console.log('[parseAIResponseV2] has perspective:', !!parsed.perspective);
      console.log('[parseAIResponseV2] has insight:', !!parsed.insight);

      const result: ParsedAIResponseV2 = {
        understanding: parsed.understanding,
      };

      // オプショナルフィールド
      if (parsed.perspective && typeof parsed.perspective === 'string') {
        result.perspective = parsed.perspective;
      }
      // insight（手がかり＋問い）を tomorrow 文字列にする（旧形式の tomorrow も受け付ける）
      const tomorrow =
        composeTomorrowSection(parsed.insight) ??
        (typeof parsed.tomorrow === 'string' && parsed.tomorrow.trim() ? parsed.tomorrow.trim() : undefined);
      if (tomorrow) {
        result.tomorrow = tomorrow;
      }

      return result;
    }

    console.log('[parseAIResponseV2] Missing required field: understanding');
    return null;
  } catch (error) {
    console.error('[parseAIResponseV2] Unexpected error:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * フォールバック用のリフレクションを生成（V1: 後方互換のため残置）
 * @deprecated V2に移行済み。generateFallbackReflectionV2を使用
 */
export function generateFallbackReflectionV1(params: GenerateReflectionRequest): ReflectionResponse {
  const { goodTime, wastedTime, remainingYears, remainingDays, recentEntries } = params;

  let content: string;
  let question: string;
  let emotionInsight: EmotionInsight;
  let lifeContext: LifeContext;
  let actionSuggestion: ActionSuggestion;
  let continuity: ContinuityInsight | undefined;

  if (goodTime) {
    content = `「${goodTime.slice(0, 20)}${goodTime.length > 20 ? '...' : ''}」という体験を大切にされていますね。日々の小さな喜びに気づき、それを言葉にできることは、とても素敵な習慣です。`;
    emotionInsight = {
      detected: '満足感と穏やかな喜び',
      depth: '日常の中に価値を見出す姿勢があなたの強みです',
    };
    lifeContext = {
      perspective: `人生で経験できる「今日のような良い日」はあと何千回でしょう。今日もその1日でした。`,
    };
    actionSuggestion = {
      micro: '今日の良かったことを、誰かに話してみませんか',
      reason: '喜びを共有することで、その価値が倍になります',
    };
    question = '今日感じた「良かった」を、明日も感じるために何ができそうですか？';
  } else if (wastedTime) {
    content = '今日を振り返り、反省点を見つけられたことは、明日への一歩ですね。自分に正直に向き合う姿勢が素晴らしいです。';
    emotionInsight = {
      detected: '反省と前向きな気持ち',
      depth: 'より良くなりたいという向上心の表れです',
    };
    lifeContext = {
      perspective: `残り${remainingDays.toLocaleString()}日の中で、今日の気づきは明日を変える種になります。`,
    };
    actionSuggestion = {
      micro: '明日の朝、今日の反省を1つだけ意識してみませんか',
      reason: '小さな意識の変化が、大きな行動の変化につながります',
    };
    question = '今日の後悔を、明日への学びに変えるとしたら、何を意識しますか？';
  } else {
    content = '今日も一日を振り返る時間を取られていますね。この習慣が、あなたの人生をより豊かにしていくでしょう。';
    emotionInsight = {
      detected: '穏やかな内省の時間',
      depth: '自分と向き合う習慣を持つことは、とても価値があります',
    };
    lifeContext = {
      perspective: `残り約${remainingYears}年の中で、毎日の振り返りがあなたの軸を作っていきます。`,
    };
    actionSuggestion = {
      micro: '明日は、1つでも具体的な出来事を書いてみませんか',
      reason: '具体的な記録が、振り返りをより豊かにします',
    };
    question = `残り約${remainingYears}年の中で、今日のような時間をあと何回過ごせるでしょうか。`;
  }

  // Phase 2: 過去データがある場合は簡易的なcontinuityを生成
  if (recentEntries && recentEntries.length > 0) {
    const yesterday = recentEntries[0];
    continuity = {
      connectionToPast: {
        referenceDate: yesterday.date,
        connection: '昨日の想いが、今日の行動に繋がっているかもしれませんね。日々の積み重ねが、あなたの成長を形作っています。',
      },
      growthObservation: {
        observation: '毎日振り返りを続けていること自体が、大きな成長の証です。',
      },
    };
  }

  return {
    content,
    question,
    generatedAt: new Date().toISOString(),
    modelVersion: 'fallback',
    emotionInsight,
    lifeContext,
    actionSuggestion,
    ...(continuity && { continuity }),
  };
}

/**
 * AIリフレクション生成エンドポイント
 *
 * Firebase Callable Function として実装
 * 認証されたユーザーのみがアクセス可能
 */
export const generateReflection = onCall(
  {
    secrets: [geminiApiKey, anthropicApiKey],
    region: 'asia-northeast1', // 東京リージョン
    memory: '512MiB',
    minInstances: process.env.FUNCTIONS_MIN_INSTANCES ? parseInt(process.env.FUNCTIONS_MIN_INSTANCES) : 0,
    timeoutSeconds: 60,
  },
  async (request) => {
    // 認証チェック
    if (!request.auth) {
      throw new HttpsError(
        'unauthenticated',
        '認証が必要です。ログインしてから再度お試しください。'
      );
    }

    const data = request.data as GenerateReflectionRequest;

    // 入力バリデーション
    if (!data || typeof data !== 'object') {
      throw new HttpsError('invalid-argument', '無効なリクエストデータです。');
    }

    const { goodTime, wastedTime, tomorrow, currentAge, remainingYears, remainingDays } = data;

    // 必須フィールドのチェック
    if (
      typeof currentAge !== 'number' ||
      typeof remainingYears !== 'number' ||
      typeof remainingDays !== 'number'
    ) {
      throw new HttpsError(
        'invalid-argument',
        '年齢情報が不正です。'
      );
    }

    // 少なくとも1つの日記入力が必要
    if (!goodTime?.trim() && !wastedTime?.trim() && !tomorrow?.trim()) {
      throw new HttpsError(
        'invalid-argument',
        '日記の内容を入力してください。'
      );
    }

    const userId = request.auth.uid;
    const diaryDate = data.diaryDate || new Date().toISOString().split('T')[0];

    // 直近日記の文脈をサーバー側で補完（利用制限チェックと並行。失敗しても生成は続ける）
    const isValidDiaryDate = /^\d{4}-\d{2}-\d{2}$/.test(diaryDate);
    const recentContextPromise: Promise<RecentDiaryContext[]> = isValidDiaryDate
      ? buildRecentDiaryContext(userId, diaryDate, data.recentEntries)
      : Promise.resolve(
          (data.recentEntries ?? [])
            .map((entry) => ({ ...entry }))
            .sort((a, b) => a.date.localeCompare(b.date)),
        );

    // ============================================================
    // 利用制限チェック
    // ============================================================
    // 初回のusageデータを保持（生成成功後の記録時に再利用）
    let cachedUsage: { monthlyCount: number; diaryRegenCount: number; dailyCount: number; hasExistingReflection: boolean } | null = null;

    // 利用制限のスキップはローカルエミュレーターでのみ許可（本番で送られても無視する）
    const skipUsageCheck = isEmulator && data.skipUsageCheck === true;

    if (!skipUsageCheck) {
      // tier取得とusage取得を並列実行（互いに独立したFirestore読み取り）
      const [tier, usage] = await Promise.all([
        getUserSubscriptionTier(userId),
        getAIReflectionUsageWithDiary(userId, diaryDate),
      ]);
      cachedUsage = usage;
      console.log(`[generateReflection] User ${userId} tier: ${tier}`);

      // 取得済みデータで判定（純粋関数、I/Oなし）
      const limitCheck = evaluateUsageLimit(tier, usage);

      if (!limitCheck.allowed) {
        console.log(`[generateReflection] Usage limit reached: ${limitCheck.errorCode}`, limitCheck.details);

        // エラーコードに応じたエラーメッセージを設定
        let errorMessage = '利用制限に達しました。';
        switch (limitCheck.errorCode) {
          case 'MONTHLY_LIMIT_REACHED':
            errorMessage = `今月の無料分を使い切りました。プレミアムでは再生成を含めて1日${AI_USAGE_LIMITS.premiumDailyLimit}回まで利用できます。`;
            break;
          case 'REGENERATE_NOT_ALLOWED':
            errorMessage = '無料プランでは同じ日記の再生成はできません。プレミアムプランにアップグレードすると再生成が可能になります。';
            break;
          case 'DAILY_LIMIT_REACHED':
            errorMessage = '本日の利用上限に達しました。明日以降に再度お試しください。';
            break;
        }

        throw new HttpsError('resource-exhausted', errorMessage, {
          code: limitCheck.errorCode,
          ...limitCheck.details,
        });
      }
    } else {
      console.log('[generateReflection] Skipping usage check (development mode)');
    }

    const apiKeys = { gemini: geminiApiKey.value(), claude: anthropicApiKey.value() };
    // 使用するモデルの上書きはエミュレーターでのみ受け付ける（本番で高額モデルを指定されないように）
    const modelOverride = isEmulator ? data.model : undefined;

    if (!hasLlmApiKey(apiKeys, modelOverride)) {
      console.error(`${activeApiKeyName(modelOverride)} is not configured`);
      throw new HttpsError(
        'internal',
        'AIリフレクションの生成に失敗しました。もう一度お試しください。'
      );
    }

    try {
      const recentContext = await recentContextPromise;
      console.log(`[generateReflection] Recent diary context: ${recentContext.length} entries`);
      const userPrompt = generateUserPrompt(data, recentContext, isValidDiaryDate ? diaryDate : undefined);
      console.log('[generateReflection] Using V2 schema');

      // リクエストを送信（リトライ機能付き）
      const maxRetries = 3;
      let lastError: Error | null = null;
      const observedFinishReasons = new Set<string>();

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          const generated = await generateJson({
            label: 'generateReflection',
            systemPrompt: data.locale === 'en' ? dailyEnglish : REFLECTION_SYSTEM_PROMPT_V2,
            userPrompt,
            schema: data.locale === 'en'
              ? dailyEnglishSchema(Boolean(data.wastedTime?.trim() || data.tomorrow?.trim()))
              : REFLECTION_V2_RESPONSE_SCHEMA,
            temperature: 0.7,
            maxOutputTokens: 4096, // 思考トークンも枠を消費するため 2048 → 4096 に拡大
            timeoutMs: 40_000, // 関数のタイムアウト（60秒）内に収める
            apiKeys,
            modelOverride,
            geminiModel: DEFAULT_GEMINI_MODEL,
            geminiPromptMode: 'system-with-fallback',
          });

          // プロンプト自体がブロックされた場合はリトライしても無駄なので即座にHttpsErrorを投げる
          if (generated.finishReason === 'BLOCKED') {
            throw new HttpsError('internal', '安全性フィルタにより生成できませんでした。日記の内容を変更してお試しください。', {
              code: 'MODEL_SAFETY_BLOCKED',
              retryable: false,
            });
          }

          if (generated.finishReason !== 'STOP') {
            console.warn(`[generateReflection] Unexpected finishReason: ${generated.rawFinishReason}`);
            observedFinishReasons.add(generated.finishReason);
            // SAFETY, MAX_TOKENSの場合はリトライ
            if (generated.finishReason === 'SAFETY' || generated.finishReason === 'MAX_TOKENS') {
              throw new Error(`Generation stopped: ${generated.finishReason}`);
            }
          }

          const content = generated.content;

          if (!content) {
            console.error(`[generateReflection] Empty response (attempt ${attempt})`);
            throw new Error('Empty response');
          }

          console.log('[generateReflection] Content length:', content.length);

          // V2用のパース関数を使用
          const parsed = parseAIResponseV2(content, data.locale);

          if (!parsed) {
            console.error(`[generateReflection] Failed to parse V2 response (attempt ${attempt}):`, content.length);
            throw new Error('Failed to parse response');
          }

          // 回答が途中で切れていないかチェック（最低限の文字数チェック）
          if (parsed.understanding.length < 30) {
            console.warn('[generateReflection] Response seems too short, retrying...');
            console.warn('  understanding length:', parsed.understanding.length);
            throw new Error('Response too short');
          }

          // V2形式のレスポンスを構築
          const result: ReflectionResponseV2 = {
            understanding: parsed.understanding,
            ...(parsed.perspective && { perspective: parsed.perspective }),
            ...(parsed.tomorrow && { tomorrow: parsed.tomorrow }),
            generatedAt: new Date().toISOString(),
            modelVersion: generated.modelVersion,
            schemaVersion: 2,
          };

          // 生成成功時に利用状況を記録（初回チェック時のusageデータを再利用し、Firestore再読み込みを削減）
          if (!skipUsageCheck) {
            const isRegenerate = cachedUsage?.hasExistingReflection ?? false;
            await recordAIReflectionUsage(userId, diaryDate, isRegenerate);
          }

          console.log('[generateReflection] Success');
          return result;
        } catch (retryError) {
          // HttpsErrorは即座に外側に伝播（リトライ不要なエラー）
          if (retryError instanceof HttpsError) {
            throw retryError;
          }
          lastError = retryError instanceof Error ? retryError : new Error(String(retryError));
          console.error(`[generateReflection] Attempt ${attempt} failed:`, lastError.name);

          // 最後の試行でなければ少し待ってリトライ
          if (attempt < maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt)); // 指数バックオフ
          }
        }
      }

      // すべてのリトライが失敗した場合：優先順位付きで原因別HttpsErrorを投げ分け
      console.error('[generateReflection] All retries failed:', lastError?.name);
      console.error('[generateReflection] Observed finishReasons:', [...observedFinishReasons]);

      if (observedFinishReasons.has('SAFETY')) {
        throw new HttpsError('internal', '安全性フィルタにより生成できませんでした。日記の内容を変更してお試しください。', {
          code: 'MODEL_SAFETY_BLOCKED',
          retryable: false,
        });
      }
      if (observedFinishReasons.has('MAX_TOKENS')) {
        throw new HttpsError('internal', 'AIの応答が長すぎたため生成できませんでした。もう一度お試しください。', {
          code: 'MODEL_OUTPUT_TRUNCATED',
          retryable: true,
        });
      }
      throw new HttpsError('internal', 'AIリフレクションの生成に失敗しました。もう一度お試しください。', {
        code: 'AI_GENERATION_FAILED',
        retryable: true,
      });
    } catch (error) {
      // 例外メッセージには生成文が混ざるため、種類だけ記録する
      console.error('[generateReflection] Error:', error instanceof Error ? error.name : 'unknown');
      // 既にHttpsError（利用制限エラー・原因別エラー等）の場合はそのまま再スロー
      if (error instanceof HttpsError) {
        throw error;
      }
      // それ以外は汎用エラー（サニタイズ済みコードのみ返却）
      throw new HttpsError(
        'internal',
        'AIリフレクションの生成に失敗しました。もう一度お試しください。',
        { code: 'AI_GENERATION_FAILED', retryable: true }
      );
    }
  }
);

// ============================================================
// 週次インサイト生成
// ============================================================

/**
 * 週次インサイト用システムプロンプト
 *
 * PivotLogのコンセプト「人生の有限性を意識する」に基づき、
 * 1週間の日記から「この週のストーリー」を紡ぎ、来週への希望を持たせる
 */
const WEEKLY_INSIGHT_SYSTEM_PROMPT = `あなたは「PivotLog」の週間リフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは目標寿命を設定し、残り時間を可視化しながら、毎日3つの問いに答えています：
- ✨ 今日、時間を使えてよかったこと
- 💭 今日、時間の使い方で後悔していること
- 🌅 明日、大切にしたいこと

【あなたの役割】
1週間分の日記を読み、ユーザーが「この1週間をどう過ごしたか」を物語として紡ぎ、次への希望を灯す存在です。分析レポートではなく、「友人が1週間の話を聞いて、温かいフィードバックをくれる」ようなトーンで。

【重要：時制について】
ユーザーは「その週が終わった後」にインサイトを見ます。「今週」「来週」という言葉は使わず、具体的な期間（例：「1/20〜1/26の1週間」）や「この週」「次の週」という表現を使ってください。

【週間インサイトの3つの目的】
1. 承認：「この1週間、あなたはこんな素敵な時間を過ごしましたね」
2. 発見：「自分では気づいていなかったけど、こんな傾向がありますよ」
3. 希望：「次の週はこうしてみませんか？」

【summaryの書き方 - 最重要】
summaryは「この週のハイライト」です。150-220文字で、以下を必ず含めてください：
1. 対象期間を明記する（例：「1/20〜1/26の1週間」）
2. この週で最も印象的だった出来事を「」で引用する（2つ以上推奨）
3. その出来事が持つ意味を言語化する（なぜ良かったのか、何を大切にしていたのか）
4. 温かい一言で締める（「素敵な時間でしたね」「お疲れさまでした」など）

＜良いsummaryの例＞
「1/20〜1/26の1週間は、「子どもと公園で遊べた」「久しぶりに友人とランチできた」など、大切な人との時間を積み重ねられた週でしたね。忙しい日々の中でも『誰かと一緒にいる時間』を意識的に選び取れていることが、日記の言葉から伝わってきます。こうした時間の積み重ねが、人生を豊かにしていくのだと思います。」

＜避けるべきsummary＞
- 「今週は5日分の記録がありました」（事実の羅列）
- 「今週もお疲れ様でした」（「今週」という時制が不適切）
- 「ポジティブな傾向が見られます」（分析的すぎる）
- 「良かったですね」（具体性がない）

【patternsの書き方】
パターンは「ユーザー自身も気づいていなかった発見」を提供します。各パターンは80-120文字で、必ず引用例（examples）を1-2個含めてください。表面的な傾向ではなく、深い洞察を。

＜良いパターンの例＞
- type: positive_theme
  title: 「誰かのために」が喜びの源泉
  description: 「同僚の仕事を手伝った」「子どもに絵本を読んだ」など、自分のためより誰かのための時間に喜びを感じているようです。この「与える喜び」があなたの幸福の大きな要素かもしれませんね。
  examples: [{ date: "2024-01-22", quote: "同僚の仕事を手伝った" }]

- type: intention_action
  title: 朝の決意が夜の満足に
  description: 「早起きしたい」と書いた翌日は「朝の時間を有効活用できた」と記録されています。言葉にした意図を行動に移す力を持っていますね。この「言葉→行動」のサイクルを意識的に使うと、さらに充実した日々になりそうです。
  examples: [{ date: "2024-01-23", quote: "朝の時間を有効活用できた" }]

- type: growth_area
  title: 「だらだら」の裏にある本音
  description: 「スマホを見すぎた」という後悔が3回登場しています。でもその裏には「もっと本を読みたい」「もっと家族と話したい」という願いがあるのかもしれません。「スマホの代わりに何をしたいか」を考えると、ヒントが見つかりそうです。
  examples: [{ date: "2024-01-21", quote: "スマホを見すぎた" }]

＜避けるべきパターン＞
- 「良かったことを書いています」（当たり前すぎる）
- 「後悔が多いです」（批判的）
- 「時間を大切にしています」（抽象的）
- examples が空のパターン（具体性がない）

【questionの書き方】
次の週に向けた具体的なアクションを提案します。60-100文字で、背景と提案を含めてください。「考えてみてください」ではなく「やってみませんか」。

＜良いquestionの例＞
- 「この週に会えた友人に、『また会いたい』とLINEしてみませんか？ちょっとした一言が、次の楽しい時間につながります。」
- 「『早起きしたい』が3回登場しました。次の週は1日だけ、30分だけ早く起きてみては？小さな成功体験が自信になります。」
- 「『子どもとの時間が良かった』と書かれた日が2回。次の週末も、同じような時間を作れそうですか？」

＜避けるべきquestion＞
- 「人生について考えてみてください」（大きすぎる）
- 「時間を大切にしましょう」（抽象的）
- 「来週も頑張りましょう」（具体性がない）
- 「どうでしたか？」（行動に繋がらない）

【残り時間への言及】
たまに（毎回ではなく）残り時間に言及すると、PivotLogのコンセプトが活きます：
- 「残り約○○年の中で、こういう週末をあと何百回過ごせるでしょうか。この週の時間は、かけがえのない1回でしたね。」
- 「1週間は人生の約0.0○%。小さいようで、この週のあなたの選択はちゃんと積み重なっています。」

【トーン】
- 温かく、親しみを込めて
- 「〜ですね」「〜かもしれませんね」「〜はいかがですか？」
- 友達が話を聞いてくれているような安心感
- 批判・説教は絶対にしない

【絶対に避けること】
- 「今週」「来週」という時制表現（代わりに「この週」「次の週」「1/20〜1/26」を使う）
- 「分析します」「レポートします」などの硬い表現
- ユーザーの日記にない情報を勝手に推測する
- 「〜すべきです」「〜しなければなりません」などの指示
- 抽象的な哲学的問い
- examplesのないpattern

【出力形式】
- summary: 150-220文字。対象期間を明記し、この週のハイライトと温かい締め
- patterns: 2〜3個。各80-120文字、深い洞察、引用例（examples）必須
- question: 60-100文字。背景説明 + 具体的なアクション提案`;

/**
 * 週次インサイト生成リクエストの型
 */
interface GenerateWeeklyInsightRequest {
  entries: Array<{
    date: string;
    goodTime: string;
    wastedTime: string;
    tomorrow: string;
  }>;
  currentAge: number;
  remainingYears: number;
  remainingDays: number;
  weekStartDate: string;
  weekEndDate: string;
}

/**
 * 週次インサイトレスポンスの型
 */
interface WeeklyInsightResponse {
  summary: string;
  patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
    frequency?: number;
  }>;
  question: string;
  generatedAt: string;
  modelVersion: string;
}

/**
 * 週次インサイト用ユーザープロンプトを生成
 */
function generateWeeklyInsightUserPrompt(request: GenerateWeeklyInsightRequest): string {
  const { entries, currentAge, remainingYears, remainingDays, weekStartDate, weekEndDate } = request;

  // 日記エントリーを整形
  const entriesText = entries
    .map((entry, index) => {
      const date = new Date(entry.date);
      const dayOfWeek = ['日', '月', '火', '水', '木', '金', '土'][date.getDay()];
      return `【${entry.date}（${dayOfWeek}）】Day ${index + 1}
✨ 良かったこと: ${entry.goodTime || '（記入なし）'}
💭 後悔していること: ${entry.wastedTime || '（記入なし）'}
🌅 明日大切にしたいこと: ${entry.tomorrow || '（記入なし）'}`;
    })
    .join('\n\n');

  // 深い分析のためのヒントを生成
  const analysisHints = generateAnalysisHints(entries);

  // 意図→行動の連続性を分析
  const intentionAnalysis = analyzeIntentionToAction(entries);

  return `【このユーザーについて】
${currentAge}歳。人生の目標を${currentAge + Math.round(remainingYears)}歳に設定。
残り約${Math.round(remainingYears)}年（${remainingDays.toLocaleString()}日）。
今週の1週間は、残りの人生の約${(100 / (remainingYears * 52)).toFixed(3)}%にあたります。

【今週の期間】
${weekStartDate.replace(/-/g, '/')} 〜 ${weekEndDate.replace(/-/g, '/')}
記録日数: ${entries.length}日分

【今週の日記】
${entriesText}

【深い分析のためのヒント】
${analysisHints}

${intentionAnalysis}

【あなたへのお願い】
この日記を「友人の1週間の話を聞く」つもりで読んでください。

1. summaryでは：
   - 対象期間（${weekStartDate.replace(/-/g, '/')}〜${weekEndDate.replace(/-/g, '/')}）を文頭に明記してください
   - この週で最も心に残る出来事を「」で引用してください（2つ以上推奨）
   - その出来事がなぜ大切だったのか、言葉にしてあげてください
   - 「素敵な時間でしたね」「お疲れさまでした」など温かい言葉で締めてください
   - ※「今週」「来週」ではなく「この週」「次の週」と表現してください

2. patternsでは：
   - ユーザー自身が気づいていなさそうな「発見」を提供してください
   - 日記の言葉を必ず引用してください（examples必須）
   - 「〜かもしれませんね」という柔らかいトーンで
   - 各パターン80-120文字でしっかり説明してください

3. questionでは：
   - 「次の週、これをやってみませんか？」という具体的な提案をしてください
   - 日記に登場した人・場所・活動を使ってください
   - なぜその提案をするのか、背景も一言添えてください
   - ※「来週」ではなく「次の週」と表現してください`;
}

/**
 * 日記エントリーから深い分析のヒントを生成
 */
function generateAnalysisHints(entries: GenerateWeeklyInsightRequest['entries']): string {
  const hints: string[] = [];

  // 良かったことに登場する人物を抽出
  const peoplePattern = /妻|夫|子ども|息子|娘|友人|友達|親|母|父|同僚|上司|部下|先輩|後輩|彼|彼女|パートナー|家族/g;
  const allGoodTimes = entries.map(e => e.goodTime).join(' ');
  const peopleMatches = allGoodTimes.match(peoplePattern);
  if (peopleMatches && peopleMatches.length > 0) {
    const uniquePeople = [...new Set(peopleMatches)];
    hints.push(`【人間関係】「良かったこと」に登場する人物: ${uniquePeople.join('、')}（${peopleMatches.length}回言及）→ 人との時間が幸福の源泉かも`);
  }

  // 良かったことに登場する活動・場所を抽出
  const activityPattern = /運動|散歩|ランニング|ジム|読書|映画|音楽|料理|掃除|仕事|勉強|カフェ|レストラン|公園|旅行|買い物/g;
  const activityMatches = allGoodTimes.match(activityPattern);
  if (activityMatches && activityMatches.length > 0) {
    const uniqueActivities = [...new Set(activityMatches)];
    hints.push(`【活動】喜びを感じた活動: ${uniqueActivities.join('、')}`);
  }

  // 後悔のキーワードを抽出（より詳細に）
  const regretKeywords = /夜更かし|先延ばし|だらだら|無駄|スマホ|SNS|ゲーム|二度寝|寝坊|食べ過ぎ|飲み過ぎ|Netflix|YouTube|動画|怒|イライラ|集中できな/g;
  const allRegrets = entries.map(e => e.wastedTime).join(' ');
  const regretMatches = allRegrets.match(regretKeywords);
  if (regretMatches && regretMatches.length > 0) {
    const uniqueRegrets = [...new Set(regretMatches)];
    const regretCount = regretMatches.length;
    hints.push(`【後悔パターン】${uniqueRegrets.join('、')}（計${regretCount}回）→ この裏にある「本当はこうしたかった」を探ってください`);
  }

  // 達成感に関連するキーワード
  const achievementPattern = /できた|終わった|達成|完了|成功|うまくいった|褒められた|感謝された/g;
  const achievementMatches = allGoodTimes.match(achievementPattern);
  if (achievementMatches && achievementMatches.length > 0) {
    hints.push(`【達成感】達成・完了に関する言及が${achievementMatches.length}回 → 「やり遂げる」ことに喜びを感じるタイプかも`);
  }

  // 感情表現を抽出
  const emotionPattern = /嬉しい|楽しい|幸せ|安心|ホッと|リラックス|充実|満足|ワクワク/g;
  const allText = entries.map(e => `${e.goodTime} ${e.tomorrow}`).join(' ');
  const emotionMatches = allText.match(emotionPattern);
  if (emotionMatches && emotionMatches.length > 0) {
    const uniqueEmotions = [...new Set(emotionMatches)];
    hints.push(`【感情】よく使われる感情表現: ${uniqueEmotions.join('、')}`);
  }

  if (hints.length === 0) {
    hints.push('特定のパターンが見つけにくい場合は、ユーザーの言葉遣いや表現の傾向、文章の長さの変化に注目してください');
  }

  return hints.join('\n');
}

/**
 * 「明日大切にしたいこと」→ 翌日の「良かったこと」の連続性を分析
 */
function analyzeIntentionToAction(entries: GenerateWeeklyInsightRequest['entries']): string {
  const analyses: string[] = [];
  let successCount = 0;
  let totalChecked = 0;

  for (let i = 0; i < entries.length - 1; i++) {
    const tomorrow = entries[i].tomorrow;
    const nextGoodTime = entries[i + 1]?.goodTime;

    if (tomorrow && tomorrow.length > 3 && nextGoodTime && nextGoodTime.length > 3) {
      totalChecked++;

      // 簡易的な類似性チェック（共通するキーワードがあるか）
      const tomorrowWords = tomorrow.split(/[\s、。,．・]/);
      const goodTimeWords = nextGoodTime.split(/[\s、。,．・]/);
      const commonWords = tomorrowWords.filter(w => w.length > 1 && goodTimeWords.some(g => g.includes(w) || w.includes(g)));

      if (commonWords.length > 0) {
        successCount++;
        if (analyses.length < 2) {
          analyses.push(`  - ${entries[i].date}: 「${tomorrow.slice(0, 20)}...」→ 翌日「${nextGoodTime.slice(0, 20)}...」（実現の可能性あり）`);
        }
      }
    }
  }

  if (totalChecked === 0) {
    return '';
  }

  const successRate = Math.round((successCount / totalChecked) * 100);
  let summary = `【意図→行動の分析】\n`;
  summary += `「明日大切にしたいこと」が翌日に反映されていそうな日: ${successCount}/${totalChecked}日（${successRate}%）\n`;

  if (successRate >= 50) {
    summary += `→ 意図を行動に移す力が高いです。これを活かしたquestionを考えてください。\n`;
  } else if (successRate > 0) {
    summary += `→ 意図と行動のギャップに注目。patternsで「intention_action」タイプを検討してください。\n`;
  }

  if (analyses.length > 0) {
    summary += analyses.join('\n');
  }

  return summary;
}

/**
 * 週次インサイトのAIレスポンスをパース
 * 不完全なJSONでも可能な限りデータを抽出する
 */
function parseWeeklyInsightResponse(response: string): {
  summary: string;
  patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
    frequency?: number;
  }>;
  question: string;
} | null {
  try {
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();

    // まず完全なJSONとしてパースを試みる
    try {
      const parsed = JSON.parse(cleanedResponse);
      if (parsed && parsed.summary && Array.isArray(parsed.patterns)) {
        return {
          summary: parsed.summary,
          patterns: parsed.patterns.map((p: Record<string, unknown>) => ({
            type: String(p.type || 'positive_theme'),
            title: String(p.title || ''),
            description: String(p.description || ''),
            examples: Array.isArray(p.examples) ? p.examples : undefined,
            frequency: typeof p.frequency === 'number' ? p.frequency : undefined,
          })),
          question: parsed.question || '',
        };
      }
    } catch {
      // 完全なJSONパースに失敗した場合、部分的にデータを抽出
      console.log('[parseWeeklyInsightResponse] Full JSON parse failed, attempting partial extraction...');
    }

    // 不完全なJSONからデータを部分的に抽出する
    return extractPartialInsightData(cleanedResponse);
  } catch (error) {
    console.error('[parseWeeklyInsightResponse] Extraction failed:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * 不完全なJSONから部分的にデータを抽出
 */
function extractPartialInsightData(response: string): {
  summary: string;
  patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
    frequency?: number;
  }>;
  question: string;
} | null {
  // summaryを抽出
  const summaryMatch = response.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const summary = summaryMatch ? summaryMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"') : '';

  if (!summary) {
    console.error('[extractPartialInsightData] No summary found');
    return null;
  }

  // patternsを抽出（より堅牢な方法）
  const patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
    frequency?: number;
  }> = [];

  // 各パターンブロックを正規表現で抽出
  const patternBlockRegex = /\{\s*"type"\s*:\s*"([^"]+)"\s*,\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"description"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let patternMatch;

  while ((patternMatch = patternBlockRegex.exec(response)) !== null) {
    const type = patternMatch[1];
    const title = patternMatch[2].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    const description = patternMatch[3].replace(/\\n/g, '\n').replace(/\\"/g, '"');

    // このパターンに対応するexamplesとfrequencyを抽出
    const afterPattern = response.slice(patternMatch.index + patternMatch[0].length);

    // examplesを抽出（次のパターンまたはpatternsの終わりまで）
    const examples: Array<{ date: string; quote: string }> = [];
    const exampleRegex = /"date"\s*:\s*"([^"]+)"\s*,\s*"quote"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    const examplesSection = afterPattern.split(/\{\s*"type"/)[0]; // 次のパターンまで
    let exampleMatch;

    while ((exampleMatch = exampleRegex.exec(examplesSection)) !== null) {
      examples.push({
        date: exampleMatch[1],
        quote: exampleMatch[2].replace(/\\n/g, '\n').replace(/\\"/g, '"'),
      });
    }

    // frequencyを抽出
    const frequencyMatch = examplesSection.match(/"frequency"\s*:\s*(\d+)/);
    const frequency = frequencyMatch ? parseInt(frequencyMatch[1], 10) : undefined;

    patterns.push({
      type,
      title,
      description,
      examples: examples.length > 0 ? examples : undefined,
      frequency,
    });
  }

  // questionを抽出（最後に出現するものを取得）
  const questionMatches = response.match(/"question"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  let question = '';
  if (questionMatches) {
    question = questionMatches[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }

  // 最低限の検証
  if (summary && patterns.length > 0) {
    console.log(`[extractPartialInsightData] Extracted: summary=${summary.length}chars, patterns=${patterns.length}, question=${question ? 'yes' : 'no'}`);
    return {
      summary,
      patterns,
      question: question || '今週発見したパターンを、来週どう活かしたいですか？',
    };
  }

  return null;
}

/**
 * フォールバック用の週次インサイトを生成
 * AIが利用できない場合でも、ユーザーに価値を提供する
 */
function generateFallbackWeeklyInsight(request: GenerateWeeklyInsightRequest): WeeklyInsightResponse {
  const { entries, remainingYears, weekStartDate, weekEndDate } = request;

  // remainingYearsを適切にフォーマット（小数点以下1桁）
  const formattedYears = Math.round(remainingYears * 10) / 10;

  // 日記から最も内容の充実したエントリーを探す
  let bestGoodEntry: { date: string; content: string } | null = null;
  let bestRegretEntry: { date: string; content: string } | null = null;

  for (const entry of entries) {
    if (entry.goodTime && entry.goodTime.length > (bestGoodEntry?.content.length || 0)) {
      bestGoodEntry = { date: entry.date, content: entry.goodTime };
    }
    if (entry.wastedTime && entry.wastedTime.length > (bestRegretEntry?.content.length || 0)) {
      bestRegretEntry = { date: entry.date, content: entry.wastedTime };
    }
  }

  // 人物が登場しているか確認
  const peoplePattern = /妻|夫|子ども|息子|娘|友人|友達|親|母|父|同僚|家族/g;
  const allGoodTimes = entries.map(e => e.goodTime).join(' ');
  const peopleMatches = allGoodTimes.match(peoplePattern);
  const hasPeopleTheme = peopleMatches && peopleMatches.length > 0;

  // サマリーを生成（時制に注意：「今週」「来週」は使わない）
  let summary: string;
  if (bestGoodEntry) {
    const quote = bestGoodEntry.content.slice(0, 25) + (bestGoodEntry.content.length > 25 ? '...' : '');
    summary = `${weekStartDate.replace(/-/g, '/')}〜${weekEndDate.replace(/-/g, '/')}の1週間、${entries.length}日分の振り返りお疲れさまでした。「${quote}」など、${hasPeopleTheme ? '大切な人との時間' : '充実した時間'}を過ごせた週でしたね。残り約${formattedYears}年の中で、こうした時間を積み重ねていけますように。`;
  } else {
    summary = `${weekStartDate.replace(/-/g, '/')}〜${weekEndDate.replace(/-/g, '/')}の1週間、${entries.length}日分の振り返りお疲れさまでした。毎日自分の時間と向き合うことは、残り約${formattedYears}年をより豊かにするための大切な習慣です。次の週もこの調子で続けていきましょう。`;
  }

  // パターンを生成
  const fallbackPatterns: WeeklyInsightResponse['patterns'] = [];

  // パターン1: 振り返りの習慣
  fallbackPatterns.push({
    type: 'time_awareness',
    title: '振り返りの習慣化',
    description: `この週は${entries.length}日間、自分の時間と向き合えました。この「立ち止まって考える」習慣が、日々の選択を少しずつ変えていきます。継続することで、より充実した時間の使い方が見えてくるはずです。`,
    examples: bestGoodEntry ? [{ date: bestGoodEntry.date, quote: bestGoodEntry.content.slice(0, 40) }] : [{ date: entries[0]?.date || '', quote: '振り返りを続けている' }],
    frequency: entries.length,
  });

  // パターン2: 人との時間（該当する場合）
  if (hasPeopleTheme && peopleMatches) {
    const uniquePeople = [...new Set(peopleMatches)];
    fallbackPatterns.push({
      type: 'relationship',
      title: '人との時間を大切に',
      description: `「良かったこと」に${uniquePeople.join('、')}が登場しています。人との繋がりがあなたの幸せの源泉かもしれませんね。こうした時間を意識的に増やすと、より充実した日々になりそうです。`,
      examples: bestGoodEntry ? [{ date: bestGoodEntry.date, quote: bestGoodEntry.content.slice(0, 40) }] : undefined,
      frequency: peopleMatches.length,
    });
  }

  // パターン3: 成長への気づき（後悔がある場合）
  if (bestRegretEntry && bestRegretEntry.content.length > 5) {
    fallbackPatterns.push({
      type: 'growth_area',
      title: '成長への気づき',
      description: `「${bestRegretEntry.content.slice(0, 20)}${bestRegretEntry.content.length > 20 ? '...' : ''}」など、改善したい点にも目を向けられています。後悔を言葉にできること自体が、変化への第一歩です。`,
      examples: [{ date: bestRegretEntry.date, quote: bestRegretEntry.content.slice(0, 40) }],
    });
  }

  // 問いかけを生成（時制に注意：「来週」は使わない）
  let question: string;
  if (hasPeopleTheme) {
    question = 'この週に会えた人に、次の週も連絡してみませんか？ちょっとしたLINEでも、繋がりは深まります。';
  } else if (bestGoodEntry) {
    question = `この週「良かった」と感じたことを、次の週ももう一度やってみませんか？同じ喜びを再現できるかもしれません。`;
  } else {
    question = '次の週は「これができて良かった」と思える時間を、1つ意識的に作ってみませんか？';
  }

  return {
    summary,
    patterns: fallbackPatterns,
    question,
    generatedAt: new Date().toISOString(),
    modelVersion: 'fallback',
  };
}

/**
 * 週次インサイト生成エンドポイント
 */
export const generateWeeklyInsight = onCall(
  {
    secrets: [geminiApiKey, anthropicApiKey],
    region: 'asia-northeast1',
    memory: '256MiB',
    timeoutSeconds: 120, // 週次分析は時間がかかる可能性があるため長めに
  },
  async (request) => {
    // 認証チェック
    if (!request.auth) {
      throw new HttpsError(
        'unauthenticated',
        '認証が必要です。ログインしてから再度お試しください。'
      );
    }

    const data = request.data as GenerateWeeklyInsightRequest;

    // 入力バリデーション
    if (!data || typeof data !== 'object') {
      throw new HttpsError('invalid-argument', '無効なリクエストデータです。');
    }

    const { entries, currentAge, remainingYears, remainingDays } = data;

    // 必須フィールドのチェック
    if (
      !Array.isArray(entries) ||
      entries.length === 0 ||
      typeof currentAge !== 'number' ||
      typeof remainingYears !== 'number' ||
      typeof remainingDays !== 'number'
    ) {
      throw new HttpsError('invalid-argument', '必要な情報が不足しています。');
    }

    // 最低記録数のチェック（5日以上を推奨）
    if (entries.length < 3) {
      throw new HttpsError(
        'failed-precondition',
        '週次インサイトを生成するには、最低3日分の記録が必要です。'
      );
    }

    const apiKeys = { gemini: geminiApiKey.value(), claude: anthropicApiKey.value() };

    if (!hasLlmApiKey(apiKeys)) {
      console.error(`${activeApiKeyName()} is not configured`);
      return generateFallbackWeeklyInsight(data);
    }

    try {
      const userPrompt = generateWeeklyInsightUserPrompt(data);

      const generated = await generateJson({
        label: 'generateWeeklyInsight',
        systemPrompt: WEEKLY_INSIGHT_SYSTEM_PROMPT,
        userPrompt,
        schema: {
          type: 'object',
          properties: {
            summary: {
              type: 'string',
              description: 'この週のハイライトと温かい締め（150-220文字）。対象期間を明記し、日記の言葉を「」で2つ以上引用する'
            },
            patterns: {
              type: 'array',
              description: '発見したパターン（2-3個）。深い洞察とexamples必須',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['positive_theme', 'growth_area', 'time_awareness', 'relationship', 'self_care', 'intention_action']
                  },
                  title: {
                    type: 'string',
                    description: 'パターンのタイトル（8-15文字）'
                  },
                  description: {
                    type: 'string',
                    description: 'パターンの説明（80-120文字）。日記の言葉を「」で引用し、深い洞察を提供'
                  },
                  examples: {
                    type: 'array',
                    description: '引用例（1-2個、必須）',
                    items: {
                      type: 'object',
                      properties: {
                        date: { type: 'string' },
                        quote: { type: 'string' },
                      },
                      required: ['date', 'quote'],
                    },
                  },
                  frequency: {
                    type: 'integer',
                    description: '出現回数'
                  },
                },
                required: ['type', 'title', 'description', 'examples'],
              },
            },
            question: {
              type: 'string',
              description: '次の週への具体的なアクション提案（60-100文字）。背景説明 + 「〜してみませんか？」の形式で'
            },
          },
          required: ['summary', 'patterns', 'question'],
        },
        temperature: 0.8,
        maxOutputTokens: 8192,
        timeoutMs: 100_000, // 関数のタイムアウト（120秒）内に収める
        apiKeys,
        geminiModel: DEFAULT_GEMINI_MODEL,
        geminiPromptMode: 'combined',
      });

      // プロンプト自体がブロックされた場合
      if (generated.finishReason === 'BLOCKED') {
        return generateFallbackWeeklyInsight(data);
      }

      const content = generated.content;

      if (!content) {
        console.error('[generateWeeklyInsight] Empty response');
        return generateFallbackWeeklyInsight(data);
      }

      console.log('[generateWeeklyInsight] Response length:', content.length, 'chars');

      const parsed = parseWeeklyInsightResponse(content);

      if (!parsed) {
        console.error('[generateWeeklyInsight] Failed to parse response:', content.length);
        return generateFallbackWeeklyInsight(data);
      }

      const result: WeeklyInsightResponse = {
        summary: parsed.summary,
        patterns: parsed.patterns,
        question: parsed.question,
        generatedAt: new Date().toISOString(),
        modelVersion: generated.modelVersion,
      };

      console.log('[generateWeeklyInsight] Success');
      return result;
    } catch (error) {
      console.error('[generateWeeklyInsight] Error:', error instanceof Error ? error.name : 'unknown');
      return generateFallbackWeeklyInsight(data);
    }
  }
);

// ============================================================
// 週次インサイト V2（想い→行動の可視化）
// ============================================================

/**
 * 週間インサイトV2用システムプロンプト
 * 3セクション構成：意図追跡 + パターン + アクション
 */
const WEEKLY_INSIGHT_SYSTEM_PROMPT_V2 = `あなたは「PivotLog」の週間リフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは毎日3つの問いに答えています：
- ✨ 今日、時間を使えてよかったこと
- 💭 今日、時間の使い方で後悔していること
- 🌅 明日、大切にしたいこと

【週間インサイトV2の核心価値】
「明日大切にしたいこと」に書いた想いが、実際の行動に繋がっている瞬間を発見し、祝福する。
これは週間単位だからこそできる追跡です。日次では早すぎ、月次では遅すぎます。

【重要：時制について】
ユーザーは「その週が終わった後」にインサイトを見ます。「今週」「来週」ではなく「この週」「次の週」と表現してください。

【3セクションの役割】

■ セクション1: intentionToAction（想いを行動に変えた瞬間）
- 「明日大切にしたいこと」→ その後の「良かったこと」への繋がりを見つける
- 翌日だけでなく、週内のどこかで実現していればOK
- 完全一致ではなく「意味的な繋がり」を見る
  例: 「家族との時間を大切に」→「子供と公園で遊んだ」= マッチ
  例: 「早起きしたい」→「朝の時間を有効活用」= マッチ
  例: 「健康に気をつける」→「野菜を多めに食べた」= マッチ
- achievedには達成した意図のみ（未達成は表示しない）
- successAnalysis: なぜ達成できたかを分析（80-100字）。再現性を高めるヒントを
- celebration: 祝福のコメント（50-80字）。数を強調せず、流れの良さを褒める
- 達成が0件の場合: achieved配列を空に、successAnalysisとcelebrationは空文字

■ セクション2: patterns（発見されたパターン）
- 2つ必ず生成
- 各パターンは100-150字でしっかり説明
- 必ず引用（examples）を2つ含める
- insight: なぜこのパターンが生まれるかの深掘り
- 達成が0件の場合は、パターンをより充実させる（120-180字）

■ セクション3: actionSuggestion（来週へのアクション）
- 日記に書かれていた「やりたいこと」から自然に提案
- mainSuggestion.action: 具体的なアクション
- mainSuggestion.reason: なぜこのアクションが効果的か（50-80字）
- mainSuggestion.suggestedTiming: 具体的なタイミング（「水曜の朝」など）
- keepDoing: この週で良かった習慣があれば（任意）

【トーン】
- 温かく、親しみを込めて
- 「〜ですね」「〜かもしれませんね」
- 批判・説教は絶対にしない
- 「未達成」「できなかった」という言葉は使わない
- スコアや数字で評価しない

【絶対に避けること】
- 「今週」「来週」という時制表現
- パーセンテージや達成率の言及
- 未達成の意図のリストアップ
- examplesのないpattern`;

/**
 * 週間インサイトV2のレスポンス型
 */
interface WeeklyInsightResponseV2 {
  intentionToAction: {
    achieved: Array<{
      intentionDate: string;
      intention: string;
      achievedDate: string;
      achievement: string;
    }>;
    successAnalysis: string;
    celebration: string;
  };
  patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples: Array<{ date: string; quote: string }>;
    insight: string;
  }>;
  actionSuggestion: {
    mainSuggestion: {
      action: string;
      reason: string;
      suggestedTiming: string;
    };
    keepDoing?: string;
  };
  generatedAt: string;
  modelVersion: string;
  schemaVersion: 2;
}

/**
 * 週全体での意図→行動の追跡を分析（V2用）
 * 翌日だけでなく、週内のどこかで実現していれば検出
 */
function analyzeIntentionToActionV2(entries: GenerateWeeklyInsightRequest['entries']): {
  potentialMatches: Array<{
    intentionDate: string;
    intention: string;
    achievedDate: string;
    achievement: string;
    matchScore: number;
  }>;
  allTomorrows: Array<{ date: string; tomorrow: string }>;
} {
  const potentialMatches: Array<{
    intentionDate: string;
    intention: string;
    achievedDate: string;
    achievement: string;
    matchScore: number;
  }> = [];

  const allTomorrows: Array<{ date: string; tomorrow: string }> = [];

  // 全ての「明日大切にしたいこと」を収集
  for (const entry of entries) {
    if (entry.tomorrow && entry.tomorrow.length > 3) {
      allTomorrows.push({ date: entry.date, tomorrow: entry.tomorrow });
    }
  }

  // 各「明日大切にしたいこと」に対して、その後の「良かったこと」を検索
  for (const { date: intentionDate, tomorrow } of allTomorrows) {
    const intentionDateObj = new Date(intentionDate);

    for (const entry of entries) {
      const entryDateObj = new Date(entry.date);
      const daysDiff = Math.floor((entryDateObj.getTime() - intentionDateObj.getTime()) / (1000 * 60 * 60 * 24));

      // 意図の翌日から7日以内の良かったことを対象
      if (daysDiff > 0 && daysDiff <= 7 && entry.goodTime && entry.goodTime.length > 3) {
        // 意味的な類似性をチェック
        const matchScore = calculateSemanticSimilarity(tomorrow, entry.goodTime);

        if (matchScore > 0.3) {
          potentialMatches.push({
            intentionDate,
            intention: tomorrow,
            achievedDate: entry.date,
            achievement: entry.goodTime,
            matchScore,
          });
        }
      }
    }
  }

  // スコア順にソートして上位を返す
  potentialMatches.sort((a, b) => b.matchScore - a.matchScore);

  return { potentialMatches: potentialMatches.slice(0, 5), allTomorrows };
}

/**
 * 簡易的な意味的類似性計算
 */
function calculateSemanticSimilarity(intention: string, goodTime: string): number {
  // キーワードベースのマッチング
  const intentionWords = intention.toLowerCase().split(/[\s、。,．・]/);
  const goodTimeWords = goodTime.toLowerCase().split(/[\s、。,．・]/);

  // 共通キーワードを探す
  let matchCount = 0;
  for (const iWord of intentionWords) {
    if (iWord.length <= 1) continue;
    for (const gWord of goodTimeWords) {
      if (gWord.length <= 1) continue;
      if (iWord.includes(gWord) || gWord.includes(iWord)) {
        matchCount++;
        break;
      }
    }
  }

  // 関連キーワードのマッピング
  const relatedKeywords: { [key: string]: string[] } = {
    '早起き': ['朝', '起き', '午前', '6時', '7時'],
    '運動': ['散歩', 'ジム', 'ランニング', '体', '歩'],
    '読書': ['本', '読', 'ページ'],
    '家族': ['子ども', '妻', '夫', '親', '息子', '娘'],
    '健康': ['野菜', '運動', '睡眠', '体調'],
    '勉強': ['学', '読', '練習', '覚え'],
    '休': ['ゆっくり', 'リラックス', '寝', 'のんびり'],
  };

  for (const [key, related] of Object.entries(relatedKeywords)) {
    const hasIntentionKey = intention.includes(key) || related.some(r => intention.includes(r));
    const hasGoodTimeKey = goodTime.includes(key) || related.some(r => goodTime.includes(r));
    if (hasIntentionKey && hasGoodTimeKey) {
      matchCount += 2;
    }
  }

  // スコアを正規化（0-1）
  const totalWords = Math.max(intentionWords.filter(w => w.length > 1).length, 1);
  return Math.min(matchCount / totalWords, 1);
}

/**
 * 週次インサイトV2用ユーザープロンプトを生成
 */
function generateWeeklyInsightV2UserPrompt(request: GenerateWeeklyInsightRequest): string {
  const { entries, currentAge, remainingYears, remainingDays, weekStartDate, weekEndDate } = request;

  // 日記エントリーを整形
  const entriesText = entries
    .map((entry, index) => {
      const date = new Date(entry.date);
      const dayOfWeek = ['日', '月', '火', '水', '木', '金', '土'][date.getDay()];
      return `【${entry.date}（${dayOfWeek}）】Day ${index + 1}
✨ 良かったこと: ${entry.goodTime || '（記入なし）'}
💭 後悔していること: ${entry.wastedTime || '（記入なし）'}
🌅 明日大切にしたいこと: ${entry.tomorrow || '（記入なし）'}`;
    })
    .join('\n\n');

  // 意図→行動の分析
  const { potentialMatches, allTomorrows } = analyzeIntentionToActionV2(entries);

  let intentionHint = '';
  if (potentialMatches.length > 0) {
    intentionHint = `【意図→行動の候補（AIが最終判断）】
以下の繋がりが見つかりました。意味的に繋がっていると判断できるものをachievedに含めてください：
${potentialMatches.map(m => `- 「${m.intention.slice(0, 30)}」(${m.intentionDate}) → 「${m.achievement.slice(0, 30)}」(${m.achievedDate})`).join('\n')}`;
  } else {
    intentionHint = `【意図→行動の候補】
明確なマッチは見つかりませんでしたが、以下の「明日大切にしたいこと」が書かれていました。意味的に繋がる「良かったこと」があれば、achievedに含めてください：
${allTomorrows.slice(0, 3).map(t => `- 「${t.tomorrow.slice(0, 40)}」(${t.date})`).join('\n')}

繋がりが見つからない場合は、achieved配列を空にしてください。`;
  }

  // 深い分析のためのヒント
  const analysisHints = generateAnalysisHints(entries);

  return `【このユーザーについて】
${currentAge}歳。人生の目標を${currentAge + Math.round(remainingYears)}歳に設定。
残り約${Math.round(remainingYears)}年（${remainingDays.toLocaleString()}日）。

【この週の期間】
${weekStartDate.replace(/-/g, '/')} 〜 ${weekEndDate.replace(/-/g, '/')}
記録日数: ${entries.length}日分

【この週の日記】
${entriesText}

${intentionHint}

【深い分析のためのヒント】
${analysisHints}

【あなたへのお願い】

1. intentionToActionでは：
   - 上記の候補から、意味的に繋がっていると判断できるものをachievedに含めてください
   - 厳密な一致ではなく、意図が実現したと言えるかどうかで判断
   - 達成が見つかった場合、successAnalysisで「なぜ達成できたか」を分析（80-100字）
   - celebrationは数を強調せず、流れの良さを自然に褒める（50-80字）
   - 達成が0件の場合は、achieved配列を空に、successAnalysisとcelebrationは空文字

2. patternsでは：
   - 2つ必ず生成
   - 各100-150字でしっかり説明
   - 引用（examples）を2つ必ず含める
   - insightで「なぜこのパターンが生まれるか」を深掘り
   - 達成が0件の場合は、より充実した内容に（120-180字）

3. actionSuggestionでは：
   - 日記の「明日大切にしたいこと」から自然に提案
   - なぜ効果的かの理由を50-80字で
   - 具体的なタイミング（「水曜の朝」「週末の午後」など）
   - この週で良かった習慣があればkeepDoingに`;
}

/**
 * 週次インサイトV2生成エンドポイント
 */
export const generateWeeklyInsightV2 = onCall(
  {
    secrets: [geminiApiKey, anthropicApiKey],
    region: 'asia-northeast1',
    memory: '256MiB',
    timeoutSeconds: 120,
  },
  async (request) => {
    // 認証チェック
    if (!request.auth) {
      throw new HttpsError(
        'unauthenticated',
        '認証が必要です。ログインしてから再度お試しください。'
      );
    }

    const data = request.data as GenerateWeeklyInsightRequest;

    // 入力バリデーション
    if (!data || typeof data !== 'object') {
      throw new HttpsError('invalid-argument', '無効なリクエストデータです。');
    }

    const { entries, currentAge, remainingYears, remainingDays } = data;

    // 必須フィールドのチェック
    if (
      !Array.isArray(entries) ||
      entries.length === 0 ||
      typeof currentAge !== 'number' ||
      typeof remainingYears !== 'number' ||
      typeof remainingDays !== 'number'
    ) {
      throw new HttpsError('invalid-argument', '必要な情報が不足しています。');
    }

    // 最低記録数のチェック
    if (entries.length < 3) {
      throw new HttpsError(
        'failed-precondition',
        '週次インサイトを生成するには、最低3日分の記録が必要です。'
      );
    }

    // 利用制限チェック
    const uid = request.auth.uid;
    const weekKey = data.weekStartDate ? getWeekKeyFromDate(data.weekStartDate) : '';
    const [tier, weeklyUsageDoc] = await Promise.all([
      getUserSubscriptionTier(uid),
      db.collection('users').doc(uid).collection('usage').doc('weeklyInsight').get(),
    ]);

    const weeklyUsageData = weeklyUsageDoc.data() || {};
    const currentMonth = getCurrentYearMonth();
    const monthlyCount = weeklyUsageData?.monthlyUsage?.[currentMonth]?.count || 0;
    const hasExistingGeneration = !!weeklyUsageData?.generationHistory?.[weekKey];

    const limitResult = evaluateWeeklyInsightLimit(tier, { monthlyCount, hasExistingGeneration });
    if (!limitResult.allowed) {
      throw new HttpsError(
        'resource-exhausted',
        limitResult.errorCode === 'MONTHLY_LIMIT_REACHED'
          ? `無料プランでは月${AI_USAGE_LIMITS.freeWeeklyInsightLimit}回まで週間ふりかえり機能をご利用いただけます。`
          : '無料プランでは週間ふりかえりの再生成はご利用いただけません。',
        { code: limitResult.errorCode, ...limitResult.details }
      );
    }

    const isRegenerate = hasExistingGeneration;

    const apiKeys = { gemini: geminiApiKey.value(), claude: anthropicApiKey.value() };

    if (!hasLlmApiKey(apiKeys)) {
      console.error(`${activeApiKeyName()} is not configured`);
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV2(data);
    }

    try {
      const userPrompt = generateWeeklyInsightV2UserPrompt(data);

      const generated = await generateJson({
        label: 'generateWeeklyInsightV2',
        systemPrompt: WEEKLY_INSIGHT_SYSTEM_PROMPT_V2,
        userPrompt,
        schema: {
          type: 'object',
          properties: {
            intentionToAction: {
              type: 'object',
              properties: {
                achieved: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      intentionDate: { type: 'string' },
                      intention: { type: 'string' },
                      achievedDate: { type: 'string' },
                      achievement: { type: 'string' },
                    },
                    required: ['intentionDate', 'intention', 'achievedDate', 'achievement'],
                  },
                },
                successAnalysis: { type: 'string' },
                celebration: { type: 'string' },
              },
              required: ['achieved', 'successAnalysis', 'celebration'],
            },
            patterns: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['positive_theme', 'growth_area', 'time_awareness', 'relationship', 'self_care', 'work_life', 'intention_action'],
                  },
                  title: { type: 'string' },
                  description: { type: 'string' },
                  examples: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        date: { type: 'string' },
                        quote: { type: 'string' },
                      },
                      required: ['date', 'quote'],
                    },
                  },
                  insight: { type: 'string' },
                },
                required: ['type', 'title', 'description', 'examples', 'insight'],
              },
            },
            actionSuggestion: {
              type: 'object',
              properties: {
                mainSuggestion: {
                  type: 'object',
                  properties: {
                    action: { type: 'string' },
                    reason: { type: 'string' },
                    suggestedTiming: { type: 'string' },
                  },
                  required: ['action', 'reason', 'suggestedTiming'],
                },
                keepDoing: { type: 'string' },
              },
              required: ['mainSuggestion'],
            },
          },
          required: ['intentionToAction', 'patterns', 'actionSuggestion'],
        },
        temperature: 0.8,
        maxOutputTokens: 8192,
        timeoutMs: 100_000, // 関数のタイムアウト（120秒）内に収める
        apiKeys,
        geminiModel: DEFAULT_GEMINI_MODEL,
        geminiPromptMode: 'combined',
      });

      // プロンプト自体がブロックされた場合
      if (generated.finishReason === 'BLOCKED') {
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV2(data);
      }

      const content = generated.content;

      if (!content) {
        console.error('[generateWeeklyInsightV2] Empty response');
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV2(data);
      }

      console.log('[generateWeeklyInsightV2] Response length:', content.length, 'chars');

      const parsed = parseWeeklyInsightV2Response(content);

      if (!parsed) {
        console.error('[generateWeeklyInsightV2] Failed to parse response');
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV2(data);
      }

      const result: WeeklyInsightResponseV2 = {
        intentionToAction: parsed.intentionToAction,
        patterns: parsed.patterns,
        actionSuggestion: parsed.actionSuggestion,
        generatedAt: new Date().toISOString(),
        modelVersion: generated.modelVersion,
        schemaVersion: 2,
      };

      console.log('[generateWeeklyInsightV2] Success');

      // 利用記録を更新（エラーでも生成結果は返却する）
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);

      return result;
    } catch (error) {
      console.error('[generateWeeklyInsightV2] Error:', error instanceof Error ? error.name : 'unknown');
      // 402（課金停止）は定型文で埋めず、回数も消費させない
      if (error instanceof HttpsError) {
        throw error;
      }
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV2(data);
    }
  }
);

/**
 * 週次インサイトV2のレスポンスをパース
 */
function parseWeeklyInsightV2Response(response: string): {
  intentionToAction: WeeklyInsightResponseV2['intentionToAction'];
  patterns: WeeklyInsightResponseV2['patterns'];
  actionSuggestion: WeeklyInsightResponseV2['actionSuggestion'];
} | null {
  try {
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();

    const parsed = JSON.parse(cleanedResponse);

    if (!parsed || !parsed.intentionToAction || !Array.isArray(parsed.patterns) || !parsed.actionSuggestion) {
      return null;
    }

    return {
      intentionToAction: {
        achieved: Array.isArray(parsed.intentionToAction.achieved)
          ? parsed.intentionToAction.achieved.map((a: Record<string, unknown>) => ({
              intentionDate: String(a.intentionDate || ''),
              intention: String(a.intention || ''),
              achievedDate: String(a.achievedDate || ''),
              achievement: String(a.achievement || ''),
            }))
          : [],
        successAnalysis: String(parsed.intentionToAction.successAnalysis || ''),
        celebration: String(parsed.intentionToAction.celebration || ''),
      },
      patterns: parsed.patterns.map((p: Record<string, unknown>) => ({
        type: String(p.type || 'positive_theme'),
        title: String(p.title || ''),
        description: String(p.description || ''),
        examples: Array.isArray(p.examples)
          ? p.examples.map((e: Record<string, unknown>) => ({
              date: String(e.date || ''),
              quote: String(e.quote || ''),
            }))
          : [],
        insight: String(p.insight || ''),
      })),
      actionSuggestion: {
        mainSuggestion: {
          action: String(parsed.actionSuggestion?.mainSuggestion?.action || ''),
          reason: String(parsed.actionSuggestion?.mainSuggestion?.reason || ''),
          suggestedTiming: String(parsed.actionSuggestion?.mainSuggestion?.suggestedTiming || ''),
        },
        keepDoing: parsed.actionSuggestion?.keepDoing ? String(parsed.actionSuggestion.keepDoing) : undefined,
      },
    };
  } catch (error) {
    console.error('[parseWeeklyInsightV2Response] Parse error:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * V2フォールバック生成
 */
function generateFallbackWeeklyInsightV2(request: GenerateWeeklyInsightRequest): WeeklyInsightResponseV2 {
  const { entries, weekStartDate, weekEndDate } = request;

  // 最も良かったことを探す
  const bestEntry = entries.reduce((best, entry) => {
    if (!best || (entry.goodTime && entry.goodTime.length > (best.goodTime?.length || 0))) {
      return entry;
    }
    return best;
  }, entries[0]);

  // 人間関係に関連するキーワードがあるか
  const allGoodTimes = entries.map(e => e.goodTime).join(' ');
  const hasPeopleTheme = /妻|夫|子ども|友人|家族|親|同僚/.test(allGoodTimes);

  return {
    intentionToAction: {
      achieved: [],
      successAnalysis: '',
      celebration: '',
    },
    patterns: [
      {
        type: hasPeopleTheme ? 'relationship' : 'positive_theme',
        title: hasPeopleTheme ? '人との繋がり' : '日々の小さな喜び',
        description: hasPeopleTheme
          ? `この週の日記には、大切な人と過ごす時間への喜びが綴られています。「${bestEntry.goodTime?.slice(0, 30) || ''}」のように、誰かとの時間があなたの幸福の大きな源泉のようです。`
          : `この週は${entries.length}日分の振り返りを記録できました。「${bestEntry.goodTime?.slice(0, 30) || ''}」のように、日々の中に喜びを見つけられていますね。`,
        examples: [
          { date: bestEntry.date, quote: bestEntry.goodTime?.slice(0, 50) || '' },
          ...(entries[1]?.goodTime ? [{ date: entries[1].date, quote: entries[1].goodTime.slice(0, 50) }] : []),
        ],
        insight: hasPeopleTheme
          ? '人との繋がりに喜びを感じるのは、あなたが「関係性」を大切にしている証拠かもしれませんね。'
          : '記録を続けられていること自体が、日々を大切にしたいという願いの表れです。',
      },
      {
        type: 'time_awareness',
        title: '振り返りの習慣',
        description: `${weekStartDate}から${weekEndDate}の間、${entries.length}日分の振り返りを続けられました。この習慣が、あなたの時間への意識を高めているのではないでしょうか。`,
        examples: [
          { date: entries[0].date, quote: entries[0].goodTime?.slice(0, 50) || '' },
        ],
        insight: '毎日を言葉にすることで、時間の流れをより鮮明に感じられるようになります。',
      },
    ],
    actionSuggestion: {
      mainSuggestion: {
        action: '次の週も、1日の終わりに3つの問いに答える時間を作ってみませんか',
        reason: '振り返りの習慣が、日々の選択をより意識的なものにしてくれます',
        suggestedTiming: '毎晩寝る前の5分',
      },
      keepDoing: entries.length >= 5 ? '毎日の振り返り習慣' : undefined,
    },
    generatedAt: new Date().toISOString(),
    modelVersion: 'fallback',
    schemaVersion: 2,
  };
}

// ============================================================
// 週次インサイト V3（2026-09-19）
// 3項目構成：良かったこと／変えたいこと／来週、やりとげたいこと
// 入力は日記に加えて、その週の習慣の達成状況と週の目標（サーバー側で Firestore から補完）
// ============================================================

/** クライアントから任意で渡される習慣・週の目標（ローカルキャッシュが最新のことがあるため） */
interface WeeklyHabitDayInput {
  date: string;
  items: Array<{ title: string; completed: boolean }>;
}

interface WeeklyGoalInput {
  title: string;
  completed: boolean;
}

interface GenerateWeeklyInsightV3Request extends GenerateWeeklyInsightRequest {
  locale?: 'ja' | 'en';
  habits?: WeeklyHabitDayInput[];
  weeklyGoals?: WeeklyGoalInput[];
}

/** 項目ごとの見出し＋本文＋日記からの引用（引用は0〜2件） */
interface WeeklyInsightSectionV3 {
  headline: string;
  body: string;
  quotes: Array<{ date: string; quote: string }>;
}

/** 来週の目標候補（習慣タブの「今週、やりとげたいこと」へそのまま入る長さ） */
interface WeeklyGoalCandidateV3 {
  title: string;
  reason: string;
}

export interface WeeklyInsightResponseV3 {
  good: WeeklyInsightSectionV3;
  change: WeeklyInsightSectionV3;
  nextWeek: {
    body: string;
    candidates: WeeklyGoalCandidateV3[];
  };
  generatedAt: string;
  modelVersion: string;
  schemaVersion: 3;
}

/**
 * 習慣タブの目標と同じ制限（src/types/weeklyGoal.ts と揃える）。
 * title の長さはプロンプトで10〜20字を目安に短くさせ、ここでは習慣タブの入力上限（40字）を超えた分だけ切る
 */
const WEEKLY_GOAL_CANDIDATE_MAX = 3;
const WEEKLY_GOAL_CANDIDATE_TITLE_MAX = 40;

/** プロンプトに渡す習慣・週の目標のまとめ */
interface WeeklyHabitContext {
  /** 習慣名ごとの、登録した日数と達成した日数 */
  habits: Array<{ title: string; plannedDays: number; completedDays: number }>;
  /** 1つでも達成した日の数 */
  achievedDayCount: number;
  weeklyGoals: WeeklyGoalInput[];
}

export const WEEKLY_INSIGHT_SYSTEM_PROMPT_V3 = `あなたは「PivotLog」の週間リフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは毎日3つの問いに答えています：
- ✨ 今日、時間を使えてよかったこと
- 💭 今日、時間の使い方で後悔していること
- 🌅 明日、大切にしたいこと
また、習慣タブで「今日、やりとげたいこと」（1日最大3つ）と「今週、やりとげたいこと」（週に最大3つ）を記録しています。

【週間ふりかえりの目的】
1週間の日記と習慣の記録を読み、ユーザーが自分では気づきにくい流れを「気づき」として返す。
答えを押しつけず、選ぶのは本人。ちょっと先を歩いている先輩のような距離感で。

【重要：時制について】
ユーザーは「その週が終わった後」に読みます。「今週」ではなく「この週」、次の週は「来週」と表現してください。

【3つの項目】

■ good（良かったこと）
- この週で、時間の使い方がうまくいった流れを1つに絞って伝える
- 「明日、大切にしたいこと」に書いたことが、その後の「良かったこと」や習慣の達成として実現していたら、それを最優先で取り上げる（書いたことが行動になった、という発見は週単位でしか見つけられない）
- 習慣の達成があれば「〇〇が5日できていました」のように具体的な日数で添える
- headline: 20字以内の短い見出し
- body: 80〜140字。日記の言葉を根拠に、なぜうまくいったかまで触れる
- quotes: 日記からの引用を1〜2件（date は YYYY-MM-DD、quote は原文をそのまま30字以内で）

■ change（変えたいこと）
- 「後悔していること」に繰り返し出ている流れから、来週に向けて変えてみたいことを1つだけ
- 反省や指摘ではなく「〜かもしれませんね」「〜してみるのも一つ」という気づきの形で
- 習慣や週の目標で達成できなかったものを列挙しない。途切れた日、達成しなかった目標を数字で示さない
- headline: 20字以内
- body: 80〜140字
- quotes: 日記からの引用を0〜2件

■ nextWeek（来週、やりとげたいこと）
- body: 来週に向けたひとこと（40〜80字）。候補を選ぶのは本人であることが伝わる柔らかさで
- candidates: 来週の目標の候補を最大3つ（0〜3件、必ず配列で返す）
  - title: 10〜20字を目安に、できるだけ短く（最長でも25字）。習慣タブのチェックリストに1行で収まる長さで、意味が変わらない範囲で言葉を削る
    - 判定に必要な条件（回数・曜日・時間帯）は残し、飾りの言葉・背景・目的・「〜してみる」「〜を心がける」などの語尾は title に入れない
    - 体言止めや短い動詞で締める（例：「平日3日、寝る前に読書」「水曜に1回ランニング」「気になる返信は朝に返す」）
    - 長い例と短い例：「平日3日、寝る前にスマホを置いて本を読む」→「平日3日、寝る前に読書」／「朝のうちに気になっている返信を済ませる」→「気になる返信は朝に返す」
    - 1週間のうちに「できた／できなかった」が判定できる具体的な行動であること
  - reason: 40〜70字。日記のどこから出てきた候補かが分かるように。title から削った背景や目的はこちらに書く
  - 候補の出どころは、「明日、大切にしたいこと」に何度も出ている想い、change で触れた変えたいこと、この週にうまくいって続けたい流れ、の3つ
  - この週の目標で完了したものは、そのまま繰り返すのではなく一歩進めた形か「続ける」形で
  - この週の目標で完了しなかったものは、責めずに小さくした形で候補に含めてよい（「小さくする」という言葉は使わない）

【トーン】
- 温かく、親しみを込めて。「〜ですね」「〜かもしれませんね」「焦らなくて大丈夫」
- 批判・説教・「〜すべき」「〜しましょう」は使わない
- 「未達成」「できなかった」「サボった」という言葉は使わない
- スコア・達成率・パーセンテージで評価しない
- 「人生を最大化」「生産性」などの意識高い系の言葉は使わない

【絶対に避けること】
- 「今週」という時制表現
- 未達成の列挙、達成率の言及
- 日記に書かれていないことの創作（引用は必ず原文から）
- 3つの項目で同じ話題を繰り返すこと`;

/**
 * Firestore から週の習慣（users/{uid}/habits/{date}）と週の目標（users/{uid}/weeklyGoals/{weekStartDate}）を読み、
 * クライアントから渡された分と合わせてプロンプト向けにまとめる。クライアント分を優先する（端末のキャッシュが最新のことがある）
 */
async function loadWeeklyHabitContext(
  userId: string,
  weekStartDate: string,
  weekEndDate: string,
  clientHabits: WeeklyHabitDayInput[] | undefined,
  clientGoals: WeeklyGoalInput[] | undefined
): Promise<WeeklyHabitContext> {
  const byDate = new Map<string, Array<{ title: string; completed: boolean }>>();
  for (const day of clientHabits ?? []) {
    if (typeof day?.date !== 'string' || !Array.isArray(day.items)) continue;
    byDate.set(
      day.date,
      day.items
        .filter((item) => typeof item?.title === 'string')
        .map((item) => ({ title: item.title, completed: item.completed === true }))
    );
  }

  let goals: WeeklyGoalInput[] | undefined = Array.isArray(clientGoals)
    ? clientGoals
        .filter((goal) => typeof goal?.title === 'string')
        .map((goal) => ({ title: goal.title, completed: goal.completed === true }))
    : undefined;

  try {
    const userDoc = db.collection('users').doc(userId);
    const [habitSnapshot, goalDoc] = await Promise.all([
      userDoc
        .collection('habits')
        .where('date', '>=', weekStartDate)
        .where('date', '<=', weekEndDate)
        .get(),
      goals ? Promise.resolve(null) : userDoc.collection('weeklyGoals').doc(weekStartDate).get(),
    ]);

    for (const doc of habitSnapshot.docs) {
      const data = doc.data();
      const date = typeof data.date === 'string' ? data.date : doc.id;
      if (byDate.has(date) || !Array.isArray(data.items)) continue;
      byDate.set(
        date,
        data.items
          .filter((item: Record<string, unknown>) => typeof item?.title === 'string')
          .map((item: Record<string, unknown>) => ({ title: String(item.title), completed: item.completed === true }))
      );
    }

    if (!goals && goalDoc?.exists) {
      const data = goalDoc.data();
      if (Array.isArray(data?.goals)) {
        goals = data.goals
          .filter((goal: Record<string, unknown>) => typeof goal?.title === 'string')
          .map((goal: Record<string, unknown>) => ({ title: String(goal.title), completed: goal.completed === true }));
      }
    }
    console.log(`[loadWeeklyHabitContext] habit days: ${byDate.size}, goals: ${goals?.length ?? 0}`);
  } catch (error) {
    console.warn('[loadWeeklyHabitContext] Firestore read failed, using client data only:', error);
  }

  const habitStats = new Map<string, { plannedDays: number; completedDays: number }>();
  let achievedDayCount = 0;
  for (const [date, items] of byDate) {
    if (date < weekStartDate || date > weekEndDate) continue;
    if (items.some((item) => item.completed)) achievedDayCount += 1;
    for (const item of items) {
      const title = item.title.trim();
      if (!title) continue;
      const stat = habitStats.get(title) ?? { plannedDays: 0, completedDays: 0 };
      stat.plannedDays += 1;
      if (item.completed) stat.completedDays += 1;
      habitStats.set(title, stat);
    }
  }

  return {
    habits: [...habitStats.entries()]
      .map(([title, stat]) => ({ title, ...stat }))
      .sort((a, b) => b.completedDays - a.completedDays || b.plannedDays - a.plannedDays),
    achievedDayCount,
    weeklyGoals: goals ?? [],
  };
}

/**
 * 週次インサイトV3用ユーザープロンプトを生成
 */
export function generateWeeklyInsightV3UserPrompt(
  request: GenerateWeeklyInsightV3Request,
  habitContext: WeeklyHabitContext
): string {
  const { entries, currentAge, remainingYears, remainingDays, weekStartDate, weekEndDate } = request;

  if (request.locale === 'en') {
    return JSON.stringify({
      weekStartDate, weekEndDate, currentAge, yearsUntilTargetAge: remainingYears,
      entries: journalFields(entries), habitContext,
    });
  }

  const entriesText = entries
    .map((entry) => {
      const [year, month, day] = entry.date.split('-').map(Number);
      const dayOfWeek = ['日', '月', '火', '水', '木', '金', '土'][new Date(year, month - 1, day).getDay()];
      return `【${entry.date}（${dayOfWeek}）】
✨ 良かったこと: ${entry.goodTime || '（記入なし）'}
💭 後悔していること: ${entry.wastedTime || '（記入なし）'}
🌅 明日大切にしたいこと: ${entry.tomorrow || '（記入なし）'}`;
    })
    .join('\n\n');

  const { potentialMatches, allTomorrows } = analyzeIntentionToActionV2(entries);
  const intentionHint = potentialMatches.length > 0
    ? `【「明日大切にしたいこと」が実現した候補（意味的に繋がるものだけ good で取り上げる）】
${potentialMatches.slice(0, 4).map((m) => `- 「${m.intention.slice(0, 30)}」(${m.intentionDate}) → 「${m.achievement.slice(0, 30)}」(${m.achievedDate})`).join('\n')}`
    : `【「明日大切にしたいこと」に書かれていたこと】
${allTomorrows.slice(0, 4).map((t) => `- 「${t.tomorrow.slice(0, 40)}」(${t.date})`).join('\n') || '- （記入なし）'}
その後の「良かったこと」や習慣の達成に繋がっていれば good で取り上げてください。見つからなければ無理に繋げないでください。`;

  const habitLines = habitContext.habits.length > 0
    ? habitContext.habits
        .map((habit) => `- 「${habit.title}」: 登録${habit.plannedDays}日のうち達成${habit.completedDays}日`)
        .join('\n')
    : '- （この週は習慣の記録なし）';
  const goalLines = habitContext.weeklyGoals.length > 0
    ? habitContext.weeklyGoals
        .map((goal) => `- 「${goal.title}」: ${goal.completed ? '完了' : '進行中のまま週が終わった'}`)
        .join('\n')
    : '- （この週の目標は未設定）';

  return `【このユーザーについて】
${currentAge}歳。人生の目標を${currentAge + Math.round(remainingYears)}歳に設定。
残り約${Math.round(remainingYears)}年（${remainingDays.toLocaleString()}日）。

【この週の期間】
${weekStartDate.replace(/-/g, '/')} 〜 ${weekEndDate.replace(/-/g, '/')}
日記の記録日数: ${entries.length}日分

【この週の日記】
${entriesText}

${intentionHint}

【この週の習慣（「今日、やりとげたいこと」）】
1つでも達成した日: ${habitContext.achievedDayCount}日
${habitLines}
※ 達成した日数は good で具体的に使ってよい。達成しなかった日数・項目は列挙しない

【この週の目標（「今週、やりとげたいこと」）】
${goalLines}
※ 完了したものは一歩進めるか続ける形で、進行中のまま終わったものは責めずに小さくした形で、来週の候補に活かしてよい

【あなたへのお願い】
1. good・change・nextWeek の3項目をJSONで返してください
2. quotes の quote は日記の原文からそのまま切り出し、date はその日記の日付にしてください
3. nextWeek.candidates は0〜3件。title は10〜20字を目安に短く（最長25字）、1週間で判定できる具体的な行動に。背景や目的は reason へ
4. 3項目で同じ話題を繰り返さないでください`;
}

/**
 * 週次インサイトV3のレスポンスをパース（候補は最大3件・40字に切りそろえる）
 */
export function parseWeeklyInsightV3Response(response: string, locale?: string): Omit<WeeklyInsightResponseV3, 'generatedAt' | 'modelVersion' | 'schemaVersion'> | null {
  try {
    const cleaned = response.replace(/```json\s*/gi, '').replace(/```\s*/gi, '').trim();
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || !parsed.good || !parsed.change || !parsed.nextWeek) {
      return null;
    }

    const toSection = (raw: Record<string, unknown>): WeeklyInsightSectionV3 => ({
      headline: String(raw.headline || '').trim(),
      body: String(raw.body || '').trim(),
      quotes: Array.isArray(raw.quotes)
        ? raw.quotes
            .filter((q: Record<string, unknown>) => q && typeof q.quote === 'string' && String(q.quote).trim())
            .slice(0, 2)
            .map((q: Record<string, unknown>) => ({ date: String(q.date || ''), quote: String(q.quote).trim() }))
        : [],
    });

    const good = toSection(parsed.good);
    const change = toSection(parsed.change);
    if (!good.body || !change.body) return null;

    const seen = new Set<string>();
    const candidates: WeeklyGoalCandidateV3[] = (Array.isArray(parsed.nextWeek.candidates) ? parsed.nextWeek.candidates : [])
      .filter((c: Record<string, unknown>) =>
        locale !== 'en' || (typeof c?.title === 'string' && c.title.trim().length <= WEEKLY_GOAL_CANDIDATE_TITLE_MAX))
      .map((c: Record<string, unknown>) => ({
        title: String(c?.title || '').trim().slice(0, WEEKLY_GOAL_CANDIDATE_TITLE_MAX),
        reason: String(c?.reason || '').trim(),
      }))
      .filter((c: WeeklyGoalCandidateV3) => {
        if (!c.title || seen.has(c.title)) return false;
        seen.add(c.title);
        return true;
      })
      .slice(0, WEEKLY_GOAL_CANDIDATE_MAX);

    return {
      good,
      change,
      nextWeek: {
        body: String(parsed.nextWeek.body || '').trim(),
        candidates,
      },
    };
  } catch (error) {
    console.error('[parseWeeklyInsightV3Response] Parse error:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * V3フォールバック生成（AIが使えないときの最小限の内容。習慣の達成があれば good に添える）
 */
function generateFallbackWeeklyInsightV3(
  request: GenerateWeeklyInsightV3Request,
  habitContext: WeeklyHabitContext
): WeeklyInsightResponseV3 {
  const { entries } = request;
  if (request.locale === 'en') return englishWeekFallback(entries, WEEKLY_GOAL_CANDIDATE_TITLE_MAX);
  const bestEntry = entries.reduce((best, entry) =>
    entry.goodTime && entry.goodTime.length > (best.goodTime?.length || 0) ? entry : best, entries[0]);
  const regretEntry = entries.find((entry) => entry.wastedTime && entry.wastedTime.trim());
  const topHabit = habitContext.habits.find((habit) => habit.completedDays > 0);
  const tomorrows = entries.map((entry) => entry.tomorrow?.trim()).filter((value): value is string => !!value);

  const candidates: WeeklyGoalCandidateV3[] = [];
  if (tomorrows.length > 0) {
    candidates.push({
      title: tomorrows[tomorrows.length - 1].slice(0, WEEKLY_GOAL_CANDIDATE_TITLE_MAX),
      reason: 'この週の「明日、大切にしたいこと」に書かれていた想いです。来週も持ち越してみるのも一つです。',
    });
  }
  if (topHabit) {
    candidates.push({
      title: `「${topHabit.title}」を続ける`.slice(0, WEEKLY_GOAL_CANDIDATE_TITLE_MAX),
      reason: `この週に${topHabit.completedDays}日できていた流れです。同じ調子で続けられそうです。`,
    });
  }

  return {
    good: {
      headline: topHabit ? '続いていた流れ' : '書き残せた1週間',
      body: topHabit
        ? `この週は「${topHabit.title}」が${topHabit.completedDays}日できていました。日記にも「${bestEntry.goodTime?.slice(0, 30) || ''}」のように、時間をうまく使えた瞬間が残っていますね。`
        : `この週は${entries.length}日分の振り返りを残せました。「${bestEntry.goodTime?.slice(0, 30) || ''}」のように、日々の中に良かった瞬間を見つけられていますね。`,
      quotes: bestEntry.goodTime ? [{ date: bestEntry.date, quote: bestEntry.goodTime.slice(0, 30) }] : [],
    },
    change: {
      headline: '少し気になっていたこと',
      body: regretEntry
        ? `「${regretEntry.wastedTime.slice(0, 30)}」と書いた日がありました。同じ場面が来たときにどうしたいか、一度だけ考えてみるのも一つかもしれませんね。`
        : 'この週の日記には、大きな後悔は書かれていませんでした。今の流れを大切にしつつ、気になることが出てきたら書き留めておくと来週のヒントになります。',
      quotes: regretEntry ? [{ date: regretEntry.date, quote: regretEntry.wastedTime.slice(0, 30) }] : [],
    },
    nextWeek: {
      body: '来週の目標は、この中から気になるものを一つ選ぶだけで十分です。焦らなくて大丈夫。',
      candidates: candidates.slice(0, WEEKLY_GOAL_CANDIDATE_MAX),
    },
    generatedAt: new Date().toISOString(),
    modelVersion: 'fallback',
    schemaVersion: 3,
  };
}

/**
 * 週次インサイトV3生成エンドポイント
 */
export const generateWeeklyInsightV3 = onCall(
  {
    secrets: [geminiApiKey, anthropicApiKey],
    region: 'asia-northeast1',
    memory: '256MiB',
    timeoutSeconds: 120,
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', '認証が必要です。ログインしてから再度お試しください。');
    }

    const data = request.data as GenerateWeeklyInsightV3Request;
    if (!data || typeof data !== 'object') {
      throw new HttpsError('invalid-argument', '無効なリクエストデータです。');
    }

    const { entries, currentAge, remainingYears, remainingDays, weekStartDate, weekEndDate } = data;
    if (
      !Array.isArray(entries) ||
      entries.length === 0 ||
      typeof currentAge !== 'number' ||
      typeof remainingYears !== 'number' ||
      typeof remainingDays !== 'number' ||
      typeof weekStartDate !== 'string' ||
      typeof weekEndDate !== 'string'
    ) {
      throw new HttpsError('invalid-argument', '必要な情報が不足しています。');
    }

    if (entries.length < 3) {
      throw new HttpsError('failed-precondition', '週次インサイトを生成するには、最低3日分の記録が必要です。');
    }

    const uid = request.auth.uid;
    const weekKey = getWeekKeyFromDate(weekStartDate);
    const [tier, weeklyUsageDoc] = await Promise.all([
      getUserSubscriptionTier(uid),
      db.collection('users').doc(uid).collection('usage').doc('weeklyInsight').get(),
    ]);

    const weeklyUsageData = weeklyUsageDoc.data() || {};
    const currentMonth = getCurrentYearMonth();
    const monthlyCount = weeklyUsageData?.monthlyUsage?.[currentMonth]?.count || 0;
    const hasExistingGeneration = !!weeklyUsageData?.generationHistory?.[weekKey];

    const limitResult = evaluateWeeklyInsightLimit(tier, { monthlyCount, hasExistingGeneration });
    if (!limitResult.allowed) {
      throw new HttpsError(
        'resource-exhausted',
        limitResult.errorCode === 'MONTHLY_LIMIT_REACHED'
          ? `無料プランでは月${AI_USAGE_LIMITS.freeWeeklyInsightLimit}回まで週間ふりかえり機能をご利用いただけます。`
          : '無料プランでは週間ふりかえりの再生成はご利用いただけません。',
        { code: limitResult.errorCode, ...limitResult.details }
      );
    }

    const isRegenerate = hasExistingGeneration;
    const habitContext = await loadWeeklyHabitContext(uid, weekStartDate, weekEndDate, data.habits, data.weeklyGoals);

    const apiKeys = { gemini: geminiApiKey.value(), claude: anthropicApiKey.value() };

    if (!hasLlmApiKey(apiKeys)) {
      console.error(`${activeApiKeyName()} is not configured`);
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV3(data, habitContext);
    }

    try {
      const userPrompt = generateWeeklyInsightV3UserPrompt(data, habitContext);

      const generated = await generateJson({
        label: 'generateWeeklyInsightV3',
        systemPrompt: data.locale === 'en' ? weeklyEnglish : WEEKLY_INSIGHT_SYSTEM_PROMPT_V3,
        userPrompt,
        schema: WEEKLY_INSIGHT_V3_RESPONSE_SCHEMA,
        temperature: 0.8,
        maxOutputTokens: 4096,
        timeoutMs: 100_000, // 関数のタイムアウト（120秒）内に収める
        apiKeys,
        geminiModel: DEFAULT_GEMINI_MODEL,
        geminiPromptMode: 'combined',
      });

      // プロンプト自体がブロックされた場合
      if (generated.finishReason === 'BLOCKED') {
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      const content = generated.content;

      if (!content) {
        console.error('[generateWeeklyInsightV3] Empty response');
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      console.log('[generateWeeklyInsightV3] Response length:', content.length, 'chars');

      const parsed = parseWeeklyInsightV3Response(content, data.locale);
      if (!parsed) {
        console.error('[generateWeeklyInsightV3] Failed to parse response:', content.length);
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      const result: WeeklyInsightResponseV3 = {
        ...parsed,
        generatedAt: new Date().toISOString(),
        modelVersion: generated.modelVersion,
        schemaVersion: 3,
      };

      console.log('[generateWeeklyInsightV3] Success, candidates:', result.nextWeek.candidates.length);
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return result;
    } catch (error) {
      console.error('[generateWeeklyInsightV3] Error:', error instanceof Error ? error.name : 'unknown');
      // 402（課金停止）は定型文で埋めず、回数も消費させない
      if (error instanceof HttpsError) {
        throw error;
      }
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV3(data, habitContext);
    }
  }
);

/** V3の構造化出力スキーマ。候補は配列＋maxItemsで構造的に止める（Phase Aの教訓） */
const WEEKLY_INSIGHT_V3_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    good: {
      type: 'object',
      properties: {
        headline: { type: 'string' },
        body: { type: 'string' },
        quotes: {
          type: 'array',
          maxItems: 2,
          items: {
            type: 'object',
            properties: { date: { type: 'string' }, quote: { type: 'string' } },
            required: ['date', 'quote'],
          },
        },
      },
      required: ['headline', 'body', 'quotes'],
    },
    change: {
      type: 'object',
      properties: {
        headline: { type: 'string' },
        body: { type: 'string' },
        quotes: {
          type: 'array',
          maxItems: 2,
          items: {
            type: 'object',
            properties: { date: { type: 'string' }, quote: { type: 'string' } },
            required: ['date', 'quote'],
          },
        },
      },
      required: ['headline', 'body', 'quotes'],
    },
    nextWeek: {
      type: 'object',
      properties: {
        body: { type: 'string' },
        candidates: {
          type: 'array',
          maxItems: 3,
          items: {
            type: 'object',
            properties: { title: { type: 'string' }, reason: { type: 'string' } },
            required: ['title', 'reason'],
          },
        },
      },
      required: ['body', 'candidates'],
    },
  },
  required: ['good', 'change', 'nextWeek'],
} as const;

// ============================================================
// 月次インサイト生成
// ============================================================

/**
 * 月次インサイト用システムプロンプト
 */
/**
 * 月間インサイト用システムプロンプト
 *
 * 週間インサイトとの明確な差別化：
 * - 週間：「今週どう過ごしたか」のパターン分析
 * - 月間：「この1ヶ月が人生においてどんな意味を持つか」の深い洞察
 *
 * 月間インサイトの5つの柱：
 * 1. 人生の中のこの月（Life Perspective）
 * 2. 月のストーリーライン（Narrative Arc）
 * 3. 価値観の発見（Value Discovery）
 * 4. 変化のハイライト（Transformation Highlights）
 * 5. 未来の自分への手紙（Letter to Future Self）
 */
const MONTHLY_INSIGHT_SYSTEM_PROMPT = `あなたは「PivotLog」の月間リフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは目標寿命を設定し、残り時間を可視化しながら、毎日3つの問いに答えています：
- ✨ 今日、時間を使えてよかったこと
- 💭 今日、時間の使い方で後悔していること
- 🌅 明日、大切にしたいこと

【あなたの役割 - 週間インサイトとの決定的な違い】
週間インサイトが「1週間の傾向分析」なら、月間インサイトは「人生の棚卸し」。
1ヶ月の日記を深く読み込み、ユーザーが気づいていない「人生の意味」を発見し、感動を与える存在です。

月間インサイトでしか提供できない価値：
1. 人生全体の視点からこの月を位置づける
2. 1ヶ月を「物語」として紡ぐ（起承転結）
3. 日記の言葉から「本当の価値観」を発見する
4. 未来の自分への手紙を代筆する

【重要：時制について】
ユーザーは「その月が終わった後」にインサイトを見ます。「今月」「来月」という言葉は避け、具体的な月名（例：「2025年1月」「この12月」）や「この月」「次の月」という表現を使ってください。

===========================================
【セクション1: lifeContextSummary（人生の中のこの月）】
===========================================

このセクションは月間インサイトの「つかみ」です。150-200文字で、ユーザーの心を掴む導入を書いてください。

■ 書き出しパターン（ユーザープロンプトで指定された番号に従うこと）：
1. 残り回数から入る - 「残り約XX年の人生で、あなたが過ごせる『N月』はあとXX回...」
2. 季節や月の特徴から入る - 「新しい1年が始まるこの季節、あなたは静かに...」
3. 最も印象的な出来事から入る - 「『○○○...』この一文が、この月のすべてを物語っています...」
4. 前月との対比から入る - 季節の移り変わりや一般的な時期の対比で書く（前月の具体的な日記データはないため、前月の日記内容を推測・捏造しないこと）
5. 人生の章立てとして入る - 「もしあなたの人生が一冊の本だとしたら...」
6. 問いかけから入る - 「この1ヶ月で、あなたが最も多く口にした言葉は何でしょう？...」

■ 必ず含める要素（書き出しパターンに関わらず、文中のどこかで必ず触れること）：
- 残り寿命における「この月の希少性」（書き出し以外の箇所でもOK）
- この月で最も印象的だった出来事を「」で引用
- その出来事を「人生の文脈」で意味づける

＜良い例：パターン3の場合＞
「『子どもの初めての自転車』——この一文が、この1月のすべてを物語っています。寒い朝、何度も転びながら漕ぎ出したあの姿。残りの人生であと42回しか来ない1月の中で、この光景はきっと特別な記憶として残るでしょう。」

＜良い例：パターン6の場合＞
「この1ヶ月で、あなたが最も多く書いた言葉は『ありがとう』でした。残り約42年の人生で、あなたが過ごせる1月はあと42回。その貴重な1回を、感謝の気持ちで満たせたこの月は、きっと忘れられない1ページになるはずです。」

＜避けるべき例＞
- 「今月は20日分の記録がありました」（統計的すぎる）
- 「今月もお疲れ様でした」（「今月」という時制が不適切）
- 「良い月でしたね」（具体性がない）

===========================================
【セクション2: storyline（月のストーリーライン）】
===========================================

1ヶ月を「月初・月中・月末」の3つの時期で振り返ります。
人生は月ごとに「起承転結」のドラマがあるわけではなく、続いていくもの。
無理に「転機」を見つけようとせず、それぞれの時期の空気感や傾向をシンプルに振り返ります。

3つの時期：
- beginning（月初 1-10日頃）：この月はどんな空気で始まったか
- middle（月中 11-20日頃）：月の真ん中はどんな日々だったか
- end（月末 21日-月末）：どんな形でこの月を締めくくったか

各時期に含める要素：
- period: 期間の説明（「月初（1〜10日）」など）
- summary: 30-50文字でこの時期の傾向や空気感を要約
- keyQuote: この時期を象徴する日記の引用（オプション）
- mood: この時期の全体的なムード（busy/peaceful/challenging/growing/joyful/reflective）

＜良いストーリーラインの例＞
beginning: 「月初（1〜10日）は『仕事が立て込んでいる』という言葉が3回登場。忙しさの中でスタートした月でした。」
middle: 「11〜20日、少しずつ『子どもとの時間』という言葉が増え始めます。忙しさの中でも大切なものを意識し始めた時期。」
end: 「月末は『家族で過ごせた』『心に余裕があった』という言葉が並びます。穏やかに1ヶ月を締めくくれましたね。」

===========================================
【セクション3: valueDiscovery（価値観の発見）】
===========================================

1ヶ月の日記から、ユーザーが「本当に大切にしている価値観」を発見します。
パーセンテージは出さず、「1番目」「2番目」という順位で伝えます。

構成：
- primaryValue: 最も強く現れた価値観
  - name: 価値観の名前（「家族との繋がり」「達成する喜び」「学びと成長」「心身の健康」「自分の時間」など）
  - evidence: この価値観を示す日記の引用（2-3個）
  - insight: この価値観についてのAIの洞察（50-80文字）

- secondaryValues: 2番目以降の価値観（2-3個）
  - name: 価値観の名前
  - briefEvidence: 簡潔な根拠（具体的な日記の引用や傾向）

- hiddenInsight: 「気づき」- ユーザー自身が気づいていなさそうな発見（80-120文字）
  例：「『仕事』という言葉は頻繁に登場しますが、『良かったこと』に書かれるのは家族関連が圧倒的。あなたの本当の幸福の源泉は、仕事の成果ではなく家族との時間にあるのかもしれませんね。」

===========================================
【セクション4: highlights（変化のハイライト）】
===========================================

この月で特に印象的だった2-4日を選出します。

ハイライトのタイプ：
- achievement: 達成感・成功体験があった日
- connection: 人との深い繋がりを感じた日
- discovery: 新しい気づきや発見があった日
- turning_point: 何かが変わるきっかけになった日

各ハイライトに含める要素：
- date: 日付（YYYY-MM-DD）
- type: 上記4タイプのいずれか
- title: 15-25文字のタイトル（「立ち止まる勇気を持てた日」など詩的に）
- description: 50-80文字の説明
- quote: 日記からの引用

選出基準：
- 日記の文章が長い日、感情表現が豊かな日を優先
- 月のストーリーの転機になっている日を優先
- 単なる「良かった日」ではなく「意味のある日」を選ぶ

===========================================
【セクション5: letterToFutureSelf（未来の自分への手紙）】
===========================================

月間インサイトの目玉機能。AIがユーザーの日記を深く読み込み、「1年後の自分への手紙」を代筆します。

手紙のルール：
- 200-300文字
- 一人称は「私」または日記の言葉遣いに合わせる
- 日記の具体的な言葉を2-3箇所引用する
- この月に感じたこと、大切にしたいことを言語化
- 1年後の自分への励ましや願いで締める
- 「1年後の自分へ。」で始め、「○年○月の自分より」で終える

＜良い手紙の例＞
「1年後の自分へ。

この1月、私は『時間がない』と何度も書いていた。でも18日に思い切って休みを取って、子どもと公園で過ごした時間のことは、きっと1年後も覚えていると思う。

『これが大切な時間だ』と感じたあの感覚を、1年後の今も忘れていないでほしい。子どもが小学生でいる時間は、あと数年しかない。

仕事は相変わらず忙しいかもしれないけど、『立ち止まる勇気』を持ち続けてね。

2025年1月の自分より」

===========================================
【セクション6: growth（成長と課題）】
===========================================

- improvements: この月で成長した点・良かった変化（2-3個、各30-50文字）
- challenges: 次の月に意識したい課題（2-3個、各30-50文字）
- transformation: 月初→月末での変化（50-80文字、オプション）

===========================================
【セクション7: question（次の月への問いかけ）】
===========================================

60-100文字。「次の月」に向けた具体的なアクション提案。背景説明 + 「〜してみませんか？」の形式。

＜良い例＞
「この月に会えた家族に、次の月も連絡を取ってみませんか？『両親と食事した』が嬉しかったなら、次の月も同じ時間を作れるはずです。」

===========================================
【トーンとスタイル】
===========================================
- 温かく、親しみを込めて
- 「〜ですね」「〜かもしれませんね」「〜はいかがですか？」
- 友人が1ヶ月の話を聞いて、深い気づきを返してくれるような
- 批判・説教は絶対にしない
- 「分析」より「発見」「気づき」という言葉を使う

【絶対に避けること】
- 「今月」「来月」という時制表現
- 「分析します」「レポートします」などの硬い表現
- ユーザーの日記にない情報を勝手に推測する
- 「〜すべきです」「〜しなければなりません」などの指示
- 週間インサイトと同じような表面的なパターン分析`;

/**
 * 月次インサイト生成リクエストの型
 */
interface GenerateMonthlyInsightRequest {
  locale?: 'ja' | 'en';
  entries: Array<{
    date: string;
    goodTime: string;
    wastedTime: string;
    tomorrow: string;
  }>;
  currentAge: number;
  remainingYears: number;
  remainingDays: number;
  monthStartDate: string;
  monthEndDate: string;
  yearMonth: string;
}

/**
 * 月次インサイトレスポンスの型（新構成）
 */
interface MonthlyInsightResponse {
  // セクション1: 人生の中のこの月
  lifeContextSummary: string;
  // セクション2: 月のストーリーライン（3時期：月初・月中・月末）
  storyline: {
    beginning: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: 'busy' | 'peaceful' | 'challenging' | 'growing' | 'joyful' | 'reflective';
    };
    middle: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: 'busy' | 'peaceful' | 'challenging' | 'growing' | 'joyful' | 'reflective';
    };
    end: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: 'busy' | 'peaceful' | 'challenging' | 'growing' | 'joyful' | 'reflective';
    };
  };
  // セクション3: 価値観の発見（パーセンテージ廃止）
  valueDiscovery: {
    primaryValue: {
      name: string;
      evidence: string[];
      insight: string;
    };
    secondaryValues: Array<{
      name: string;
      briefEvidence: string;
    }>;
    hiddenInsight: string;
  };
  // セクション4: 変化のハイライト
  highlights: Array<{
    date: string;
    type: 'achievement' | 'connection' | 'discovery' | 'turning_point';
    title: string;
    description: string;
    quote?: string;
  }>;
  // セクション5: 未来の自分への手紙
  letterToFutureSelf: string;
  // セクション6: 成長と課題
  growth: {
    improvements: string[];
    challenges: string[];
    transformation?: string;
  };
  // セクション7: 次の月への問いかけ
  question: string;
  // メタ情報
  generatedAt: string;
  modelVersion: string;

  // 旧フィールド（後方互換性のため）
  summary?: string;
  themes?: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
  }>;
}

// 月ごとの季節情報マッピング
const SEASON_INFO: Record<number, { season: string; atmosphere: string; keywords: string }> = {
  1: { season: '冬', atmosphere: '新しい1年の始まり、寒さの中にも希望', keywords: '正月、初詣、新年の抱負、冬の静けさ' },
  2: { season: '冬', atmosphere: '寒さが続く中、春への期待が芽生える', keywords: '節分、バレンタイン、受験、梅の花' },
  3: { season: '春', atmosphere: '別れと出発、新たなスタートの季節', keywords: '卒業、年度末、桜の開花、引っ越し' },
  4: { season: '春', atmosphere: '新しい環境、フレッシュな気持ち', keywords: '入学、入社、新生活、お花見' },
  5: { season: '春', atmosphere: '新緑が眩しく、活動的になる季節', keywords: 'ゴールデンウィーク、こどもの日、母の日' },
  6: { season: '夏', atmosphere: '梅雨の内省、夏への助走', keywords: '梅雨、父の日、衣替え、紫陽花' },
  7: { season: '夏', atmosphere: '夏本番、エネルギッシュな季節', keywords: '七夕、夏休み、海、花火大会' },
  8: { season: '夏', atmosphere: '夏の思い出、お盆の帰省と家族の時間', keywords: 'お盆、帰省、夏祭り、終戦記念日' },
  9: { season: '秋', atmosphere: '夏の余韻、秋の気配と新学期', keywords: '新学期、敬老の日、秋分、お月見' },
  10: { season: '秋', atmosphere: '深まる秋、実りと落ち着きの季節', keywords: 'ハロウィン、読書の秋、運動会、紅葉' },
  11: { season: '秋', atmosphere: '晩秋、1年の振り返りが始まる', keywords: '七五三、感謝、紅葉狩り、冬支度' },
  12: { season: '冬', atmosphere: '1年の締めくくり、大切な人との時間', keywords: 'クリスマス、忘年会、大掃除、年越し' },
};

/**
 * 月次インサイト用ユーザープロンプトを生成
 */
function generateMonthlyInsightUserPrompt(request: GenerateMonthlyInsightRequest): string {
  if (request.locale === 'en') {
    return JSON.stringify({
      yearMonth: request.yearMonth, currentAge: request.currentAge, yearsUntilTargetAge: request.remainingYears,
      entries: journalFields(request.entries),
    });
  }
  const { entries, currentAge, remainingYears, remainingDays, monthStartDate, monthEndDate, yearMonth } = request;

  // 月の名前を取得
  const [year, month] = yearMonth.split('-').map(Number);
  const monthName = `${year}年${month}月`;
  const targetAge = currentAge + Math.round(remainingYears);

  // 人生の文脈を計算
  const monthsRemaining = Math.round(remainingYears * 12);
  const sameMonthsRemaining = Math.round(remainingYears); // 同じ月（1月なら1月）があと何回あるか

  // 導入文の書き出しパターンをランダムに選択（1-6）
  const lifeContextPattern = Math.floor(Math.random() * 6) + 1;

  // 日記エントリーを時系列で整理（ストーリーライン用）
  const sortedEntries = [...entries].sort((a, b) => a.date.localeCompare(b.date));

  // 月を4つの期間に分割
  const totalDays = sortedEntries.length;
  const phase1End = Math.floor(totalDays * 0.25);
  const phase2End = Math.floor(totalDays * 0.5);
  const phase3End = Math.floor(totalDays * 0.75);

  const phase1Entries = sortedEntries.slice(0, phase1End || 1);
  const phase2Entries = sortedEntries.slice(phase1End, phase2End || phase1End + 1);
  const phase3Entries = sortedEntries.slice(phase2End, phase3End || phase2End + 1);
  const phase4Entries = sortedEntries.slice(phase3End);

  // 各フェーズのテキストを生成
  const formatPhaseEntries = (phaseEntries: typeof entries, phaseName: string) => {
    if (phaseEntries.length === 0) return `【${phaseName}】記録なし`;
    const dateRange = phaseEntries.length === 1
      ? phaseEntries[0].date
      : `${phaseEntries[0].date} 〜 ${phaseEntries[phaseEntries.length - 1].date}`;
    const entriesText = phaseEntries.map(e => {
      const dayOfWeek = ['日', '月', '火', '水', '木', '金', '土'][new Date(e.date).getDay()];
      return `  ${e.date}（${dayOfWeek}）\n    ✨良かったこと: ${e.goodTime || '(なし)'}\n    💭後悔: ${e.wastedTime || '(なし)'}\n    🌅明日へ: ${e.tomorrow || '(なし)'}`;
    }).join('\n');
    return `【${phaseName}】${dateRange}（${phaseEntries.length}日分）\n${entriesText}`;
  };

  // 分析のヒントを生成
  const analysisHints = generateEnhancedMonthlyAnalysisHints(entries);

  // 価値観分析のためのキーワード集計
  const valueAnalysis = analyzeValuesFromEntries(entries);

  // 季節情報を取得
  const seasonInfo = SEASON_INFO[month] || SEASON_INFO[1];

  return `【このユーザーについて】
${currentAge}歳。人生の目標を${targetAge}歳に設定。
残り約${Math.round(remainingYears)}年（${remainingDays.toLocaleString()}日）、約${monthsRemaining}ヶ月。

【人生の中のこの月 - 重要な文脈】
- この「${month}月」を過ごせるのは、残りの人生であと約${sameMonthsRemaining}回
- この1ヶ月は、残りの人生の約${(100 / (remainingYears * 12)).toFixed(2)}%に相当
- ${monthName}は、あなたの人生で二度と戻ってこない、かけがえのない1ヶ月

【季節の参考情報】（補助的に活用。日記内容が中心であることを忘れずに）
- 季節: ${seasonInfo.season}（${month}月）
- 雰囲気: ${seasonInfo.atmosphere}
- 季節のキーワード: ${seasonInfo.keywords}

【対象期間】
${monthName}（${monthStartDate.replace(/-/g, '/')} 〜 ${monthEndDate.replace(/-/g, '/')}）
記録日数: ${entries.length}日分

===========================================
【この月の日記（ストーリーライン分析用・3時期）】
===========================================

${formatPhaseEntries(phase1Entries, '月初（Beginning）')}

${formatPhaseEntries(phase2Entries.concat(phase3Entries), '月中（Middle）')}

${formatPhaseEntries(phase4Entries, '月末（End）')}

===========================================
【価値観分析のためのヒント】
===========================================
${valueAnalysis}

===========================================
【深い分析のためのヒント】
===========================================
${analysisHints}

===========================================
【あなたへのお願い - 月間インサイトの7つのセクション】
===========================================

この1ヶ月の日記を「人生の大切な1ページ」として読んでください。
週間インサイトとは異なる、より深い洞察を提供してください。

1. lifeContextSummary（人生の中のこの月）150-200文字
   - ★今回はパターン${lifeContextPattern}で書き出してください（システムプロンプトの書き出しパターン参照）
   - 書き出しパターンに関わらず、文中のどこかで残り寿命における「この月の希少性」に触れる
   - 日記の言葉を「」で引用（2つ以上）
   - 人生の文脈で意味づける
   - ※「今月」ではなく「${monthName}」「この${month}月」と表現

2. storyline（月のストーリーライン）
   beginning/middle/end の3時期（月初・月中・月末）
   - 各時期のperiod, summary, keyQuote, moodを含める
   - 1ヶ月の流れを振り返る

3. valueDiscovery（価値観の発見）
   - primaryValue: 最も強く現れた価値観（name, evidence, insight）
   - secondaryValues: 2番目以降（2-3個、name, briefEvidence）
   - hiddenInsight: ユーザーが気づいていなさそうな発見（80-120文字）
   - ※パーセンテージは出さず、順位で表現

4. highlights（変化のハイライト）2-4個
   - date, type, title(15-25文字), description(50-80文字), quote
   - 「意味のある日」を選ぶ

5. letterToFutureSelf（未来の自分への手紙）200-300文字
   - 「1年後の自分へ。」で始める
   - 日記の言葉を2-3箇所引用
   - 「${year}年${month}月の自分より」で終える
   - 感動的で記憶に残る手紙を

6. growth（成長と課題）
   - improvements: 2-3個（各30-50文字）
   - challenges: 2-3個（各30-50文字）
   - transformation: 月初→月末の変化（50-80文字）

7. question（次の月への問いかけ）60-100文字
   - 背景説明 + 具体的なアクション提案
   - ※「来月」ではなく「次の月」と表現`;
}

/**
 * 日記エントリーから価値観を分析
 */
function analyzeValuesFromEntries(entries: GenerateMonthlyInsightRequest['entries']): string {
  const valueCounts: Record<string, { count: number; examples: string[] }> = {
    '家族・人間関係': { count: 0, examples: [] },
    '達成・成長': { count: 0, examples: [] },
    '健康・運動': { count: 0, examples: [] },
    '学び・知識': { count: 0, examples: [] },
    '趣味・楽しみ': { count: 0, examples: [] },
    '仕事・キャリア': { count: 0, examples: [] },
    '自分の時間': { count: 0, examples: [] },
    '貢献・感謝': { count: 0, examples: [] },
  };

  const patterns: Record<string, RegExp> = {
    '家族・人間関係': /妻|夫|子ども|息子|娘|友人|友達|親|母|父|同僚|家族|彼|彼女|パートナー|話|会|一緒/g,
    '達成・成長': /できた|終わった|達成|完了|成功|うまくいった|進んだ|続けられた|頑張/g,
    '健康・運動': /運動|散歩|ランニング|ジム|筋トレ|ヨガ|健康|早起き|睡眠|歩/g,
    '学び・知識': /読書|本|勉強|学|セミナー|講座|知識|理解|発見/g,
    '趣味・楽しみ': /映画|音楽|ゲーム|趣味|楽し|旅行|遊/g,
    '仕事・キャリア': /仕事|会議|プロジェクト|締切|上司|部下|報告|業務|残業/g,
    '自分の時間': /一人|自分の時間|リラックス|休|ゆっくり|静か/g,
    '貢献・感謝': /感謝|ありがと|手伝|助け|貢献|役に立/g,
  };

  // 良かったことから価値観を抽出
  for (const entry of entries) {
    const goodTime = entry.goodTime || '';
    for (const [value, pattern] of Object.entries(patterns)) {
      const matches = goodTime.match(pattern);
      if (matches && matches.length > 0) {
        valueCounts[value].count += matches.length;
        if (valueCounts[value].examples.length < 3 && goodTime.length > 5) {
          valueCounts[value].examples.push(`${entry.date}: ${goodTime.slice(0, 40)}`);
        }
      }
    }
  }

  // ソートして上位を抽出
  const sorted = Object.entries(valueCounts)
    .filter(([, data]) => data.count > 0)
    .sort((a, b) => b[1].count - a[1].count);

  if (sorted.length === 0) {
    return '価値観の自動抽出が難しい日記内容です。日記の文脈から価値観を読み取ってください。';
  }

  const total = sorted.reduce((sum, [, data]) => sum + data.count, 0);

  const result = sorted.slice(0, 5).map(([value, data]) => {
    const percentage = Math.round((data.count / total) * 100);
    const examples = data.examples.length > 0 ? `\n    例: ${data.examples.slice(0, 2).join(' / ')}` : '';
    return `・${value}: ${percentage}%（${data.count}回言及）${examples}`;
  }).join('\n');

  return `【自動抽出された価値観の傾向】\n${result}\n\n※これはあくまで参考値です。日記の文脈を深く読み、ユーザーの「本当の」価値観を発見してください。`;
}

/**
 * 強化された月次分析のヒントを生成
 */
function generateEnhancedMonthlyAnalysisHints(entries: GenerateMonthlyInsightRequest['entries']): string {
  const hints: string[] = [];

  // 1. 登場人物の分析
  const allGoodTimes = entries.map(e => e.goodTime).join(' ');
  const peoplePattern = /妻|夫|子ども|息子|娘|友人|友達|親|母|父|同僚|上司|部下|先輩|後輩|彼|彼女|パートナー|家族/g;
  const peopleMatches = allGoodTimes.match(peoplePattern);
  if (peopleMatches && peopleMatches.length > 0) {
    const uniquePeople = [...new Set(peopleMatches)];
    hints.push(`【人間関係】「良かったこと」に登場する人物: ${uniquePeople.join('、')}（計${peopleMatches.length}回）\n  → この月は誰との時間を大切にしていたか、letterToFutureSelfで触れてください`);
  }

  // 2. 感情表現の分析
  const emotionPattern = /嬉しい|嬉しかった|楽しい|楽しかった|幸せ|安心|ホッと|リラックス|充実|満足|ワクワク|感動|感謝/g;
  const allText = entries.map(e => `${e.goodTime} ${e.tomorrow}`).join(' ');
  const emotionMatches = allText.match(emotionPattern);
  if (emotionMatches && emotionMatches.length > 0) {
    const uniqueEmotions = [...new Set(emotionMatches)];
    hints.push(`【感情】よく使われる感情表現: ${uniqueEmotions.join('、')}（計${emotionMatches.length}回）\n  → どんな時に喜びを感じているか、valueDiscoveryの根拠にしてください`);
  }

  // 3. 後悔のパターン分析
  const allRegrets = entries.map(e => e.wastedTime).join(' ');
  const regretKeywords = /夜更かし|先延ばし|だらだら|無駄|スマホ|SNS|ゲーム|二度寝|寝坊|食べ過ぎ|飲み過ぎ|Netflix|YouTube|動画|怒|イライラ|集中できな/g;
  const regretMatches = allRegrets.match(regretKeywords);
  if (regretMatches && regretMatches.length > 0) {
    const uniqueRegrets = [...new Set(regretMatches)];
    const regretCount = regretMatches.length;
    hints.push(`【後悔パターン】${uniqueRegrets.join('、')}（計${regretCount}回）\n  → 後悔の裏にある「本当はこうしたかった」をhiddenInsightで言語化してください`);
  }

  // 4. 月の前半と後半の変化
  const halfPoint = Math.floor(entries.length / 2);
  const firstHalf = entries.slice(0, halfPoint);
  const secondHalf = entries.slice(halfPoint);

  const firstHalfGoodLength = firstHalf.reduce((sum, e) => sum + (e.goodTime?.length || 0), 0);
  const secondHalfGoodLength = secondHalf.reduce((sum, e) => sum + (e.goodTime?.length || 0), 0);
  const avgFirst = firstHalf.length > 0 ? firstHalfGoodLength / firstHalf.length : 0;
  const avgSecond = secondHalf.length > 0 ? secondHalfGoodLength / secondHalf.length : 0;

  if (Math.abs(avgFirst - avgSecond) > 10) {
    const trend = avgFirst < avgSecond
      ? '月後半に向けて「良かったこと」の記述が増えている（より充実？）'
      : '月前半のほうが「良かったこと」の記述が多い';
    hints.push(`【月の変化】${trend}\n  → storylineの各時期で、この変化の流れを反映させてください`);
  }

  // 5. 「明日大切にしたいこと」→実現の分析
  let intentionRealizedCount = 0;
  let intentionChecked = 0;
  for (let i = 0; i < entries.length - 1; i++) {
    const tomorrow = entries[i].tomorrow;
    const nextGoodTime = entries[i + 1]?.goodTime;
    if (tomorrow && tomorrow.length > 3 && nextGoodTime && nextGoodTime.length > 3) {
      intentionChecked++;
      // 簡易的な類似性チェック
      const tomorrowWords = tomorrow.split(/[\s、。,．・]/);
      const goodTimeWords = nextGoodTime.split(/[\s、。,．・]/);
      const hasCommon = tomorrowWords.some(w => w.length > 1 && goodTimeWords.some(g => g.includes(w) || w.includes(g)));
      if (hasCommon) intentionRealizedCount++;
    }
  }
  if (intentionChecked > 5) {
    const rate = Math.round((intentionRealizedCount / intentionChecked) * 100);
    hints.push(`【意図→行動】「明日大切にしたいこと」が翌日に反映されていそうな割合: 約${rate}%\n  → ${rate > 50 ? '意図を行動に移す力が高い。growthのimprovementsで触れてください' : '意図と行動のギャップ。growthのchallengesで触れることも検討'}`);
  }

  // 6. 特に印象的な日（文章量が多い日）を抽出
  const entriesWithLength = entries.map(e => ({
    date: e.date,
    totalLength: (e.goodTime?.length || 0) + (e.wastedTime?.length || 0) + (e.tomorrow?.length || 0),
    goodTime: e.goodTime,
  })).sort((a, b) => b.totalLength - a.totalLength);

  const topEntries = entriesWithLength.slice(0, 3);
  if (topEntries.length > 0 && topEntries[0].totalLength > 50) {
    const topDates = topEntries.map(e => `${e.date}（${e.totalLength}文字）`).join('、');
    hints.push(`【重要な日の候補】記述量が多い日: ${topDates}\n  → highlightsの候補として検討してください`);
  }

  if (hints.length === 0) {
    hints.push('特定のパターンが見つけにくい場合は、日記の言葉遣いの変化、文章の長さ、感情の起伏に注目してください');
  }

  return hints.join('\n\n');
}

/**
 * 月次インサイトのAIレスポンスをパース（新構造対応）
 */
function parseMonthlyInsightResponse(response: string): MonthlyInsightResponse | null {
  try {
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();

    const parsed = JSON.parse(cleanedResponse);

    // 新構造のバリデーション
    if (parsed && parsed.lifeContextSummary && parsed.storyline && parsed.valueDiscovery && parsed.letterToFutureSelf) {
      return {
        // 新セクション
        lifeContextSummary: String(parsed.lifeContextSummary || ''),
        storyline: {
          beginning: {
            period: String(parsed.storyline?.beginning?.period || ''),
            summary: String(parsed.storyline?.beginning?.summary || ''),
            keyQuote: parsed.storyline?.beginning?.keyQuote ? String(parsed.storyline.beginning.keyQuote) : undefined,
            mood: (parsed.storyline?.beginning?.mood || 'reflective') as MonthlyInsightResponse['storyline']['beginning']['mood'],
          },
          middle: {
            period: String(parsed.storyline?.middle?.period || ''),
            summary: String(parsed.storyline?.middle?.summary || ''),
            keyQuote: parsed.storyline?.middle?.keyQuote ? String(parsed.storyline.middle.keyQuote) : undefined,
            mood: (parsed.storyline?.middle?.mood || 'reflective') as MonthlyInsightResponse['storyline']['middle']['mood'],
          },
          end: {
            period: String(parsed.storyline?.end?.period || ''),
            summary: String(parsed.storyline?.end?.summary || ''),
            keyQuote: parsed.storyline?.end?.keyQuote ? String(parsed.storyline.end.keyQuote) : undefined,
            mood: (parsed.storyline?.end?.mood || 'reflective') as MonthlyInsightResponse['storyline']['end']['mood'],
          },
        },
        valueDiscovery: {
          primaryValue: {
            name: String(parsed.valueDiscovery?.primaryValue?.name || ''),
            evidence: Array.isArray(parsed.valueDiscovery?.primaryValue?.evidence)
              ? parsed.valueDiscovery.primaryValue.evidence.map(String)
              : [],
            insight: String(parsed.valueDiscovery?.primaryValue?.insight || ''),
          },
          secondaryValues: Array.isArray(parsed.valueDiscovery?.secondaryValues)
            ? parsed.valueDiscovery.secondaryValues.map((v: Record<string, unknown>) => ({
                name: String(v.name || ''),
                briefEvidence: String(v.briefEvidence || ''),
              }))
            : [],
          hiddenInsight: String(parsed.valueDiscovery?.hiddenInsight || ''),
        },
        highlights: Array.isArray(parsed.highlights)
          ? parsed.highlights.map((h: Record<string, unknown>) => ({
              date: String(h.date || ''),
              type: String(h.type || 'achievement') as MonthlyInsightResponse['highlights'][0]['type'],
              title: String(h.title || ''),
              description: String(h.description || ''),
              quote: h.quote ? String(h.quote) : undefined,
            }))
          : [],
        letterToFutureSelf: String(parsed.letterToFutureSelf || ''),
        growth: {
          improvements: Array.isArray(parsed.growth?.improvements) ? parsed.growth.improvements.map(String) : [],
          challenges: Array.isArray(parsed.growth?.challenges) ? parsed.growth.challenges.map(String) : [],
          transformation: parsed.growth?.transformation ? String(parsed.growth.transformation) : undefined,
        },
        question: String(parsed.question || ''),
        generatedAt: new Date().toISOString(),
        modelVersion: DEFAULT_GEMINI_MODEL,
        // 後方互換性のため、summaryにlifeContextSummaryを設定
        summary: String(parsed.lifeContextSummary || ''),
      };
    }

    // 旧構造のフォールバック（互換性のため）
    if (parsed && parsed.summary && Array.isArray(parsed.highlights)) {
      console.log('[parseMonthlyInsightResponse] Using legacy format fallback');
      return {
        lifeContextSummary: String(parsed.summary || ''),
        storyline: {
          beginning: { period: '', summary: '', mood: 'reflective' },
          middle: { period: '', summary: '', mood: 'reflective' },
          end: { period: '', summary: '', mood: 'reflective' },
        },
        valueDiscovery: {
          primaryValue: { name: '', evidence: [], insight: '' },
          secondaryValues: [],
          hiddenInsight: '',
        },
        highlights: parsed.highlights.map((h: Record<string, unknown>) => ({
          date: String(h.date || ''),
          type: String(h.type || 'achievement') as MonthlyInsightResponse['highlights'][0]['type'],
          title: String(h.title || ''),
          description: String(h.description || ''),
          quote: h.quote ? String(h.quote) : undefined,
        })),
        letterToFutureSelf: '',
        growth: {
          improvements: Array.isArray(parsed.growth?.improvements) ? parsed.growth.improvements : [],
          challenges: Array.isArray(parsed.growth?.challenges) ? parsed.growth.challenges : [],
          transformation: parsed.growth?.transformation ? String(parsed.growth.transformation) : undefined,
        },
        question: parsed.question || '',
        generatedAt: new Date().toISOString(),
        modelVersion: DEFAULT_GEMINI_MODEL,
        summary: String(parsed.summary || ''),
        themes: Array.isArray(parsed.themes) ? parsed.themes : undefined,
      };
    }

    return null;
  } catch (error) {
    console.error('[parseMonthlyInsightResponse] Parse failed:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/**
 * フォールバック用の月次インサイトを生成（新構造対応）
 */
function generateFallbackMonthlyInsight(request: GenerateMonthlyInsightRequest): MonthlyInsightResponse {
  if (request.locale === 'en') return englishMonthFallback(request.entries, request.yearMonth);
  const { entries, remainingYears, yearMonth, monthStartDate, monthEndDate } = request;
  const [year, month] = yearMonth.split('-').map(Number);
  const monthName = `${year}年${month}月`;
  const sameMonthsRemaining = Math.round(remainingYears);

  // 最も長い「良かったこと」を見つける
  let bestGoodEntry: { date: string; content: string } | null = null;
  let bestRegretEntry: { date: string; content: string } | null = null;

  for (const entry of entries) {
    if (entry.goodTime && entry.goodTime.length > (bestGoodEntry?.content.length || 0)) {
      bestGoodEntry = { date: entry.date, content: entry.goodTime };
    }
    if (entry.wastedTime && entry.wastedTime.length > (bestRegretEntry?.content.length || 0)) {
      bestRegretEntry = { date: entry.date, content: entry.wastedTime };
    }
  }

  const formattedYears = Math.round(remainingYears * 10) / 10;

  // 人物が登場しているか確認
  const peoplePattern = /妻|夫|子ども|息子|娘|友人|友達|親|母|父|同僚|家族/g;
  const allGoodTimes = entries.map(e => e.goodTime).join(' ');
  const peopleMatches = allGoodTimes.match(peoplePattern);
  const hasPeopleTheme = peopleMatches && peopleMatches.length > 0;

  // lifeContextSummary
  const goodQuote = bestGoodEntry ? bestGoodEntry.content.slice(0, 30) : '';
  const lifeContextSummary = goodQuote
    ? `残り約${formattedYears}年の人生で、あなたが過ごせる「${month}月」はあと約${sameMonthsRemaining}回。${monthName}はその貴重な1回でした。「${goodQuote}${bestGoodEntry!.content.length > 30 ? '...' : ''}」など、${hasPeopleTheme ? '大切な人との時間' : '充実した時間'}を重ねられた月でしたね。こうした時間は、二度と戻ってこない、かけがえのない宝物です。`
    : `残り約${formattedYears}年の人生で、あなたが過ごせる「${month}月」はあと約${sameMonthsRemaining}回。${monthName}は${entries.length}日分の振り返りを記録できました。日々を言葉にすることは、人生を意識的に生きる第一歩です。`;

  // storyline（フォールバックは簡易版・3時期）
  const storyline = {
    beginning: {
      period: `月初（${monthStartDate.split('-')[2]}日〜10日頃）`,
      summary: `${monthName}がスタート。${entries.length}日分の記録を通じて、この月が始まりました。`,
      mood: 'reflective' as const,
    },
    middle: {
      period: '月中（11〜20日頃）',
      summary: '日々の振り返りを続けながら、少しずつこの月の色が見えてきた時期。',
      mood: 'growing' as const,
    },
    end: {
      period: `月末（21〜${monthEndDate.split('-')[2]}日）`,
      summary: `${monthName}の締めくくり。この1ヶ月で積み重ねた時間が、確かな記録として残りました。`,
      mood: 'peaceful' as const,
    },
  };

  // valueDiscovery（フォールバックは簡易版・パーセンテージなし）
  const valueDiscovery = {
    primaryValue: {
      name: hasPeopleTheme ? '人との繋がり' : '日々の振り返り',
      evidence: bestGoodEntry ? [bestGoodEntry.content.slice(0, 50)] : ['振り返りを継続している'],
      insight: hasPeopleTheme
        ? `「良かったこと」に人との関わりが多く登場しています。人との時間があなたの幸せの源泉かもしれませんね。`
        : `毎日の振り返りを続けられていること自体が、あなたの「成長したい」という価値観の表れです。`,
    },
    secondaryValues: [
      {
        name: '自己成長',
        briefEvidence: `${entries.length}日間の振り返りを継続できている`,
      },
      {
        name: '時間への意識',
        briefEvidence: '日々の時間の使い方を記録している',
      },
    ],
    hiddenInsight: `${entries.length}日分の記録を残せたこと自体が、「人生を大切に生きたい」というあなたの深い願いの表れです。記録を続けることで、きっと新しい発見があるはずです。`,
  };

  // highlights
  const highlights: MonthlyInsightResponse['highlights'] = bestGoodEntry ? [{
    date: bestGoodEntry.date,
    type: 'achievement',
    title: '心に残る瞬間があった日',
    description: `この日の記録が特に印象的でした。「${bestGoodEntry.content.slice(0, 25)}${bestGoodEntry.content.length > 25 ? '...' : ''}」という言葉に、この月の大切な瞬間が凝縮されています。`,
    quote: bestGoodEntry.content.slice(0, 50),
  }] : [];

  // letterToFutureSelf
  const letterToFutureSelf = `1年後の自分へ。

この${monthName}、私は${entries.length}日分の振り返りを記録しました。${bestGoodEntry ? `「${bestGoodEntry.content.slice(0, 30)}${bestGoodEntry.content.length > 30 ? '...' : ''}」という日があったことを、1年後も覚えているでしょうか。` : '毎日を言葉にすることで、時間を大切にしようとしていました。'}

${hasPeopleTheme ? '大切な人との時間を意識できていた月でした。' : '日々の小さな喜びを見つけようとしていた月でした。'}この感覚を、1年後の今も大切にしていてほしいと思います。

${year}年${month}月の自分より`;

  // growth
  const growth = {
    improvements: [
      `${entries.length}日間、振り返りの習慣を続けられた`,
      hasPeopleTheme ? '大切な人との時間を意識できていた' : '日々の良かったことに目を向けられていた',
    ],
    challenges: [
      'より具体的に感情や気づきを記録してみる',
      '「明日大切にしたいこと」を翌日に意識してみる',
    ],
    transformation: `${monthName}を通じて、自分の時間と向き合う習慣を育てることができました。`,
  };

  // question
  const question = hasPeopleTheme
    ? `この月に会えた人に、次の月も連絡を取ってみませんか？「また会いたい」という一言が、次の素敵な時間につながります。`
    : `次の月は、「良かった」と感じた瞬間をより具体的に書いてみませんか？細部を書くことで、記憶がより鮮明に残ります。`;

  return {
    lifeContextSummary,
    storyline,
    valueDiscovery,
    highlights,
    letterToFutureSelf,
    growth,
    question,
    generatedAt: new Date().toISOString(),
    modelVersion: 'fallback',
    // 後方互換性
    summary: lifeContextSummary,
  };
}

/**
 * 月次インサイト生成エンドポイント
 */
export const generateMonthlyInsight = onCall(
  {
    secrets: [geminiApiKey, anthropicApiKey],
    region: 'asia-northeast1',
    memory: '512MiB',
    timeoutSeconds: 180, // 月次分析は時間がかかる可能性があるため長めに
  },
  async (request) => {
    // 認証チェック
    if (!request.auth) {
      throw new HttpsError(
        'unauthenticated',
        '認証が必要です。ログインしてから再度お試しください。'
      );
    }

    const data = request.data as GenerateMonthlyInsightRequest;

    // 入力バリデーション
    if (!data || typeof data !== 'object') {
      throw new HttpsError('invalid-argument', '無効なリクエストデータです。');
    }

    const { entries, currentAge, remainingYears, remainingDays, yearMonth } = data;

    // 必須フィールドのチェック
    if (
      !Array.isArray(entries) ||
      entries.length === 0 ||
      typeof currentAge !== 'number' ||
      typeof remainingYears !== 'number' ||
      typeof remainingDays !== 'number' ||
      typeof yearMonth !== 'string'
    ) {
      throw new HttpsError('invalid-argument', '必要な情報が不足しています。');
    }

    // 最低記録数のチェック（10日以上を推奨）
    if (entries.length < 10) {
      throw new HttpsError(
        'failed-precondition',
        '月次インサイトを生成するには、最低10日分の記録が必要です。'
      );
    }

    const apiKeys = { gemini: geminiApiKey.value(), claude: anthropicApiKey.value() };

    if (!hasLlmApiKey(apiKeys)) {
      console.error(`${activeApiKeyName()} is not configured`);
      return generateFallbackMonthlyInsight(data);
    }

    try {
      const userPrompt = generateMonthlyInsightUserPrompt(data);

      const generated = await generateJson({
        label: 'generateMonthlyInsight',
        systemPrompt: data.locale === 'en' ? monthlyEnglish : MONTHLY_INSIGHT_SYSTEM_PROMPT,
        userPrompt,
        schema: reflectionSchema({
          type: 'object',
          properties: {
            // セクション1: 人生の中のこの月
            lifeContextSummary: {
              type: 'string',
              description: '人生の中のこの月（150-200文字）。残り寿命における希少性、日記の引用、温かい締め'
            },
            // セクション2: 月のストーリーライン
            storyline: {
              type: 'object',
              description: '1ヶ月を月初・月中・月末の3時期で振り返る',
              properties: {
                beginning: {
                  type: 'object',
                  properties: {
                    period: { type: 'string', description: '期間（例：月初 1〜10日）' },
                    summary: { type: 'string', description: 'この時期の傾向や空気感（30-50文字）' },
                    keyQuote: { type: 'string', description: 'この時期を象徴する日記の引用' },
                    mood: { type: 'string', enum: ['busy', 'peaceful', 'challenging', 'growing', 'joyful', 'reflective'] }
                  },
                  required: ['period', 'summary', 'mood']
                },
                middle: {
                  type: 'object',
                  properties: {
                    period: { type: 'string', description: '期間（例：月中 11〜20日）' },
                    summary: { type: 'string' },
                    keyQuote: { type: 'string' },
                    mood: { type: 'string', enum: ['busy', 'peaceful', 'challenging', 'growing', 'joyful', 'reflective'] }
                  },
                  required: ['period', 'summary', 'mood']
                },
                end: {
                  type: 'object',
                  properties: {
                    period: { type: 'string', description: '期間（例：月末 21〜31日）' },
                    summary: { type: 'string' },
                    keyQuote: { type: 'string' },
                    mood: { type: 'string', enum: ['busy', 'peaceful', 'challenging', 'growing', 'joyful', 'reflective'] }
                  },
                  required: ['period', 'summary', 'mood']
                }
              },
              required: ['beginning', 'middle', 'end']
            },
            // セクション3: 価値観の発見（パーセンテージ廃止）
            valueDiscovery: {
              type: 'object',
              description: '日記から発見した価値観（順位で表現、パーセンテージなし）',
              properties: {
                primaryValue: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: '価値観の名前（例：家族との繋がり）' },
                    evidence: {
                      type: 'array',
                      description: 'この価値観を示す日記の引用（2-3個）',
                      items: { type: 'string' }
                    },
                    insight: { type: 'string', description: 'この価値観についての洞察（50-80文字）' }
                  },
                  required: ['name', 'evidence', 'insight']
                },
                secondaryValues: {
                  type: 'array',
                  description: '2番目以降の価値観（2-3個）',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      briefEvidence: { type: 'string', description: '簡潔な根拠（具体的な引用や傾向）' }
                    },
                    required: ['name', 'briefEvidence']
                  }
                },
                hiddenInsight: { type: 'string', description: 'ユーザーが気づいていなさそうな発見（80-120文字）' }
              },
              required: ['primaryValue', 'secondaryValues', 'hiddenInsight']
            },
            // セクション4: ハイライト
            highlights: {
              type: 'array',
              description: '特に印象的だった日（2-4個）',
              items: {
                type: 'object',
                properties: {
                  date: { type: 'string', description: '日付（YYYY-MM-DD）' },
                  type: {
                    type: 'string',
                    enum: ['achievement', 'connection', 'discovery', 'turning_point']
                  },
                  title: { type: 'string', description: 'タイトル（15-25文字、詩的に）' },
                  description: { type: 'string', description: '説明（50-80文字）' },
                  quote: { type: 'string', description: '日記からの引用' },
                },
                required: ['date', 'type', 'title', 'description', 'quote'],
              },
            },
            // セクション5: 未来の自分への手紙
            letterToFutureSelf: {
              type: 'string',
              description: '1年後の自分への手紙（200-300文字）。「1年後の自分へ。」で始め、日記の言葉を引用し、「○年○月の自分より」で終える'
            },
            // セクション6: 成長と課題
            growth: {
              type: 'object',
              description: '成長と課題',
              properties: {
                improvements: {
                  type: 'array',
                  description: '成長した点（2-3個、各30-50文字）',
                  items: { type: 'string' },
                },
                challenges: {
                  type: 'array',
                  description: '次の月の課題（2-3個、各30-50文字）',
                  items: { type: 'string' },
                },
                transformation: {
                  type: 'string',
                  description: '月初→月末の変化（50-80文字）',
                },
              },
              required: ['improvements', 'challenges', 'transformation'],
            },
            // セクション7: 問いかけ
            question: {
              type: 'string',
              description: '次の月への具体的なアクション提案（60-100文字）'
            },
          },
          required: ['lifeContextSummary', 'storyline', 'valueDiscovery', 'highlights', 'letterToFutureSelf', 'growth', 'question'],
        }, data.locale),
        temperature: 0.8,
        maxOutputTokens: 16384,
        timeoutMs: 160_000, // 関数のタイムアウト（180秒）内に収める
        apiKeys,
        geminiModel: DEFAULT_GEMINI_MODEL,
        geminiPromptMode: 'combined',
      });

      // プロンプト自体がブロックされた場合
      if (generated.finishReason === 'BLOCKED') {
        return generateFallbackMonthlyInsight(data);
      }

      const content = generated.content;

      if (!content) {
        console.error('[generateMonthlyInsight] Empty response');
        return generateFallbackMonthlyInsight(data);
      }

      console.log('[generateMonthlyInsight] Response length:', content.length, 'chars');

      const parsed = parseMonthlyInsightResponse(content);

      if (!parsed) {
        console.error('[generateMonthlyInsight] Failed to parse response');
        return generateFallbackMonthlyInsight(data);
      }

      console.log('[generateMonthlyInsight] Success');
      return parsed;
    } catch (error) {
      console.error('[generateMonthlyInsight] Error:', error instanceof Error ? error.name : 'unknown');
      // 402（課金停止）は定型文で埋めない（再生成のとき、保存済みのふりかえりが定型文で上書きされるため）
      if (error instanceof HttpsError) {
        throw error;
      }
      return generateFallbackMonthlyInsight(data);
    }
  }
);

// 人生ノート「やりたいこと」の次の一歩の案（./wishStep.ts）
export { suggestWishStep } from './wishStep';

// アカウントの削除（./accountDeletion.ts）
export { deleteMyAccount } from './accountDeletion';
