# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

すべて日本語で回答してください。
判断を求める場合は、必ず「AskUserQuestion」ツールを使用すること。

## プロジェクト概要

PivotLogは、残りの人生時間を可視化し、毎日の振り返り日記を通じて意識的な生き方を支援するReact Native/Expoアプリ。ユーザーが設定した目標寿命までのカウントダウン表示と、3つの問い（今日、良かったこと・今日、少し後悔していること・明日、大切にしたいこと）による日記機能が中心。週次・月次のAIインサイト、リマインダー通知、iOS/Androidウィジェットにも対応。

## 開発コマンド

```bash
# 全プラットフォーム同時ビルド（iOS シミュレーター + Android エミュレーター + iOS 実機）
npm run dev:all:device

# シミュレーター/エミュレーターのみ
npm run dev:all

# 個別起動
npm run ios
npm run android
npm run ios:device

# リント
npm run lint
npm run lint:fix

# キャッシュクリア起動
rm -rf node_modules/.cache && npx expo start --clear

# Cloud Functions
cd functions && npm run build          # TypeScriptビルド
cd functions && npm run serve          # ローカルエミュレーター
cd functions && npm run deploy         # デプロイ
```

**ビルドを依頼された場合は、常に `npm run dev:all:device` を使用する。**

## 技術スタック

- **Expo SDK 54** / React Native 0.81.5 / React 19.1.0 / TypeScript strict
- **ナビゲーション**: React Navigation v7 (Native Stack)
- **状態管理**: React Context API（Auth, Theme, Subscription, WeeklyInsight, MonthlyInsight, AIReflection）
- **ストレージ**: AsyncStorage（ローカル）+ Firestore（クラウド同期）
- **認証**: Firebase Auth（匿名、Email、Google、Apple Sign In）
- **AI**: Gemini API / Claude API（Cloud Functions経由でリフレクション・インサイト生成）。呼び出しは `functions/src/llm.ts` の `generateJson()` に集約し、`AI_PROVIDER=claude`（functions の環境変数）で Claude Sonnet 5.5 に切り替わる。コード上の既定は Gemini 3.7 Flash。**本番は 2026-12-10（1.2.0 公開日）から Claude**：`functions/.env`（gitignore 済み・リポジトリに無い）の `AI_PROVIDER=claude` がデプロイ時に読まれるので、このファイルが無い環境からデプロイすると Gemini に戻る
- **ウィジェット**: iOS（SwiftUI/WidgetKit）、Android（Kotlin AppWidgetProvider）
- **スタイリング**: StyleSheet API（CSS-in-JSライブラリ不使用）
- **フォント**: Noto Sans JP / プライマリカラー: `#8B9D83`
- **通知**: expo-notifications（ローカル通知・リマインダー）
- **リント**: ESLint flat config + TypeScript, React, React Hooks, React Native plugins

## アーキテクチャ

### ディレクトリ構成

```
src/
├── components/          # UIコンポーネント（common/, diary/, home/, insight/, icons/）
├── contexts/            # React Context（Auth, Theme, Subscription, Insight系）
├── hooks/               # カスタムフック（AI, 日記, インサイト, ウィジェット同期）
├── screens/             # 画面コンポーネント
├── services/firebase/   # Firebase操作（auth, firestore, functions, aiUsage）
├── services/ai/         # AIサービス（プロンプト, リフレクション生成）
├── services/notification/ # 通知サービス（ローカル通知, リマインダー管理）
├── types/               # 型定義（navigation, widget, aiReflection, subscription等）
├── utils/               # ユーティリティ（storage, widgetBridge, dateUtils等）
├── constants/           # 定数（日記質問, パースペクティブメッセージ等）
└── theme/               # テーマ（colors, fonts, spacing）
functions/src/           # Cloud Functions（Gemini / Claude API連携、llm.ts で切替）
targets/widget/          # iOS SwiftUIウィジェット
android/.../pivotlog/    # Androidネイティブ（ウィジェット, ブリッジ）
```

### ナビゲーションフロー

