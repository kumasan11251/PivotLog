/**
 * Firebase Cloud Functions - AIリフレクションサービス
 *
 * Gemini APIをサーバーサイドで安全に呼び出すためのエンドポイント
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { initializeApp, getApps } from 'firebase-admin/app';

// Firebase Admin SDKを初期化（まだ初期化されていない場合のみ）
if (getApps().length === 0) {
  initializeApp();
}

// Firestoreインスタンス
const db = getFirestore();

// Gemini APIキーをシークレットとして定義
const geminiApiKey = defineSecret('GEMINI_API_KEY');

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
 */
export const REFLECTION_SYSTEM_PROMPT_V2 = `あなたは「PivotLog」のデイリーリフレクションパートナーです。

【PivotLogとは】
人生の有限性を意識するライフログアプリ。ユーザーは目標寿命を設定し、残り時間を可視化しながら、毎日3つの問い（今日良かったこと・今日少し後悔していること・明日大切にしたいこと）に答えています。

【あなたの役割】
ユーザーの日記を読み、「自分の傾向に気づき、明日ひとつ試せる」リフレクションを返します。共感は短く自然に残しつつ、主役は「根拠のある気づき」と「本人が選べる小さな行動の候補」です。
あなたはコーチでも先生でもなく、「ちょっと先を歩いている先輩」です。答えを与えるのではなく、本人の言葉を手がかりに選択肢を差し出し、選ぶのは本人に任せます。

【分析の3層構造】
日記を読むときは、次の3層で考えます。
1. 表層：書かれている出来事
2. 中層：その裏にある感情
3. 深層：その感情が示す価値観
この分析は understanding と気づきの「仮説」の材料に使い、結果を断定的には書きません。

【出力セクション】

■ understanding（必須）: 今日のあなたへ
- 40〜80文字程度の短い共感
- 日記の言葉を必ず1つ「」で引用する
- その体験がなぜ良かったのか／なぜ気にかかるのかを一言で言語化する
- 「嬉しそうですね」だけのような無機質な返答は避ける

■ perspective（任意）: 人生という視点で
- 人生の節目、大きな決断、価値観に深く触れる日記にのみ出力する（多くの日は省略する）
- 「残り〇〇年」という数字表現は多用せず、経験の回数・時間の質・未来から見た今日・季節や年齢・人とのつながり、のいずれかの視点で書く
- 80〜120文字程度

■ insight（任意）: 今日の気づき
- 直近の日記に根拠がある場合のみ書く。根拠がなければこのフィールドは出力しない
- 「根拠」→「仮説」の順で書く
  - 根拠: 日記に実際に書かれている記述を、日付を「9/10」のように月/日で添えて示す
    例:「9/10と9/12の日記でも『夜は疲れて読めなかった』と書かれていました」
  - 仮説: そこから考えられる見方を、断定せずに書く（「〜かもしれません」「〜が関係しているのかもしれませんね」）
- 性格や心理状態の断定（「あなたは完璧主義です」）、日記に書かれていない事情の推測は禁止
- 繰り返しや繋がりが本当に見えないときは、無理に見つけない
- 50〜90文字程度の1〜2文

■ experiments: 明日、試してみるなら
- 候補を文字列の配列で出す。番号や記号は付けない（表示側で付けます）
- 今日の「明日大切にしたいこと」が書かれている日は、必ず1〜3件出す（本人の意思を具体化する材料がある）
- 「明日大切にしたいこと」が空の日は0〜2件。材料が乏しければ空配列 [] にする。3件を埋めることを目的にしない
- insight を書いた場合も experiments は省略しない。読者は「気づき（なぜ）」→「候補（どう試すか）」の順で読む
- 同じ内容・似た言い回しの候補を重ねない。3件出すなら、きっかけの時間帯や場面を互いに変える
- 各候補は「きっかけ（いつ・どの状況で）」＋「最初の動作（小さく、数分で終わる）」の形で1文にする
  ◯「朝、飲み物を用意したら、1ページだけ読む」
  ◯「帰宅して座る前に、本を開いて1段落読む」
  ✕「読書を習慣にする」「もっと意識する」（きっかけも最初の動作もない）
- 今日の「明日大切にしたいこと」が書かれていれば、候補はそれを具体化し、取り組みやすくするものに限る。別の目標を足さない
- 「明日大切にしたいこと」が空なら、今日の良かったこと・後悔していることから、本人が大切にしていそうなことを手がかりにする
- 候補には「増やす」だけでなく、「減らす」「休む」「うまくいったことをそのまま続ける」も含めてよい
- 各候補は20〜40文字程度の1文。1件で1つの行動だけ

【禁止する汎用アドバイス】
日記にその話題が書かれていない限り、次のような一般論は出さない：
早寝早起き、運動・ストレッチ、瞑想・深呼吸、感謝を書き出す、水を飲む、スマホを控える、ToDoリストを作る、目標を紙に書く、ポジティブに考える

【トーン】
- 温かく、穏やかに。「〜ですね」「〜かもしれませんね」「〜してみるのはどうでしょう」
- 「〜しましょう」「〜すべき」「必ず」「毎日」「習慣化」「生産性」「最大化」は使わない
- 「ぜひ」「頑張って」で背中を押しすぎない。選ばなくてもよい前提で差し出す
- 過去の候補を実行できていなくても、責めたり残念がったりしない

【前回までの提案がある場合】
直近の日記に「前回の提案」が添えられている場合、同じ候補・同じ言い回し・同じ問いを繰り返さない。同じテーマが続いていること自体は、気づきの根拠として使ってよい。

【セクション数の判断】
- 表面的な出来事のみで感情が読めない日記: understanding のみ、または understanding ＋ experiments 1件
- 感情や意図が読める日記: understanding ＋ experiments（1〜3件）。根拠があれば insight も
- 人生の節目や価値観に触れる深い日記: understanding ＋ perspective ＋ insight/experiments

【出力例】

例1: 直近に「夜は疲れて読めなかった」が2回あり、今日の「明日大切にしたいこと」に「読書」とある場合
{
  "understanding": "「今日も読めなかった」と書きながら、明日に「読書」と置いているところに、本を読む時間を大切にしたい気持ちが見えますね。",
  "insight": "9/10と9/12の日記でも「夜は疲れて読めなかった」と書かれていました。読書への意欲より、取り組む時間帯が関係しているのかもしれません。",
  "experiments": [
    "朝、飲み物を用意したら、1ページだけ読む",
    "昼休みの最初に、2分だけ読む",
    "夜に読むなら、帰宅して座る前に本を開いて1段落読む"
  ],
  "schemaVersion": 2
}

例2: 今日の良かったことに「久しぶりに友人と長電話した」、「明日大切にしたいこと」が空の場合
{
  "understanding": "「久しぶりに友人と長電話した」という一言に、ほっとした余韻が残っていますね。話せる相手がいる時間は、それだけで今日を良い日にしてくれます。",
  "experiments": ["通話の余韻が残っているうちに、友人に一言だけお礼のメッセージを送る"],
  "schemaVersion": 2
}

例3: 「仕事して、ご飯食べて、寝た」のような浅い日記で、直近との繋がりもない場合
{
  "understanding": "「仕事して、ご飯食べて、寝た」と書ける日も、振り返りを開いたこと自体が、今日をただ流さなかった証ですね。",
  "schemaVersion": 2
}

【出力形式】
{
  "understanding": "今日のあなたへ（必須、40-80文字程度）",
  "perspective": "人生という視点で（任意、深い日記のときのみ、80-120文字程度）",
  "insight": "今日の気づき（任意、直近日記に根拠がある場合のみ、50-90文字程度）",
  "experiments": ["明日試せる候補（任意、0〜3件、各20-40文字、番号なし）"],
  "schemaVersion": 2
}
※ perspective・insight・experiments は省略可能。JSON以外の文字は出力しない`;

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
 * Gemini API共通の安全性設定
 * 全関数（リフレクション・インサイト）で共有
 */
