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
const pw = load('src/utils/paywall.ts');

const intro = (price, periodUnit, periodNumberOfUnits) => ({ price, periodUnit, periodNumberOfUnits });

test('トライアルラベル：単位ごとの日本語化', () => {
  assert.equal(pw.getFreeTrialLabel(intro(0, 'DAY', 7)), '7日間');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'WEEK', 1)), '7日間');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'WEEK', 2)), '14日間');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'MONTH', 1)), '1ヶ月間');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'MONTH', 3)), '3ヶ月間');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'YEAR', 1)), '1年間');
});

test('トライアルラベル：Intro未設定・有料Intro・不明な単位は出さない', () => {
  assert.equal(pw.getFreeTrialLabel(null), null);
  assert.equal(pw.getFreeTrialLabel(undefined), null);
  assert.equal(pw.getFreeTrialLabel(intro(100, 'DAY', 7)), null); // 有料Intro
  assert.equal(pw.getFreeTrialLabel(intro(0, 'FORTNIGHT', 1)), null);
  assert.equal(pw.getFreeTrialLabel(intro(0, 'DAY', 0)), null);
});

test('資格チェック：iOSは eligible のときだけ、迷ったら非表示', () => {
  const trial = intro(0, 'DAY', 7);
  assert.equal(pw.resolveTrialLabel(trial, 'eligible'), '7日間');
  assert.equal(pw.resolveTrialLabel(trial, 'ineligible'), null);
  assert.equal(pw.resolveTrialLabel(trial, 'unknown'), null);
  assert.equal(pw.resolveTrialLabel(trial, 'error'), null);
  assert.equal(pw.resolveTrialLabel(trial, 'no_intro_offer'), null);
});

test('資格チェック：Android（チェックなし=null）は introPrice のまま', () => {
  assert.equal(pw.resolveTrialLabel(intro(0, 'DAY', 7), null), '7日間');
  assert.equal(pw.resolveTrialLabel(null, null), null);
});

test('割引率：年額 vs 月額×12', () => {
  assert.equal(pw.getDiscountPercent(980, 5800), 51); // 1 - 5800/11760 = 0.5068
  assert.equal(pw.getDiscountPercent(1000, 12000), null); // 0% は出さない
  assert.equal(pw.getDiscountPercent(1000, 13000), null); // 割高なら出さない
  assert.equal(pw.getDiscountPercent(0, 5800), null); // 月額0円ガード
  assert.equal(pw.getDiscountPercent(null, 5800), null);
  assert.equal(pw.getDiscountPercent(980, undefined), null);
});

test('1日あたり換算：日本円のみ', () => {
  assert.equal(pw.getAnnualPerDayLabel(5800, 'JPY'), '1日あたり約16円');
  assert.equal(pw.getAnnualPerDayLabel(39.99, 'USD'), null);
  assert.equal(pw.getAnnualPerDayLabel(0, 'JPY'), null);
  assert.equal(pw.getAnnualPerDayLabel(null, 'JPY'), null);
});

test('価格表記とボタン文言', () => {
  assert.equal(pw.formatPlanPrice('¥980', 'monthly'), '¥980/月');
  assert.equal(pw.formatPlanPrice('¥5,800', 'annual'), '¥5,800/年');
  assert.equal(pw.getPurchaseButtonLabel('7日間'), 'まずは7日間無料で試す');
  assert.equal(pw.getPurchaseButtonLabel(null), 'プレミアムを始める');
});

test('ボタン直下の1行：トライアル後の価格と自動更新を明記', () => {
  assert.equal(
    pw.getRenewalNote({ trialLabel: '7日間', priceString: '¥5,800', plan: 'annual' }),
    '7日間無料のあとは¥5,800/年で自動更新。いつでも解約できます',
  );
  assert.equal(
    pw.getRenewalNote({ trialLabel: null, priceString: '¥980', plan: 'monthly' }),
    '¥980/月で自動更新。いつでも解約できます',
  );
  // 価格未取得（読み込み中・エラー）でも解約の一言は出す
  assert.equal(pw.getRenewalNote({ trialLabel: '7日間', priceString: null, plan: 'annual' }), 'いつでも解約できます');
});