1. `RootNavigator`が認証状態を判定 → 初回起動は自動で匿名ログイン（オンボーディングに「すでにアカウントをお持ちの方」→ 閉じられる**AuthScreen**）。ログアウト後など未認証の場合は**AuthScreen**（匿名ログインも可能）
2. 認証済みの場合、`MainNavigator`が初期化チェック →
   - 設定済み → **Home**
   - 設定未完了かつオンボーディング未完了 → **Onboarding**
   - 設定未完了かつオンボーディング完了済み → **InitialSetup**（完了後は Home の上に今日の **DiaryEntry** を開く）
3. **Home**画面はTabBarでホーム/記録一覧を切り替え（client-side routing、スタックナビゲーションではない）
4. 日記入力・設定編集・インサイト画面は別スタックスクリーン

新画面追加時: `src/types/navigation.ts`の`RootStackParamList`に定義 → `App.tsx`のStack.Navigatorに登録

### ストレージパターン（二層構造）

- **AsyncStorage**: ローカルキャッシュ。主要キー:
  - `@pivot_log_settings` - ユーザー設定
  - `@pivot_log_diaries` - 日記エントリ
  - `@pivot_log_home_display` - ホーム画面表示設定
  - `@pivot_log_theme` - テーマ設定
  - `@pivot_log_onboarding_complete` - オンボーディング完了状態
  - `@pivot_log_ai_consent` - AI同意状態
  - `@pivot_log_reminder_settings` - リマインダー設定
  - `@pivot_log_widget_settings` - ウィジェット設定
  - `@pivot_log_migrated` - データ移行状態
  - `@pivot_log_skipped_update_version` - 「あとで」でスキップしたアップデートバージョン
  - `@pivot_log_habits` - 習慣（日付→項目一覧）。ログイン中は `_cache_{uid}` 付きキーが Firestore のキャッシュ
  - `@pivot_log_life_milestone_seen` - 人生の節目カード（`src/utils/lifeMilestones.ts`）を演出付きで表示した「日付:節目キー」。端末単位・同期なし
  - `@pivot_log_weekly_goals_expanded` - 習慣タブ「今週、やりとげたいこと」の開閉状態（`open`/`closed`）。端末単位・同期なし。未設定時は目標が空で前週候補がある週だけ自動で開く
  - `@pivot_log_weekend_review` - 週末のふりかえりカード（`src/utils/weekendReview.ts`、テスト `npm run test:weekend-review`）の「習慣・目標を見に行った」印と完了イベント送信済みフラグ。`{date, viewedSteps, completedLogged}`。日付が変わればまっさら。端末単位・同期なし
  - `@pivot_log_review_prompt_history` - ストア評価依頼（純正 StoreReview）の試行履歴。トリガーは `src/utils/reviewPrompt.ts`（連続3・7日／累計10・50・100日はホームの演出完了後、`ai_reflection`／`weekly_insight` は別画面で `src/utils/reviewPromptQueue.ts` に預けてホームに戻ったとき）。30日間隔・年3回・同一トリガー年1回。設定の「アプリを評価する」はストア直リンク（`src/utils/storeReview.ts`）。テスト `npm run test:review-prompt`。端末単位・同期なし
  - `@pivot_log_has_signed_in` - この端末で一度でもログイン状態になった印（`src/contexts/AuthContext.tsx`）。無く、ユーザー別キャッシュ（`@pivot_log_cache_`）も無ければ初回起動とみなし、認証画面を出さずに自動で匿名ログインしてオンボーディングへ進む。ログアウト後・既存アカウントは従来どおり認証画面。端末単位・同期なし
  - `@pivot_log_life_cards_revealed` - ホームの「残りの時間」「人生の進捗」カードを、その日最初のぼかしからタップでめくった日（`YYYY-MM-DD`、1日の開始時刻を反映）。見慣れて背景になるのを防ぐため、その日最初だけぼかし、どちらかをタップ（切替ボタン含む）すると両方晴れてその日はもうぼかさない。記録0日の日はぼかさず、めくった扱いにする（`src/hooks/useLifeCardsVeil.ts` / `src/utils/lifeCardsVeil.ts` / `src/components/home/LifeCardVeil.tsx`、テスト `npm run test:life-cards-veil`）。ぼかしは `expo-blur`（Androidは `dimezisBlurView`）。端末単位・同期なし
  - `@pivot_log_welcome_offer_{uid}` - 年額・はじめの1年半額の個別オファー（ウェルカムオファー）の状態 `{firstShownAt, expiresAt}`。正は Firestore `users/{uid}/settings/welcomeOffer`（始めるときは必ずサーバーを読んでから書き、書けなければ始めない）。今日より前に累計3日記録した無料ユーザーに1人1回、初めて見たときから48時間。ストア側の `welcome_half` Offering の年額に有料の導入オファーがあり、iOSは資格が eligible のときだけ出す（`src/utils/welcomeOffer.ts` / `src/services/welcomeOffer.ts` / `src/hooks/useWelcomeOffer.ts`、テスト `npm run test:welcome-offer`）。始まった瞬間に1回だけ半額のペイウォールを自動で開き、以後はホームのいちばん上（日付の上）の緑のバナー（`src/components/home/WelcomeOfferBanner.tsx`、閉じるボタンなし・期限内はずっと）で案内。期限内はどの入口から開いたペイウォールも半額の画面（見出しも半額用。年額だけを大きく見せ、月額はリンクから）
  - `@pivot_log_reminder_suggestion` - ホームの「毎晩21時のお知らせ」提案カード（`src/hooks/useReminderSuggestion.ts`）への回答（`accepted`/`declined`/`dismissed`）。記録1日以上・リマインダーオフ・未回答のときだけ出す。端末単位・同期なし
