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

test('上限と写真の追加は記録日数を問わず始める。再生成・設定などは始めない', () => {
  for (const source of ['notes_limit', 'wish_limit', 'diary_photo', 'note_cover', 'limit_reached', 'weekly_insight_teaser']) {
    assert.equal(wo.isWelcomeOfferTrigger(source), true, source);
  }
  for (const source of [undefined, 'settings', 'welcome_offer', 'regenerate', 'monthly_insight_teaser', 'insight_perspective']) {
    assert.equal(wo.isWelcomeOfferTrigger(source), false, String(source));
  }
});

test('半額と案内するのは、初年度一括でおよそ半額のときだけ', () => {
  assert.equal(wo.isHalfPriceYear(yearIntro, 4800), true);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, price: 14.99 }, 29.99), true);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, periodUnit: 'MONTH', periodNumberOfUnits: 12 }, 4800), true);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, price: 3360 }, 4800), false);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, price: 0 }, 4800), false);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, periodUnit: 'MONTH' }, 4800), false);
  assert.equal(wo.isHalfPriceYear({ ...yearIntro, cycles: 2 }, 4800), false);
  assert.equal(wo.isHalfPriceYear(null, 4800), false);
});

// Firestore・ストアを差し替えて、開始処理そのものを動かす
function serviceWorld({ remote = null, price = 2400, offline = false } = {}) {
  const world = { doc: remote, writes: 0, reads: 0, local: new Map(), uid: 'u1', beforeWrite: null };
  const fakes = {
    '@react-native-async-storage/async-storage': { default: {
      getItem: async (k) => world.local.get(k) ?? null, setItem: async (k, v) => void world.local.set(k, v) } },
    '@react-native-firebase/firestore': {
      collection: () => ({}), doc: () => ({}), getFirestore: () => ({}),
      getDocFromServer: async () => { world.reads++; if (offline) throw new Error('offline'); return { data: () => world.doc ?? undefined }; },
      runTransaction: async (_db, fn) => {
        world.beforeWrite?.();
        return fn({ get: async () => ({ data: () => world.doc ?? undefined }), set: (_r, v) => { world.doc = v; world.writes++; } });
      },
    },
    './firebase/config': { COLLECTIONS: {} },
    './firebase/auth': { getCurrentUser: () => (world.uid ? { uid: world.uid } : null) },
    './revenueCat/paywallOffers': { loadPaywallOffers: async () => ({
      annual: { product: { identifier: 'y', price: 4800, introPrice: { ...yearIntro, price } } }, eligibility: { y: 'eligible' } }) },
    '../utils/paywall': pw,
    '../utils/welcomeOffer': wo,
  };
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/services/welcomeOffer.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', '__DEV__', 'console', code)(
    (id) => (id.includes('async-storage') ? { __esModule: true, ...fakes[id] } : fakes[id]), module, module.exports, false, { warn() {} });
  world.resolve = (args = {}) => module.exports.resolveWelcomeOffer({
    mayStart: true, isPremium: false, timeoutMs: 100, isCurrent: () => true, ...args });
  return world;
}

test('開始：一度だけ書き、二度目の入口では期限を延ばさない', async () => {
  const world = serviceWorld();
  const first = await world.resolve();
  const second = await world.resolve();
  assert.equal(first.started, true);
  assert.equal(second.started, false);
  assert.equal(second.state.expiresAt, first.state.expiresAt);
  assert.equal(world.writes, 1);
});

test('開始：別の端末が先に始めていたら、その期限を使う', async () => {
  const world = serviceWorld();
  const other = wo.createWelcomeOfferState(Date.now() - HOUR);
  world.beforeWrite = () => { world.doc = other; };
  const result = await world.resolve();
  assert.equal(result.started, false);
  assert.equal(result.state.expiresAt, other.expiresAt);
  assert.equal(world.writes, 0);
});

test('開始しない：期限切れ・オフライン・半額でない・有料会員・離れた画面・条件外', async () => {
  const cases = [
    [serviceWorld({ remote: wo.createWelcomeOfferState(T0 - 365 * 24 * HOUR) }), {}],
    [serviceWorld({ offline: true }), {}],
    [serviceWorld({ price: 3360 }), {}],
    [serviceWorld(), { isPremium: true }],
    [serviceWorld(), { isCurrent: () => false }],
    [serviceWorld(), { mayStart: false }],
  ];
  for (const [world, args] of cases) {
    assert.equal(await world.resolve(args), null);
    assert.equal(world.writes, 0);
  }
  assert.equal(cases[5][0].reads, 1);
});

test('設定からでも他端末の有効な半額を復元し、未開始なら開始しない', async () => {
  const remote = wo.createWelcomeOfferState(Date.now() - HOUR);
  const world = serviceWorld({ remote });
  const restored = await world.resolve({ mayStart: false });
  assert.deepEqual(restored.state, remote);
  assert.equal(restored.started, false);
  assert.equal(world.writes, 0);
  assert.equal(world.local.size, 1);
  assert.equal(await serviceWorld().resolve({ mayStart: false }), null);
});

test('購入直前の再取得で通常価格・通貨・商品・導入条件の差を見逃さない', () => {
  const product = { identifier: 'y', price: 4800, priceString: '¥4,800', currencyCode: 'JPY', introPrice: yearIntro };
  assert.equal(pw.samePurchaseTerms(product, { ...product }), true);
  for (const change of [{ price: 4900 }, { identifier: 'other' }, { currencyCode: 'USD' },
    { introPrice: null }, { introPrice: { ...yearIntro, price: 2500 } },
    { introPrice: { ...yearIntro, periodUnit: 'MONTH' } }, { introPrice: { ...yearIntro, cycles: 2 } }]) {
    assert.equal(pw.samePurchaseTerms(product, { ...product, ...change }), false);
  }
});

test('英語の初年度価格と更新料金を分け、終了時刻は言語を変えても同じ', () => {
  const state = wo.createWelcomeOfferState(T0);
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0, true), '48 hours');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 47 * HOUR, true), '1 hour');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 48 * HOUR - 1000, true), '1 minute');
  assert.equal(wo.formatWelcomeOfferRemaining(state, T0 + 48 * HOUR, true), null);
  const raw = { priceString: 'CA$14.99', periodLabel: 'はじめの1年', discountLabel: '半額' };
  const paidIntro = pw.welcomeTerms(raw, true);
  assert.equal(pw.welcomeTerms(null, true), null);
  assert.equal(pw.welcomeTerms(raw, false).discountLabel, '半額');
  assert.equal(pw.getRenewalNote({ trialLabel: null, priceString: 'CA$29.99', plan: 'annual', english: true, paidIntro }),
    'CA$14.99 for the first year, then CA$29.99/year. Renews automatically. Cancel anytime.');
});
