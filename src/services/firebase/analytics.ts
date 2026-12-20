/**
 * Firebase Analytics サービス
 *
 * 計測イベントの型定義とロギングヘルパー。
 * D1/D7/D30継続率・DAUはFirebase Analyticsが自動計測するため、
 * ここではプロダクト固有の行動イベントのみを定義する。
 *
 * 方針:
 * - 日記の本文など、ユーザーが書いた内容は絶対に送信しない
 * - 計測失敗がアプリ動作に影響しないよう、エラーは握りつぶしてログのみ出す
 * - GA4はboolean型パラメータの扱いが不安定なため、フラグは 0 | 1 の数値で送る
 */
import { getAnalytics, logEvent, logScreenView as firebaseLogScreenView, setUserProperty } from '@react-native-firebase/analytics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Language } from '../../i18n/language';
import type { MainTabType } from '../../types/navigation';
import type { ReviewPromptTrigger } from '../../utils/reviewPrompt';
import type { LifeMilestoneKind } from '../../utils/lifeMilestones';

// アプリ内で使用するカスタムイベントの一覧。
// イベントを追加するときは必ずここに型を足すこと（呼び出し側で型チェックが効く）。
export type AnalyticsEventParams = {
  language_first_open: { initial_language: Language };
  first_diary_saved_24h: { initial_language: Language };
  /** 日記の保存成功（自動保存含む）。is_new: その日の初回保存かどうか */
  diary_saved: { is_new: 0 | 1; filled_fields: number; has_photo: 0 | 1 };
  /** 今日の1枚を付けた（変えたときも）。source: library=写真を選ぶ / camera=写真を撮る */
  diary_photo_added: { source: 'library' | 'camera'; replaced: 0 | 1 };
  /** 今日の1枚を外した */
  diary_photo_removed: undefined;
  /** 今日の1枚を大きく開いた。days_ago: 日記の日付が今日から何日前か */
  diary_photo_viewed: { days_ago: number };
  /**
   * 無料プランで日記画面の「今日の1枚」の欄を押した（ペイウォールへ進む）。
   * ペイウォール閲覧（paywall_viewed source=diary_photo）の分母になる
   */
  diary_photo_locked_tapped: undefined;
  /** 叶えたいことに表紙の写真を付けた（変えたときも） */
  note_cover_added: { source: 'library' | 'camera'; replaced: 0 | 1 };
  /** 叶えたいことの表紙を外した */
  note_cover_removed: undefined;
  /** 表紙の見せる位置を調整した（「決定」を押した） */
  note_cover_adjusted: undefined;
  /** 無料プランで表紙の「写真を追加」を押した（ペイウォール source=note_cover の分母） */
  note_cover_locked_tapped: undefined;
  /**
   * 日記画面「昨日のあなたの言葉」への答え。result: done=できた / carried=また明日 / cleared=取り消し。
   * carried_in: 「また明日」で今日の「明日、大切にしたいこと」欄に言葉が入った（欄が空だった／既に含んでいた）か
   */
  previous_focus_answered: { result: 'done' | 'carried' | 'cleared'; carried_in: 0 | 1 };
  /** 「また明日」の「足す」／「できた」のあとの「明日も続ける」を押した（result: その時点の答え） */
  previous_focus_appended: { result: 'done' | 'carried' | 'none' };
  /** AIリフレクションの生成リクエスト */
  ai_reflection_requested: undefined;
  /**
   * 無料ユーザーが今月のAIリフレクション枠を使い切った状態で日記画面のカード型導線を見た。
   * 日記の日付ごとに1回（同じ日付の画面を開き直すと再送されるため、集計はユーザー単位でユニーク化）。
   * used_this_month: その時点の今月の利用回数。ペイウォール閲覧（paywall_viewed source=limit_reached）の分母になる
   */
  ai_limit_reached: { used_this_month: number };
  /**
   * 人生ノートの上限カード表示（無料プランで上限に当たり、＋を押した）。
   * ペイウォール閲覧（paywall_viewed source=notes_limit / wish_limit）の分母になる
   */
  notes_limit_reached: { kind: 'insight' | 'wish'; from: 'notes_tab' };
  /** 人生ノートTOPのカードを長押しドラッグで並び替えた。kind: 動かしたノート */
  notes_reordered: { kind: 'insight' | 'wish' };
  /** 人生ノートを新しく書いた。from: いまは人生ノートタブだけ（入口が増えたときのために残す） */
  note_created: { kind: 'insight' | 'wish'; from: 'notes_tab'; note_count: number; is_premium: 0 | 1 };
  /** やりたいことに「できた」を付けた */
  note_wish_done: undefined;
  // やりたいことを長押しで並び替えた（age_changed=1 は年齢をまたいだ）
  wish_reordered: { age_changed: 0 | 1 };
  // 気づきを長押しで並び替えた
  insight_reordered: undefined;
  /** 「気づきを今日の視点に出す」を切り替えた（無料で押したときは locked=1 でペイウォールへ） */
  insight_perspective_toggled: { enabled: 0 | 1; locked: 0 | 1 };
  /** 生成成功したのに保存済み再読込でaiReflectionが見つからなかった（メモリフォールバック発動）。再発監視用 */
  ai_reflection_reload_miss: undefined;
  /** ペイウォール表示。source: どの導線から来たか */
  paywall_viewed: { source: string };
  /** インサイトのチラ見せ（ぼかしプレビュー）表示 */
  insight_teaser_viewed: { type: 'weekly' | 'monthly' };
  /** 購入ボタンタップ */
  purchase_started: { source: string; plan: 'monthly' | 'annual'; offer?: 'welcome_half' };
  /** 購入完了 */
  purchase_completed: { source: string; plan: 'monthly' | 'annual'; offer?: 'welcome_half' };
  /** 購入キャンセル */
  purchase_cancelled: { plan: 'monthly' | 'annual'; offer?: 'welcome_half' };
  /**
   * 購入がエラーで終わった（キャンセル以外）。purchase_started の行き先を completed / cancelled / failed / pending で埋める。
   * reason: RevenueCat の readableErrorCode（例: STORE_PROBLEM_ERROR）。取れなければ 'unknown'
   */
  purchase_failed: { plan: 'monthly' | 'annual'; reason: string; offer?: 'welcome_half' };
  /** 購入は通ったが entitlement がリトライ後も未反映（pending）。復元案内を出した */
  purchase_pending: { plan: 'monthly' | 'annual'; offer?: 'welcome_half' };
  /**
   * ペイウォールでプラン（価格・購入ボタン）まで表示できた。
   * paywall_viewed との差が「プランを見る前に閉じた／表示に失敗した」人数。
   * elapsed_ms: 画面を開いてから表示までの時間。from_cache: 先読みキャッシュで即表示できたか。
   * trial_shown: 初期選択プランにトライアル文言が出たか。
   * welcome_offer: 年額・はじめの1年半額（ウェルカムオファー）の価格で出したか
   */
  paywall_plans_shown: { elapsed_ms: number; from_cache: 0 | 1; trial_shown: 0 | 1; welcome_offer: 0 | 1 };
  /**
   * ペイウォールでプランを表示できなかった。
   * reason: sdk_not_ready=SDK初期化失敗 / billing_unavailable=端末で課金不可（Android） /
   * no_current=Offering未設定 / timeout=15秒超過 / error=取得エラー
   */
  paywall_offerings_failed: {
    reason: 'sdk_not_ready' | 'billing_unavailable' | 'no_current' | 'no_offering' | 'timeout' | 'error';
  };
  /**
   * アカウントの新規作成。method: anonymous_auto=初回起動の自動匿名ログイン /
   * anonymous=認証画面の「ログインせずに始める」 / email=メールで新規登録
   */
  sign_up: { method: 'anonymous_auto' | 'anonymous' | 'email' };
  /** 認証画面からのログイン（Google/Apple は新規・既存を区別しない） */
  login: { method: 'email' | 'google' | 'apple' };
  /** ホームの「毎晩のお知らせ」提案カードの初回表示（端末で1回） */
  reminder_suggestion_shown: undefined;
  /**
   * 年額・はじめの1年半額の案内（ウェルカムオファー）を始めた＝初めてカードを見た（1人1回）。
   * source: 'home'（累計3日）か、きっかけになったペイウォールの入口（notes_limit / diary_photo など）
   * days_before_today: ホームで始まったときだけ。今日より前の記録日数（アップデート前から続けている人は3より大きい）
   */
  welcome_offer_started: { source: string; days_before_today?: number };
  /** ウェルカムオファーの案内が見えた（画面の表示ごとに1回） */
  welcome_offer_card_viewed: { source: string; days_before_today?: number };
  /** ウェルカムオファーのカードの「くわしく見る」（このあと paywall_viewed。ホームは source=welcome_offer） */
  welcome_offer_card_tapped: { source: string };
  /** 半額が始まった瞬間に、半額のペイウォールを自動で開いた（1人1回。このあと paywall_viewed source=welcome_offer） */
  welcome_offer_auto_opened: undefined;
  /** 半額案内中のペイウォールで「月額プランも見る」を押した */
  welcome_offer_monthly_link_tapped: undefined;
  /** 提案カードへの回答。granted: 通知が許可されリマインダーを設定できたか */
  reminder_suggestion_answered: { action: 'accept' | 'dismiss'; granted: 0 | 1 };
  /** オンボーディング完了。skipped: スキップボタン経由かどうか */
  onboarding_completed: { skipped: 0 | 1 };
  /** 初期設定（誕生日・目標寿命）完了 */
  initial_setup_completed: undefined;
  /** 通知タップでアプリを開いた。personalized: 前日の言葉の引用付き通知かどうか */
  notification_opened: { type: string; personalized: 0 | 1 };
  /**
   * リマインダーの再スケジュール（1回の再スケジュール＝1イベント）。
   * 発火前に組み直されて消える通知が分母に混ざるため、
   * 開封率は絶対値ではなく personalized 0/1 間の相対比較として読む
   */
  reminder_scheduled: { personalized: 0 | 1 };
  /** マイルストーン祝福演出の表示 */
  milestone_celebrated: { kind: 'streak' | 'total'; days: number };
  /** 人生の節目カード（生後○日・残り○日・進捗○%など）のその日の初回表示。value: 節目の値 */
  life_milestone_shown: { kind: LifeMilestoneKind; value: number };
  /** ホームの残りの時間・人生の進捗カードを、その日最初のぼかしからタップでめくった（1日1回まで） */
  life_cards_revealed: undefined;
  /**
   * ストア評価依頼（純正 StoreReview）の試行。全ガード通過後、requestReview() 直前に送る。
   * OS はダイアログの表示有無・評価有無を返さないため「試行した事実」のみ。
   * 効果は App Store Connect / Play Console の評価件数と突き合わせて読む
   */
  review_prompt_attempted: { trigger: ReviewPromptTrigger };
  /**
   * 設定の「アプリを評価する」からストアの評価ページを開いた。
   * 純正ダイアログと違って表示保証があるので、review_prompt_attempted とは分けて数える
   */
  review_link_opened: { source: 'settings' };
  /**
   * 週間ふりかえり（V3）の「来週、やりとげたいこと」候補に対する本人の選択。
   * action: adopt=追加 / dismiss=選ばない（smaller は旧バージョンの「小さくする」。現行UIからは送らない）。
   * from: insight=ふりかえり画面から / habit=習慣タブの候補チップから
   */
  weekly_insight_goal_resolved: { action: 'adopt' | 'smaller' | 'dismiss'; from: 'insight' | 'habit' };
  /**
   * 週末のふりかえりカード（日曜のホーム）の表示。1日1回、内容が読み込めた時点で送る。
   * variant: sunday=5ステップ版 / monday=先週のふりかえりが未生成のときの1行版。settled: 済み（対象なし含む）のステップ数
   */
  weekend_review_card_viewed: { variant: 'sunday' | 'monday'; settled: number };
  /**
   * 週末のふりかえりの各ステップへ進んだ。
   * from: card=ホームのカード / diary=日記保存後の「次へ」 / insight=ふりかえり末尾の「来週を仕上げる」 / notification=日曜の通知
   */
  weekend_review_step_tapped: {
    step: 'diary' | 'habits' | 'weekly_goals' | 'generate' | 'next_week';
    from: 'card' | 'diary' | 'insight' | 'notification';
  };
  /** 週末のふりかえりの5ステップが全部済んだ（1日1回） */
  weekend_review_completed: undefined;
  /** タイムホップ（あの日の自分）カードの展開 */
  timehop_viewed: { distance: 'week' | 'month' | 'year' };
  /**
   * メインタブのタップ切り替え（同じタブの再タップは送らない）。
   * tab: 切り替え先、from: 切り替え元。タブ順序の見直し材料にする
   */
  tab_selected: { tab: MainTabType; from: MainTabType };
  /**
   * トライアル資格チェックの判定確定（iOS限定・planごとに1イベント）。
   * 再試行時は重複発火するため、集計時はpaywall_viewed単位でユニーク化する。
   * 本番でunknownの比率が高い場合は「unknown=非表示」方針を再考する
   */
  trial_eligibility_checked: {
    plan: 'monthly' | 'annual';
    status: 'eligible' | 'ineligible' | 'unknown' | 'no_intro_offer' | 'error';
    trial_shown: 0 | 1;
  };
};

