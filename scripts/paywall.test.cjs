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
