const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 本番TSをそのまま読み込む
function loader() {
  const cache = new Map();
  const load = (file) => {
    file = path.resolve(__dirname, '..', file);
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const requireLocal = (id) => {
      if (id.startsWith('.')) return load(path.resolve(path.dirname(file), `${id}.ts`));
      return require(id);
    };
    new Function('require', 'module', 'exports', code)(requireLocal, module, module.exports);
    return module.exports;
  };
  return load;
}
const load = loader();
const wo = load('src/utils/welcomeOffer.ts');
const pw = load('src/utils/paywall.ts');

const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

test('今日より前の記録日数：今日の分は数えない', () => {
  assert.equal(wo.countRecordedDaysBeforeToday(3, true), 2);
  assert.equal(wo.countRecordedDaysBeforeToday(3, false), 3);
  assert.equal(wo.countRecordedDaysBeforeToday(0, true), 0);
});

test('始めてよいか：累計3日・無料・未開始のときだけ', () => {
  assert.equal(wo.canStartWelcomeOffer({ daysBeforeToday: 3, isPremium: false, state: null }), true);
  assert.equal(wo.canStartWelcomeOffer({ daysBeforeToday: 50, isPremium: false, state: null }), true);
  assert.equal(wo.canStartWelcomeOffer({ daysBeforeToday: 2, isPremium: false, state: null }), false);
  assert.equal(wo.canStartWelcomeOffer({ daysBeforeToday: 3, isPremium: true, state: null }), false);
  const started = wo.createWelcomeOfferState(T0);
  assert.equal(wo.canStartWelcomeOffer({ daysBeforeToday: 3, isPremium: false, state: started }), false);
});

test('期限：初めて見たときから48時間', () => {
  const state = wo.createWelcomeOfferState(T0);
  assert.equal(wo.getWelcomeOfferPhase(null, T0), 'not_started');
  assert.equal(wo.getWelcomeOfferPhase(state, T0), 'active');
  assert.equal(wo.getWelcomeOfferPhase(state, T0 + 48 * HOUR - 1), 'active');
  assert.equal(wo.getWelcomeOfferPhase(state, T0 + 48 * HOUR), 'expired');
});

test('カード：閉じたら出さない・有料会員には出さない', () => {
  const state = wo.createWelcomeOfferState(T0);
  assert.equal(wo.shouldShowWelcomeOfferCard(state, false, T0 + HOUR), true);
  assert.equal(wo.shouldShowWelcomeOfferCard(state, true, T0 + HOUR), false);
  assert.equal(wo.shouldShowWelcomeOfferCard({ ...state, dismissedAt: new Date(T0).toISOString() }, false, T0 + HOUR), false);
  assert.equal(wo.shouldShowWelcomeOfferCard(state, false, T0 + 49 * HOUR), false);
});

test('残り時間の表示', () => {
  const state = wo.createWelcomeOfferState(T0);
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0), 'あと48時間');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 1000), 'あと47時間');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 48 * HOUR - 30 * 60 * 1000), 'あと30分');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 48 * HOUR - 1000), 'あと1分');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 48 * HOUR), null);
});

test('保存値の読み取り：壊れた値は invalid（二度出さない側に倒す）', () => {
  const state = wo.createWelcomeOfferState(T0);
  assert.deepEqual(wo.parseWelcomeOfferState(state), state);
  assert.equal(wo.parseWelcomeOfferState(null), null);
  assert.equal(wo.parseWelcomeOfferState('x'), 'invalid');
  assert.equal(wo.parseWelcomeOfferState({ firstShownAt: 'bad', expiresAt: state.expiresAt }), 'invalid');
});

const yearIntro = { price: 2400, priceString: '¥2,400', periodUnit: 'YEAR', periodNumberOfUnits: 1, cycles: 1 };

test('有料の導入オファー：はじめの1年¥2,400は半額', () => {
  assert.deepEqual(pw.getPaidIntroOffer(yearIntro, 4800), {
    priceString: '¥2,400',
    periodLabel: 'はじめの1年',
    discountLabel: '半額',
  });
  assert.equal(pw.getPaidIntroOffer({ ...yearIntro, price: 3360, priceString: '¥3,360' }, 4800).discountLabel, '30%オフ');
  assert.equal(pw.getPaidIntroOffer({ ...yearIntro, price: 0 }, 4800), null);
  assert.equal(pw.getPaidIntroOffer(null, 4800), null);
});

test('有料の導入オファー：更新の一行とボタン', () => {
  const paidIntro = pw.getPaidIntroOffer(yearIntro, 4800);
  assert.equal(
    pw.getRenewalNote({ trialLabel: null, priceString: '¥4,800', plan: 'annual', paidIntro }),
    'はじめの1年は¥2,400、そのあとは¥4,800/年で自動更新。いつでも解約できます',
  );
  assert.equal(pw.getPurchaseButtonLabel(null, paidIntro), 'はじめの1年を¥2,400で始める');
  assert.equal(pw.getPurchaseButtonLabel(null), 'プレミアムを始める');
});