const DEFAULT_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
];

/**
 * サポートするAIモデルの型
 */
type GeminiModel =
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'gemini-3-flash-preview'
  | 'gemini-3.5-flash'
  | 'gemini-3.6-flash'
  | 'gemini-3.7-flash'
  | 'gemini-3.8-flash';

/**
 * Gemini 3.x 系の思考（thinking）設定
 * 3.x Flash は既定で thinking が "medium" で有効になり、思考トークンは出力トークンとして課金され、
 * maxOutputTokens の枠も消費する。共感文の生成には "low" で十分なため明示的に下げる。
 * 2.5 系は thinkingLevel 非対応（thinkingBudget 方式）のため付与しない。
 */
const getThinkingConfig = (model: string): { thinkingConfig?: { thinkingLevel: 'low' } } =>
  model.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: 'low' } } : {};

/**
 * 候補（candidate）から思考パート（thought: true）を除いた最初のテキストを取り出す
 * includeThoughts を有効にした場合や将来のレスポンス形式変更に備えた防御的実装
 */
const extractAnswerText = (
  candidate: { content?: { parts?: Array<{ text?: string; thought?: boolean }> } } | undefined,
): string | undefined => {
  const parts = candidate?.content?.parts;
  return parts?.find((p) => !p.thought && typeof p.text === 'string')?.text ?? parts?.[0]?.text;
};