// Device-only cohort. Never use a user ID, diary date or diary content as a key.
const cohortKey = '@pivot_log_language_cohort';
let appLanguage: Language | undefined;
let cohortQueue = Promise.resolve();
let firstSaveChecked = false;

function enqueueCohort(action: () => Promise<void>) {
  cohortQueue = cohortQueue.then(action).catch(() => {
    console.warn('[analytics] Language cohort storage unavailable');
  });
  return cohortQueue;
}

export function setAnalyticsLanguage(language: Language, newInstall = false) {
  appLanguage = language;
  if (!newInstall) return;
  const startedAt = Date.now();
  void enqueueCohort(async () => {
    if (await AsyncStorage.getItem(cohortKey) !== null) return;
    await AsyncStorage.setItem(cohortKey, JSON.stringify({ language, startedAt }));
    sendEvent('language_first_open', { initial_language: language }, language);
  });
}

function recordFirstSave(language: Language) {
  const savedAt = Date.now();
  void enqueueCohort(async () => {
    if (firstSaveChecked) return;
    const stored = await AsyncStorage.getItem(cohortKey);
    if (stored) {
      const cohort = JSON.parse(stored);
      if (cohort && (cohort.language === 'en' || cohort.language === 'ja') && Number.isFinite(cohort.startedAt)) {
        const elapsed = savedAt - cohort.startedAt;
        await AsyncStorage.setItem(cohortKey, 'true');
        if (elapsed >= 0 && elapsed < 24 * 60 * 60 * 1000) {
          sendEvent('first_diary_saved_24h', { initial_language: cohort.language }, language);
        }
      }
    }
    firstSaveChecked = true;
  });
}