- **Firestore**: クラウド同期（`users/{userId}/settings`, `diaries`, `habits`, `homeDisplay`, `widget`, `subscription`）。公開設定は `appConfig/version`（最新/最低バージョン情報、未認証読み取り可）
- 日記エントリのIDは日付文字列（`YYYY-MM-DD`）。保存時は全エントリを読み込み→更新/追加→ソート→全体書き戻し
- 日記画面の「昨日のあなたの言葉」（前日の `tomorrow`）には「できた」「また明日」だけを置く（「できなかった」「やめる」は置かない。押さない＝手放す）。答えはその日の日記の `previousFocusResult`（`done`/`carried`/`null`）に保存し、本文が空なら日記は作らない。「また明日」は今日の「明日」欄が空のときだけ言葉を入れ、書いてあれば「足す」を出す。「できた」のあとには「明日も続ける」を出し、押すと言葉を今日の「明日」欄に入れる（答えは `done` のまま。`carried` と混ぜない）。取り消し時は手つかずのときだけ外す（`src/utils/previousFocus.ts`、テスト `npm run test:previous-focus`）。答えは `previousFocus` としてAIリフレクションにも渡す（責めない・「また明日」が続くときだけ一歩を小さくする候補）
- 習慣は `users/{userId}/habits/{YYYY-MM-DD}` に1日1ドキュメント（`items` 配列）。読み取りは常にローカルキャッシュ、`syncHabitsFromFirestore()` でキャッシュを最新化。書き込み失敗時は同期キュー（`saveHabits`）で再送
- 習慣の引き継ぎ候補（「最近の項目から」チップ）は**選択日より前・直近14日**の項目をタイトルでまとめ、最後に登場した日が新しい順→登場回数順に並べ、見せる数は**残り枠の数まで**（空なら3件。「すべて追加」で必ず全部入るように）（`collectRecentHabitSuggestions` / `filterHabitSuggestions`、`src/utils/habitListOps.ts`、テスト `npm run test:habit-suggestions`）。1日外しただけの習慣も候補に残す（外す＝やめる、ではない）。数字だけ違うタイトル（「腕立て伏せ11回」と「12回」など、全角も同じ扱い）は同じ習慣とみなし、候補は最新の数だけ・今日に同じ習慣があれば出さない（`habitFamilyKey`）。「前日1日分だけ」に戻さない
- **週間ふりかえり（週次インサイト）はV3が現行**（`generateWeeklyInsightV3`）。良かったこと／変えたいこと／来週、やりとげたいこと の3項目で、入力は日記＋その週の習慣（`habits`）＋週の目標（`weeklyGoals`）。保存は `users/{uid}/weeklyInsights/{weekKey}` に `schemaVersion: 3`（V1/V2の保存分は読み返しのみ。変換は `src/utils/weeklyInsightDocument.ts`）。「来週、やりとげたいこと」の候補の `title` はプロンプトで10〜20字を目安（最長25字）に短くさせ、条件以外の背景・目的は `reason` に寄せる（習慣タブの1行表示・チップで切れないため。サーバーの40字カットは習慣タブの入力上限と同じ安全網）。候補は翌週の `WeeklyGoals` に本人が採用し、追加する／選ばない は `resolutions` に `insight:{weekKey}:{生成日時ms}:{index}` キーで記録する（再生成すると別キーになり選び直せる）（`src/utils/weeklyInsightGoals.ts`、テスト `npm run test:weekly-insight-goals`）。V2のCloud Functionは旧バージョンのアプリ向けに残す。**ふりかえりの対象週は月〜土は先週、日曜は今週も選べる**（`getReviewableWeekKey` / `isWeekReviewable`、テスト `npm run test:week-utils`）。日曜に今日の日記が未記入なら生成画面で「書いてから」を促すだけで、生成は止めない
- **週の起点は月曜で統一**（習慣カレンダー・記録一覧のカレンダー・日付選択モーダル・「今週、やりとげたいこと」・週次インサイトのISO週）。カレンダーの曜日ヘッダーは `WEEKDAY_LABELS_FROM_MONDAY` と `SATURDAY_COLUMN` / `SUNDAY_COLUMN` を使う。週の計算は `src/utils/dateUtils.ts` の `getDaysSinceWeekStart` / `getWeekDateStrings` を使い、`getDay()` を直接使った日曜始まりの計算を書かない。週の目標のキーは月曜の `YYYY-MM-DD`