test('人生ノートは入口別の見出し・作例を表示し、比較表では各3件と明示する', () => {
  const { getLifeNotePreviewKind, getPaywallHeroCopy, PAYWALL_COMPARISON_ROWS } = load('src/constants/paywall.ts');
  for (const source of ['wish_limit', 'note_cover']) assert.equal(getLifeNotePreviewKind(source), 'wish');
  for (const source of ['notes_limit', 'insight_perspective']) assert.equal(getLifeNotePreviewKind(source), 'insight');
  for (const source of [undefined, 'settings', 'welcome_offer', 'diary_photo']) assert.equal(getLifeNotePreviewKind(source), null);
  assert.match(getPaywallHeroCopy('wish_limit').title, /叶えたいこと/);
  assert.match(getPaywallHeroCopy('notes_limit').title, /気づき/);
  assert.equal(PAYWALL_COMPARISON_ROWS.find(r => r.key === 'notes').free, '各3件');
});

test('写真とAIの各入口は対応する作例と比較項目を使う。割引時も機能の見出しを維持する', () => {
  const { getPaywallFeature, getPaywallHeroCopy, PAYWALL_COMPARISON_ROWS } = load('src/constants/paywall.ts');
  for (const [source, feature] of Object.entries({
    diary_photo: 'photo', limit_reached: 'reflection', regenerate: 'regenerate',
    weekly_insight: 'weekly', weekly_insight_teaser: 'weekly',
    monthly_insight: 'monthly', monthly_insight_teaser: 'monthly',
    note_cover: 'cover', insight_perspective: 'perspective', notes_limit: 'notes', wish_limit: 'notes',
  })) {
    assert.equal(getPaywallFeature(source), feature);
    assert.ok(PAYWALL_COMPARISON_ROWS.some(row => row.key === feature));
    assert.equal(getPaywallHeroCopy(source, true), getPaywallHeroCopy(source));
  }
});

test('通常料金へのフォールバック時には半額を案内しない', () => {
  const { getPaywallHeroCopy } = load('src/constants/paywall.ts');
  for (const source of [undefined, 'welcome_offer', 'settings']) {
    assert.doesNotMatch(getPaywallHeroCopy(source).title, /半額/);
    assert.match(getPaywallHeroCopy(source, true).title, /半額/);
  }
});

test('英語の無料期間は資格不明で表示せず、更新条件はストアの通貨表記を保持する', () => {
  const offer = intro(0, 'WEEK', 1);
  assert.equal(pw.resolveTrialLabel(offer, 'eligible', true), '7 days');
  for (const status of ['ineligible', 'unknown', 'error', 'no_intro_offer']) {
    assert.equal(pw.resolveTrialLabel(offer, status, true), null);
  }
  assert.equal(pw.getFreeTrialLabel(intro(0, 'MONTH', 1), true), '1 month');
  assert.equal(pw.getFreeTrialLabel(intro(0, 'YEAR', 2), true), '2 years');
  assert.equal(pw.getFreeTrialLabel(intro(9, 'DAY', 7), true), null);
  assert.equal(pw.getRenewalNote({ trialLabel: '7 days', priceString: '9,99 €', plan: 'monthly', english: true }),
    'Free for 7 days, then 9,99 €/month. Renews automatically. Cancel anytime.');
  assert.equal(pw.getRenewalNote({ trialLabel: null, priceString: '¥4,800', plan: 'annual', english: true }),
    '¥4,800/year. Renews automatically. Cancel anytime.');
});

test('英語の比較表は日本語と同じ機能を表示し、対象外には割引を案内しない', () => {
  const { EN_COMPARISON_ROWS, PAYWALL_COMPARISON_ROWS, getPaywallHeroCopy } = load('src/constants/paywall.ts');
  assert.deepEqual(EN_COMPARISON_ROWS.map(r => r.key), PAYWALL_COMPARISON_ROWS.map(r => r.key));
  for (const source of [undefined, 'settings', 'welcome_offer']) {
    assert.doesNotMatch(getPaywallHeroCopy(source, false, true).title, /half price/);
    assert.match(getPaywallHeroCopy(source, true, true).title, /half price/);
  }
});