function sendEvent(name: keyof AnalyticsEventParams, params: AnalyticsEventParams[keyof AnalyticsEventParams], language?: Language) {
  try {
    logEvent(getAnalytics(), name as string, language ? { ...params, app_language: language } : params);
  } catch (error) {
    console.error(`[analytics] イベント送信に失敗: ${name}`, error);
  }
}

/**
 * カスタムイベントを送信する（fire-and-forget）
 */
export function logAnalyticsEvent<K extends keyof AnalyticsEventParams>(
  name: K,
  ...args: AnalyticsEventParams[K] extends undefined ? [] : [AnalyticsEventParams[K]]
): void {
  sendEvent(name, args[0], appLanguage);
  if (appLanguage && name === 'diary_saved' && !firstSaveChecked) recordFirstSave(appLanguage);
}

/**
 * 画面表示を記録する（NavigationContainerのonStateChangeから呼ぶ）
 */
export function logScreenView(screenName: string): void {
  firebaseLogScreenView(getAnalytics(), { screen_name: screenName, screen_class: screenName })
    .catch((error: unknown) => {
      console.error(`[analytics] screen_view送信に失敗: ${screenName}`, error);
    });
}

/**
 * ユーザープロパティを設定する（例: premium = 'true' | 'false'）
 * 継続率・イベントをセグメント比較するときの軸になる
 */
export function setAnalyticsUserProperty(name: string, value: string | null): void {
  setUserProperty(getAnalytics(), name, value)
    .catch((error: unknown) => {
      console.error(`[analytics] ユーザープロパティ設定に失敗: ${name}`, error);
    });
}
