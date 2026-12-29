# PivotLog 英語（en-US）ストア掲載文案

App Store 1.2.2 の en-US に登録済み。Google Play は保存時に自動審査となるため未確定。英語表示を有効にした版と同時に出す（英語掲載だけを先に公開しない）。
文字数の上限は `node --test scripts/store-listing-en.test.cjs` で確認する。

## App Store

**App name**
PivotLog: Life Clock & Journal

**Subtitle**
Countdown, diary & bucket list

**Keywords**
memento mori,timer,left,days,weeks,age,calendar,progress,reflection,habit,tracker,ai,goals,widget

**Promotional text**
How many weekends are left until the age you choose? See the time, write a few words about today, and keep the things you want to do in one place.

## Google Play

**App name**
PivotLog: Life Clock & Journal

**Short description**
See the time to your target age. Answer three questions about today.

## Description

If you could see how much time you have, what would you do with tomorrow?

PivotLog is a journal that keeps time in view. Choose a target age, see the years and days until then, and take a minute each evening to look back on your day.

YOUR LIFE CLOCK

Enter your birthday and the age you want to aim for. PivotLog shows the time between now and then in years, weeks or days, with a progress view and Home Screen widgets. The first time you open the app each day, the numbers stay blurred until you tap.

THREE QUESTIONS A DAY

What went well today?
What would you do differently?
What matters tomorrow?

One line each is enough.

REFLECT WITH AI

With your permission, AI reads your entry and replies with an observation and a question for tomorrow. Weekly reflections look back over several days and suggest small goals for the week ahead.

LIFE NOTES

Write down the things you want to do, the age you want to do them by and one next step. Keep the lessons you don't want to forget as insights.

HABITS AND WEEKLY GOALS

Check off small daily habits and choose what you want to get done this week.

FREE AND PREMIUM

Journaling is free, with no limit on entries. The free plan includes up to three wishes and three insights in Life Notes, and a limited number of AI reflections.

Premium adds monthly reflections, unlimited Life Notes, more AI reflections, a photo for each journal day and cover photos for your wishes. Subscriptions renew automatically unless canceled at least 24 hours before the current period ends.

PivotLog counts down to an age you choose. It does not predict your lifespan.

Terms of Use: https://pivotlog.app/en/terms
Privacy Policy: https://pivotlog.app/en/privacy

## What's new

PivotLog now speaks English. You can switch between English and Japanese in Settings. Your existing entries stay exactly as you wrote them.

## Screenshots

`app-store/`（1320×2868）と `google-play/`（1080×1920）。Google Play の横長画像は `featureGraphic.png`（1024×500）。`source/` のアプリ画面から `node scripts/store-screenshots-en.cjs` で合成する。
日記は架空の内容、AIの文章は本番のAIが実際に返したもの。

1. 2,245 weeks left. What matters most?（ホームの人生時計・週表示）
2. Look back on today, one line at a time.（日記入力）
3. Write a few words. Get one good question.（AIの気づき）
4. Turn “someday” into a next step.（人生ノート）
5. See what made your week good.（週間ふりかえり）