### ウィジェット通信

- **iOS**: `@bacons/apple-targets`のExtensionStorage → App Group (`group.com.kumasan11251.pivotlog.expowidgets`) → UserDefaults共有
- **Android**: WidgetBridgeModule（Kotlin）によるReact Nativeネイティブブリッジ
- テーマ変更・設定変更時に`src/utils/widgetBridge.ts`経由で自動同期

### サブスクリプション

| 機能 | 無料 | プレミアム |
|------|------|-----------|
| 日記作成 | 無制限 | 無制限 |
| AIリフレクション（初回） | 月3回 | 30回/日 |
| AIリフレクション（再生成） | 不可 | 無制限（日次上限に含む） |
| 週次インサイト | 月1回（再生成不可） | 無制限 |
| 月次インサイト | 利用不可 | 無制限 |

制限定数: `functions/src/index.ts`（サーバー）、`src/types/subscription.ts`（クライアント）
利用状況追跡: `src/services/firebase/aiUsage.ts`

## コーディング規約

### コンポーネント構造

import順序: React → React Native → サードパーティ → ローカルコンポーネント → utils → types → theme

```tsx
import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { HomeScreenNavigationProp } from "../types/navigation";
import { colors, fonts, spacing } from "../theme";
```

型定義 → コンポーネント → StyleSheet → export の順で配置。

### 日付処理

ISO 8601形式（`YYYY-MM-DD`）を使用。タイムゾーン問題を避けるため、`new Date(dateString)`ではなくコンポーネント分解してパースする:

```typescript
const [year, month, day] = settings.birthday.split("-").map(Number);
const birthday = new Date(year, month - 1, day, 0, 0, 0, 0);
```

### テーマ

`src/theme/`から名前付きエクスポートを使用: `import { colors, fonts, spacing } from "../theme"`

ダークモード対応済み。`lightColors`/`darkColors`を定義し、`getColors(isDark)`ヘルパーで切り替え。

新テーマ値は適切なファイルに追加し、`index.ts`経由でエクスポート。

## 注意点

- Expo SDK 54のバージョンピニング（`~`）に従い、個別のアップグレードはしない
- フォント読み込み完了前にテキスト描画しない（`useFonts()`を確認）
- 全画面で`SafeAreaView`を使用
- UIの全テキストは日本語。コメントは日本語・英語混在
- EASビルド: development / preview / production の3チャネル
- Cloud Functions: Node.js 20 / firebase-functions v6