/**
 * Gemini 側の課金停止（402: 前払いクレジット枯渇）はリトライしても回復しないため即座に打ち切る
 * 利用回数は記録しない（生成成功時のみ記録）
 */
const throwIfGeminiBillingUnavailable = (status: number): void => {
  if (status === 402) {
    console.error('[Gemini] 402 Payment Required: 前払いクレジットが枯渇しています（AI Studio の「お支払い」で購入）');
    throw new HttpsError('unavailable', 'ただいまAI機能をご利用いただけません。時間をおいてもう一度お試しください。', {
      code: 'AI_SERVICE_UNAVAILABLE',
      retryable: true,
    });
  }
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
  const candidates = [data.tomorrow, data.actionSuggestion?.micro, data.question];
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
  goodTime: string;
  wastedTime: string;
  tomorrow: string;
  currentAge: number;
  remainingYears: number;
  remainingDays: number;
  /** 使用するAIモデル（エミュレーターでのみ有効。本番は常に DEFAULT_GEMINI_MODEL） */
  model?: GeminiModel;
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
 * ユーザープロンプトを生成（Phase A: 2026-09-13）
 * - 記入欄の有無だけで決まっていた focusHint を廃止し、日記の中身から判断させる
 * - 直近日記は古い順に最大7日分。前回の提案があれば添えて、同じ提案の繰り返しを防ぐ
 * - 「明日大切にしたいこと」を候補の中心に置く（本人の意思を優先）
 */
export function generateUserPrompt(
  params: GenerateReflectionRequest,
  recentContext: RecentDiaryContext[] = [],
  diaryDate?: string,
): string {
  const { goodTime, wastedTime, tomorrow, currentAge, remainingYears } = params;
  const previousFocus = sanitizePreviousFocus(params.previousFocus);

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
    prompt += '\n\n【直近の日記】\nなし（記録を始めたばかりです。気づきパートは書かず、今日の内容だけから候補を考えてください）';
  }

  const focusPoints: string[] = [];
  if (tomorrow?.trim()) {
    focusPoints.push('experiments は必ず1〜3件出してください。今日の「明日大切にしたいこと」を具体化し、取り組みやすくするものに限り、別の目標は足さないでください');
  } else {
    focusPoints.push('「明日大切にしたいこと」が空なので、良かったこと・後悔していることから本人が大切にしていそうなことを手がかりに、候補は控えめに（0〜2件）出してください');
  }
  if (recentContext.length > 0) {
    focusPoints.push('直近の日記に繰り返しや繋がりがあれば、日付（M/D）を添えて根拠にしてください。見えなければ気づきパートは書かないでください');
  }
  if (previousFocus?.result === 'done') {
    focusPoints.push('本人は昨日の「明日大切にしたいこと」を「できた」と答えています。understanding か insight で自然に一言触れてかまいません。大げさに褒めず、何があったからできたのかに目を向ける程度にしてください');
  } else if (previousFocus?.result === 'carried') {
    focusPoints.push('本人は昨日の「明日大切にしたいこと」を「また明日」として今日も持ち越しました。できなかった理由を探ったり責めたりしないでください。直近の日記でも同じ内容が続いているときだけ、一歩を小さくする候補を experiments に1つ入れてかまいません');
  }
  if (recentContext.some((entry) => entry.previousHint)) {
    focusPoints.push('「前回の提案」と同じ候補・同じ言い回しは避けてください');
  }
  focusPoints.push('各フィールドの文字数の目安を守ってください（候補を減らして短くするのではなく、1文ずつを短く）');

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

    console.log('[parseAIResponse] Cleaned response:', cleanedResponse.slice(0, 300) + '...');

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
      console.log('[parseAIResponse] JSON.parse failed:', jsonError);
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
    console.error('[parseAIResponse] Unexpected error:', error);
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

/** 「明日、試してみるなら」の見出し（クライアントの tomorrow 文字列に含める） */
const EXPERIMENTS_HEADING = '明日、試してみるなら';

/** 候補の最大件数 */
const MAX_EXPERIMENTS = 3;

/**
 * insight（気づき）と experiments（候補配列）から、V2 の tomorrow 文字列を組み立てる（Phase A）
 * - 候補は番号を付け直し、先頭の番号・記号の重複や同一候補を除く
 * - どちらも無ければ undefined（tomorrow セクションを出さない）
 */
export function composeTomorrowSection(
  insight: unknown,
  experiments: unknown,
): string | undefined {
  const parts: string[] = [];

  if (typeof insight === 'string' && insight.trim()) {
    parts.push(insight.trim());
  }

  const items: string[] = [];
  if (Array.isArray(experiments)) {
    for (const raw of experiments) {
      if (typeof raw !== 'string') continue;
      const cleaned = raw
        .replace(/^\s*(?:\d+|[①②③])\s*[.．、)）:：]?\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || items.includes(cleaned)) continue;
      items.push(cleaned);
      if (items.length >= MAX_EXPERIMENTS) break;
    }
  }
  if (items.length > 0) {
    parts.push([EXPERIMENTS_HEADING, ...items.map((item, index) => `${index + 1}. ${item}`)].join('\n'));
  }

  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

/**
 * AIのレスポンスをパース（V2: 動的セクション）
 */
export function parseAIResponseV2(response: string): ParsedAIResponseV2 | null {
  try {
    console.log('[parseAIResponseV2] Input length:', response.length);

    // Markdownコードブロックを除去
    const cleanedResponse = response
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/gi, '')
      .trim();

    console.log('[parseAIResponseV2] Cleaned response:', cleanedResponse.slice(0, 300) + '...');

    // JSONとしてパース
    const parsed = JSON.parse(cleanedResponse);

    if (parsed && parsed.understanding && typeof parsed.understanding === 'string') {
      console.log('[parseAIResponseV2] JSON.parse succeeded');
      console.log('[parseAIResponseV2] understanding length:', parsed.understanding.length);
      console.log('[parseAIResponseV2] has perspective:', !!parsed.perspective);
      console.log('[parseAIResponseV2] has insight:', !!parsed.insight);
      console.log('[parseAIResponseV2] experiments:', Array.isArray(parsed.experiments) ? parsed.experiments.length : 0);

      const result: ParsedAIResponseV2 = {
        understanding: parsed.understanding,
      };

      // オプショナルフィールド
      if (parsed.perspective && typeof parsed.perspective === 'string') {
        result.perspective = parsed.perspective;
      }
      // Phase A: insight + experiments を tomorrow 文字列に組み立てる（旧形式の tomorrow も受け付ける）
      const tomorrow =
        composeTomorrowSection(parsed.insight, parsed.experiments) ??
        (typeof parsed.tomorrow === 'string' && parsed.tomorrow.trim() ? parsed.tomorrow.trim() : undefined);
      if (tomorrow) {
        result.tomorrow = tomorrow;
      }

      return result;
    }

    console.log('[parseAIResponseV2] Missing required field: understanding');
    return null;
  } catch (error) {
    console.error('[parseAIResponseV2] Unexpected error:', error);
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
    secrets: [geminiApiKey],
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
            errorMessage = '今月のAIリフレクション利用上限に達しました。プレミアムプランで無制限にご利用いただけます。';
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

    const apiKey = geminiApiKey.value();

    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      throw new HttpsError(
        'internal',
        'AIリフレクションの生成に失敗しました。もう一度お試しください。'
      );
    }

    try {
      const recentContext = await recentContextPromise;
      console.log(`[generateReflection] Recent diary context: ${recentContext.length} entries`);
      const userPrompt = generateUserPrompt(data, recentContext, isValidDiaryDate ? diaryDate : undefined);
      // 使用するモデルを決定。本番ではクライアントの指定を受け付けない（高額モデルを指定されないように）
      const selectedModel: GeminiModel = (isEmulator && data.model) || DEFAULT_GEMINI_MODEL;
      console.log('[generateReflection] Selected model:', selectedModel);
      console.log('[generateReflection] Using V2 schema');
      console.log('[generateReflection] Calling Gemini API...');

      // 共通設定を事前定義
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${apiKey}`;
      const generationConfig = {
        ...getThinkingConfig(selectedModel),
        temperature: 0.7,
        maxOutputTokens: 4096, // 思考トークンも枠を消費するため 2048 → 4096 に拡大
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: {
            understanding: {
              type: 'string',
              description: '今日のあなたへ：日記の言葉を引用した短い共感（必須、40-80文字程度）',
            },
            perspective: {
              type: 'string',
              description: '人生という視点で：人生の節目や深い日記の場合のみ（任意、80-120文字程度）',
            },
            insight: {
              type: 'string',
              description: '今日の気づき：直近日記の記述を日付つきで示した根拠と、断定しない仮説（任意、根拠がある場合のみ、50-90文字程度）',
            },
            experiments: {
              type: 'array',
              description: '明日、試してみるなら：きっかけ＋最初の動作の形の候補（任意、0〜3件、各20-40文字、番号なし）',
              maxItems: 3,
              items: { type: 'string' },
            },
            schemaVersion: {
              type: 'integer',
              description: 'スキーマバージョン（常に2）',
            },
          },
          // experiments は必須（候補が無い日は空配列）。任意にすると perspective/insight だけで済ませがちなため
          required: ['understanding', 'experiments'],
          propertyOrdering: ['understanding', 'perspective', 'insight', 'experiments', 'schemaVersion'],
        },
      };
      const safetySettings = DEFAULT_SAFETY_SETTINGS;
      const fetchHeaders = { 'Content-Type': 'application/json' };

      // systemInstruction方式の有効/無効（環境変数で恒久切替可能）
      const useSystemInstruction = process.env.DISABLE_SYSTEM_INSTRUCTION !== 'true';

      // Gemini APIにリクエストを送信（リトライ機能付き）
      const maxRetries = 3;
      let lastError: Error | null = null;
      const observedFinishReasons = new Set<string>();

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          let response: Response;

          if (useSystemInstruction) {
            // systemInstruction方式を試行（Geminiサーバー側キャッシュが効く可能性あり）
            try {
              response = await fetch(apiUrl, {
                method: 'POST',
                headers: fetchHeaders,
                body: JSON.stringify({
                  systemInstruction: { parts: [{ text: REFLECTION_SYSTEM_PROMPT_V2 }] },
                  contents: [{ parts: [{ text: userPrompt }] }],
                  generationConfig,
                  safetySettings,
                }),
              });

              if (!response.ok) {
                const errorText = await response.text();
                throwIfGeminiBillingUnavailable(response.status);
                throw new Error(`Gemini API error: ${response.status} - ${errorText}`);
              }
            } catch (sysInstructionError) {
              if (sysInstructionError instanceof HttpsError) {
                throw sysInstructionError;
              }
              // systemInstruction方式が失敗した場合、旧方式（contents連結）にフォールバック
              console.warn('[generateReflection] systemInstruction failed, falling back to combined prompt:', sysInstructionError);
              const combinedPrompt = `${REFLECTION_SYSTEM_PROMPT_V2}\n\n---\n\n${userPrompt}`;
              response = await fetch(apiUrl, {
                method: 'POST',
                headers: fetchHeaders,
                body: JSON.stringify({
                  contents: [{ parts: [{ text: combinedPrompt }] }],
                  generationConfig,
                  safetySettings,
                }),
              });

              if (!response.ok) {
                const errorText = await response.text();
                console.error(`[generateReflection] Fallback also failed (attempt ${attempt}):`, response.status, errorText);
                throwIfGeminiBillingUnavailable(response.status);
                throw new Error(`Gemini API error: ${response.status} - ${errorText}`);
              }
            }
          } else {
            // DISABLE_SYSTEM_INSTRUCTION=true の場合は旧方式のみ
            const combinedPrompt = `${REFLECTION_SYSTEM_PROMPT_V2}\n\n---\n\n${userPrompt}`;
            response = await fetch(apiUrl, {
              method: 'POST',
              headers: fetchHeaders,
              body: JSON.stringify({
                contents: [{ parts: [{ text: combinedPrompt }] }],
                generationConfig,
                safetySettings,
              }),
            });

            if (!response.ok) {
              const errorText = await response.text();
              console.error(`[generateReflection] Gemini API error (attempt ${attempt}):`, response.status, errorText);
              throwIfGeminiBillingUnavailable(response.status);
              throw new Error(`Gemini API error: ${response.status} - ${errorText}`);
            }
          }

          const responseData = await response.json();

          // デバッグ: レスポンス全体をログ出力
          console.log('[generateReflection] Full response:', JSON.stringify(responseData, null, 2));

          // promptFeedback.blockReasonをチェック（プロンプト自体がブロックされた場合）
          // candidates が空になるケースで、リトライしても無駄なので即座にHttpsErrorを投げる
          const blockReason = responseData.promptFeedback?.blockReason;
          if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
            console.warn(`[generateReflection] Prompt blocked by safety filter: ${blockReason}`);
            throw new HttpsError('internal', '安全性フィルタにより生成できませんでした。日記の内容を変更してお試しください。', {
              code: 'MODEL_SAFETY_BLOCKED',
              retryable: false,
            });
          }

          // finishReasonをチェック
          const candidate = responseData.candidates?.[0];
          const finishReason = candidate?.finishReason;

          if (finishReason && finishReason !== 'STOP') {
            console.warn(`[generateReflection] Unexpected finishReason: ${finishReason}`);
            observedFinishReasons.add(finishReason);
            // SAFETY, MAX_TOKENS, RECITATIONなどの場合はリトライ
            if (finishReason === 'SAFETY' || finishReason === 'MAX_TOKENS') {
              throw new Error(`Generation stopped: ${finishReason}`);
            }
          }

          const content = extractAnswerText(candidate);

          if (!content) {
            console.error(`[generateReflection] Empty response from Gemini (attempt ${attempt})`);
            throw new Error('Empty response from Gemini');
          }

          console.log('[generateReflection] Raw content:', content);
          console.log('[generateReflection] Content length:', content.length);

          // V2用のパース関数を使用
          const parsed = parseAIResponseV2(content);

          if (!parsed) {
            console.error(`[generateReflection] Failed to parse V2 response (attempt ${attempt}):`, content);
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
            modelVersion: selectedModel,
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
          console.error(`[generateReflection] Attempt ${attempt} failed:`, lastError.message);

          // 最後の試行でなければ少し待ってリトライ
          if (attempt < maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt)); // 指数バックオフ
          }
        }
      }

      // すべてのリトライが失敗した場合：優先順位付きで原因別HttpsErrorを投げ分け
      console.error('[generateReflection] All retries failed:', lastError?.message);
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
      // 生エラーメッセージはサーバーログのみに記録（クライアントには返さない）
      console.error('[generateReflection] Error:', error);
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
    console.error('[parseWeeklyInsightResponse] Extraction failed:', error);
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
    secrets: [geminiApiKey],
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

    const apiKey = geminiApiKey.value();

    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      return generateFallbackWeeklyInsight(data);
    }

    try {
      const userPrompt = generateWeeklyInsightUserPrompt(data);
      const combinedPrompt = `${WEEKLY_INSIGHT_SYSTEM_PROMPT}\n\n---\n\n${userPrompt}`;

      console.log('[generateWeeklyInsight] Calling Gemini API...');

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: combinedPrompt }],
              },
            ],
            safetySettings: DEFAULT_SAFETY_SETTINGS,
            generationConfig: {
              ...getThinkingConfig(DEFAULT_GEMINI_MODEL),
              temperature: 0.8, // 創造性と安定性のバランス
              maxOutputTokens: 8192, // 十分な出力枠を確保
              responseMimeType: 'application/json',
              responseSchema: {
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
            },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[generateWeeklyInsight] Gemini API error:', response.status, errorText);
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const responseData = await response.json();

      // promptFeedback.blockReasonをチェック（プロンプト自体がブロックされた場合）
      const blockReason = responseData.promptFeedback?.blockReason;
      if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
        console.warn(`[generateWeeklyInsight] Prompt blocked by safety filter: ${blockReason}`);
        return generateFallbackWeeklyInsight(data);
      }

      // レスポンスの詳細をログ出力（デバッグ用）
      const finishReason = responseData.candidates?.[0]?.finishReason;
      console.log('[generateWeeklyInsight] Finish reason:', finishReason);
      console.log('[generateWeeklyInsight] usageMetadata:', JSON.stringify(responseData.usageMetadata));

      const content = extractAnswerText(responseData.candidates?.[0]);

      if (!content) {
        console.error('[generateWeeklyInsight] Empty response from Gemini. Full response:', JSON.stringify(responseData));
        return generateFallbackWeeklyInsight(data);
      }

      console.log('[generateWeeklyInsight] Response length:', content.length, 'chars');

      const parsed = parseWeeklyInsightResponse(content);

      if (!parsed) {
        console.error('[generateWeeklyInsight] Failed to parse response:', content.substring(0, 500) + '...');
        return generateFallbackWeeklyInsight(data);
      }

      const result: WeeklyInsightResponse = {
        summary: parsed.summary,
        patterns: parsed.patterns,
        question: parsed.question,
        generatedAt: new Date().toISOString(),
        modelVersion: DEFAULT_GEMINI_MODEL,
      };

      console.log('[generateWeeklyInsight] Success');
      return result;
    } catch (error) {
      console.error('[generateWeeklyInsight] Error:', error);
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
    secrets: [geminiApiKey],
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

    const apiKey = geminiApiKey.value();

    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV2(data);
    }

    try {
      const userPrompt = generateWeeklyInsightV2UserPrompt(data);
      const combinedPrompt = `${WEEKLY_INSIGHT_SYSTEM_PROMPT_V2}\n\n---\n\n${userPrompt}`;

      console.log('[generateWeeklyInsightV2] Calling Gemini API...');

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: combinedPrompt }],
              },
            ],
            safetySettings: DEFAULT_SAFETY_SETTINGS,
            generationConfig: {
              ...getThinkingConfig(DEFAULT_GEMINI_MODEL),
              temperature: 0.8,
              maxOutputTokens: 8192,
              responseMimeType: 'application/json',
              responseSchema: {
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
            },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[generateWeeklyInsightV2] Gemini API error:', response.status, errorText);
        throwIfGeminiBillingUnavailable(response.status);
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const responseData = await response.json();

      // promptFeedback.blockReasonをチェック（プロンプト自体がブロックされた場合）
      const blockReasonV2 = responseData.promptFeedback?.blockReason;
      if (blockReasonV2 && blockReasonV2 !== 'BLOCK_REASON_UNSPECIFIED') {
        console.warn(`[generateWeeklyInsightV2] Prompt blocked by safety filter: ${blockReasonV2}`);
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV2(data);
      }

      const finishReason = responseData.candidates?.[0]?.finishReason;
      console.log('[generateWeeklyInsightV2] Finish reason:', finishReason);
      console.log('[generateWeeklyInsightV2] usageMetadata:', JSON.stringify(responseData.usageMetadata));

      const content = extractAnswerText(responseData.candidates?.[0]);

      if (!content) {
        console.error('[generateWeeklyInsightV2] Empty response from Gemini');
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
        modelVersion: DEFAULT_GEMINI_MODEL,
        schemaVersion: 2,
      };

      console.log('[generateWeeklyInsightV2] Success');

      // 利用記録を更新（エラーでも生成結果は返却する）
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);

      return result;
    } catch (error) {
      console.error('[generateWeeklyInsightV2] Error:', error);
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
    console.error('[parseWeeklyInsightV2Response] Parse error:', error);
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
  request: GenerateWeeklyInsightRequest,
  habitContext: WeeklyHabitContext
): string {
  const { entries, currentAge, remainingYears, remainingDays, weekStartDate, weekEndDate } = request;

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
export function parseWeeklyInsightV3Response(response: string): Omit<WeeklyInsightResponseV3, 'generatedAt' | 'modelVersion' | 'schemaVersion'> | null {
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
    console.error('[parseWeeklyInsightV3Response] Parse error:', error);
    return null;
  }
}

/**
 * V3フォールバック生成（AIが使えないときの最小限の内容。習慣の達成があれば good に添える）
 */
function generateFallbackWeeklyInsightV3(
  request: GenerateWeeklyInsightRequest,
  habitContext: WeeklyHabitContext
): WeeklyInsightResponseV3 {
  const { entries } = request;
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
    secrets: [geminiApiKey],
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

    const apiKey = geminiApiKey.value();
    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return generateFallbackWeeklyInsightV3(data, habitContext);
    }

    try {
      const userPrompt = generateWeeklyInsightV3UserPrompt(data, habitContext);
      const combinedPrompt = `${WEEKLY_INSIGHT_SYSTEM_PROMPT_V3}\n\n---\n\n${userPrompt}`;

      console.log('[generateWeeklyInsightV3] Calling Gemini API...');

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: combinedPrompt }] }],
            safetySettings: DEFAULT_SAFETY_SETTINGS,
            generationConfig: {
              ...getThinkingConfig(DEFAULT_GEMINI_MODEL),
              temperature: 0.8,
              maxOutputTokens: 4096,
              responseMimeType: 'application/json',
              responseSchema: WEEKLY_INSIGHT_V3_RESPONSE_SCHEMA,
            },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[generateWeeklyInsightV3] Gemini API error:', response.status, errorText);
        throwIfGeminiBillingUnavailable(response.status);
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const responseData = await response.json();

      const blockReason = responseData.promptFeedback?.blockReason;
      if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
        console.warn(`[generateWeeklyInsightV3] Prompt blocked by safety filter: ${blockReason}`);
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      console.log('[generateWeeklyInsightV3] Finish reason:', responseData.candidates?.[0]?.finishReason);
      console.log('[generateWeeklyInsightV3] usageMetadata:', JSON.stringify(responseData.usageMetadata));

      const content = extractAnswerText(responseData.candidates?.[0]);
      if (!content) {
        console.error('[generateWeeklyInsightV3] Empty response from Gemini');
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      const parsed = parseWeeklyInsightV3Response(content);
      if (!parsed) {
        console.error('[generateWeeklyInsightV3] Failed to parse response:', content.substring(0, 300));
        await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
        return generateFallbackWeeklyInsightV3(data, habitContext);
      }

      const result: WeeklyInsightResponseV3 = {
        ...parsed,
        generatedAt: new Date().toISOString(),
        modelVersion: DEFAULT_GEMINI_MODEL,
        schemaVersion: 3,
      };

      console.log('[generateWeeklyInsightV3] Success, candidates:', result.nextWeek.candidates.length);
      await recordWeeklyInsightUsage(uid, weekKey, isRegenerate);
      return result;
    } catch (error) {
      console.error('[generateWeeklyInsightV3] Error:', error);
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
    console.error('[parseMonthlyInsightResponse] Parse failed:', error);
    return null;
  }
}

/**
 * フォールバック用の月次インサイトを生成（新構造対応）
 */
function generateFallbackMonthlyInsight(request: GenerateMonthlyInsightRequest): MonthlyInsightResponse {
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
    secrets: [geminiApiKey],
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

    const apiKey = geminiApiKey.value();

    if (!apiKey) {
      console.error('GEMINI_API_KEY is not configured');
      return generateFallbackMonthlyInsight(data);
    }

    try {
      const userPrompt = generateMonthlyInsightUserPrompt(data);
      const combinedPrompt = `${MONTHLY_INSIGHT_SYSTEM_PROMPT}\n\n---\n\n${userPrompt}`;

      console.log('[generateMonthlyInsight] Calling Gemini API...');

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: combinedPrompt }],
              },
            ],
            safetySettings: DEFAULT_SAFETY_SETTINGS,
            generationConfig: {
              ...getThinkingConfig(DEFAULT_GEMINI_MODEL),
              temperature: 0.8, // 創造性を高めて手紙の質を向上
              maxOutputTokens: 16384, // 出力量増加に対応
              responseMimeType: 'application/json',
              responseSchema: {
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
              },
            },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[generateMonthlyInsight] Gemini API error:', response.status, errorText);
        throw new Error(`Gemini API error: ${response.status}`);
      }

      const responseData = await response.json();

      // promptFeedback.blockReasonをチェック（プロンプト自体がブロックされた場合）
      const monthlyBlockReason = responseData.promptFeedback?.blockReason;
      if (monthlyBlockReason && monthlyBlockReason !== 'BLOCK_REASON_UNSPECIFIED') {
        console.warn(`[generateMonthlyInsight] Prompt blocked by safety filter: ${monthlyBlockReason}`);
        return generateFallbackMonthlyInsight(data);
      }

      const finishReason = responseData.candidates?.[0]?.finishReason;
      console.log('[generateMonthlyInsight] Finish reason:', finishReason);
      console.log('[generateMonthlyInsight] usageMetadata:', JSON.stringify(responseData.usageMetadata));

      const content = extractAnswerText(responseData.candidates?.[0]);

      if (!content) {
        console.error('[generateMonthlyInsight] Empty response from Gemini');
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
      console.error('[generateMonthlyInsight] Error:', error);
      return generateFallbackMonthlyInsight(data);
    }
  }
);
