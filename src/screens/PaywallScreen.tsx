import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  AppState,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { PaywallScreenNavigationProp, RootStackParamList } from '../types/navigation';
import { logAnalyticsEvent } from '../services/firebase';
import { fonts, spacing, textBase, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { getPurchasesErrorReason } from '../services/revenueCat';
import type { PurchasesPackage } from '../services/revenueCat';
import {
  getCachedPaywallOffers,
  loadPaywallOffers,
  PaywallOffersError,
} from '../services/revenueCat/paywallOffers';
import type { PaywallOffers, PaywallOffersFailureReason } from '../services/revenueCat/paywallOffers';
import { loadLocalWelcomeOfferState, resolveWelcomeOffer } from '../services/welcomeOffer';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import { LEGAL_URLS } from '../constants/legal';
import { LifeNotePreview } from '../components/paywall/LifeNotePreview';
import { FeaturePreview } from '../components/paywall/FeaturePreview';
import { getLifeNotePreviewKind, getPaywallFeature, getPaywallHeroCopy } from '../constants/paywall';
import { PremiumComparisonTable } from '../components/paywall/PremiumComparisonTable';
import { PlanCard } from '../components/paywall/PlanCard';
import { WelcomeOfferPlan, WelcomeOfferTimerBand } from '../components/paywall/WelcomeOfferPlan';
import {
  resolveTrialLabel,
  samePurchaseTerms,
  getDiscountPercent,
  getAnnualPerDayLabel,
  formatPlanPrice,
  getPurchaseButtonLabel,
  getRenewalNote,
} from '../utils/paywall';
import type { PaidIntroOffer, PaywallPlan, TrialEligibilityLike } from '../utils/paywall';
import {
  WELCOME_OFFER_OFFERING_ID,
  formatWelcomeOfferRemaining,
  getWelcomeOfferPhase,
  isWelcomeOfferTrigger,
} from '../utils/welcomeOffer';
import type { WelcomeOfferState } from '../utils/welcomeOffer';

/** プラン読み込みの安全策（超過時はエラー表示＋再試行ボタン） */
const OFFERS_TIMEOUT_MS = 15000;
/** 半額をこの画面で始めるときに待つ上限（超えたら始めずに通常のプランを出す） */
const WELCOME_START_TIMEOUT_MS = 6000;
/** ウェルカムオファーの残り時間の表示を更新する間隔 */
const WELCOME_TICK_MS = 60 * 1000;

/** iOSは資格チェック結果（未掲載は unknown）、Androidは null で introPrice ベース判定に委ねる */
const getEligibilityFor = (
  offers: PaywallOffers | null,
  pkg: PurchasesPackage | null,
): TrialEligibilityLike => {
  if (!offers?.eligibility || !pkg) return null;
  return offers.eligibility[pkg.product.identifier] ?? 'unknown';
};

export default function PaywallScreen() {
  const navigation = useNavigation<PaywallScreenNavigationProp>();
  const route = useRoute<RouteProp<RootStackParamList, 'Paywall'>>();
  const { isDark } = useTheme();
  // paywall_plans_shown の elapsed_ms 用（画面を開いた時刻）
  const openedAtRef = useRef(Date.now());

  useEffect(() => {
    logAnalyticsEvent('paywall_viewed', { source: route.params?.source ?? 'unknown' });
    // マウント時に1回だけ記録する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const themeColors = getColors(isDark);
  const {
    isPremium,
    purchasePackage,
    isPurchasing,
    restorePurchases,
    isRestoring,
    isRevenueCatReady,
    isLoading: isSubscriptionLoading,
    retryInitialization,
  } = useSubscription();

  const [offers, setOffers] = useState<PaywallOffers | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<PaywallPlan>('annual');
  const [isLoadingOffers, setIsLoadingOffers] = useState(true);
  const [offersError, setOffersError] = useState<PaywallOffersFailureReason | null>(null);
  // ウェルカムオファー（年額・はじめの1年半額）。期限内の人だけ welcome_half の年額を出す
  const [welcomeState, setWelcomeState] = useState<WelcomeOfferState | null>(null);
  const [welcomeIntro, setWelcomeIntro] = useState<PaidIntroOffer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // 半額案内中は年額だけを見せ、月額はリンクを押したときだけ並べる
  const [showAllPlans, setShowAllPlans] = useState(false);
  // 購入で isPremium が変わってもプランを読み直さないよう、読み込み時点の値だけを見る
  const isPremiumRef = useRef(isPremium || isSubscriptionLoading);
  isPremiumRef.current = isPremium || isSubscriptionLoading;
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const entrySource = route.params?.source;
  const loadId = useRef(0);
  const purchaseLock = useRef(false);
  const [checkingPrice, setCheckingPrice] = useState(false);
  const loadOffers = useCallback(async (force = false) => {
    const id = ++loadId.current;
    const current = () => isMountedRef.current && id === loadId.current;
    setIsLoadingOffers(true);
    setOffers(null);
    setWelcomeState(null);
    setWelcomeIntro(null);
    setOffersError(null);
    try {
      // 期限内のウェルカムオファーがあれば、キャンペーン用の Offering を先に試す（取れなければ通常のプラン）
      // 無料枠の上限・写真の追加から来た人には、未開始ならここで始める
      const welcomePhase = getWelcomeOfferPhase(await loadLocalWelcomeOfferState(), Date.now());
      const welcomeActive = welcomePhase === 'active';
      const checkWelcome = welcomePhase !== 'expired' && !isPremiumRef.current;
      const mayStart = welcomePhase === 'not_started' && isWelcomeOfferTrigger(entrySource);
      // 先読みキャッシュがあれば即表示になる（from_cache=1）
      let fromCache = !force && getCachedPaywallOffers(checkWelcome ? WELCOME_OFFER_OFFERING_ID : null) !== null;
      let availability: Awaited<ReturnType<typeof resolveWelcomeOffer>> = null;
      if (checkWelcome) {
        const timeoutMs = welcomeActive ? OFFERS_TIMEOUT_MS : WELCOME_START_TIMEOUT_MS;
        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        availability = await Promise.race([
          resolveWelcomeOffer({
            mayStart,
            isPremium: isPremiumRef.current,
            timeoutMs,
            isCurrent: () => current() && !timedOut,
          }),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => {
              timedOut = true;
              resolve(null);
            }, timeoutMs);
          }),
        ]).finally(() => clearTimeout(timer));
      }
      if (!current()) return;
      if (availability?.started) {
        logAnalyticsEvent('welcome_offer_started', { source: entrySource ?? 'unknown' });
      }
      if (checkWelcome && !availability) {
        fromCache = !force && getCachedPaywallOffers() !== null;
      }
      const result = availability?.offers ?? (await loadPaywallOffers({ force, timeoutMs: OFFERS_TIMEOUT_MS }));
      if (!current()) return;
      setWelcomeState(availability?.state ?? null);
      setWelcomeIntro(availability?.paidIntro ?? null);
      setNow(Date.now());
      setOffers(result);
      // 再取得で選択中のプランがなくなった場合も、購入可能なプランを表示する。
      if (!result.annual && result.monthly) {
        setSelectedPlan('monthly');
      } else if (result.annual && !result.monthly) {
        setSelectedPlan('annual');
      }

      const initialPackage = result.annual ?? result.monthly;
      const initialTrialLabel = initialPackage
        ? resolveTrialLabel(initialPackage.product.introPrice, getEligibilityFor(result, initialPackage))
        : null;
      logAnalyticsEvent('paywall_plans_shown', {
        elapsed_ms: Date.now() - openedAtRef.current,
        from_cache: fromCache ? 1 : 0,
        trial_shown: initialTrialLabel ? 1 : 0,
        welcome_offer: availability ? 1 : 0,
      });

      // iOSで資格チェックを通った場合のみ記録（planごとに1イベント）
      if (result.eligibility) {
        for (const [plan, pkg] of [
          ['monthly', result.monthly],
          ['annual', result.annual],
        ] as const) {
          if (!pkg) continue;
          const status = result.eligibility[pkg.product.identifier] ?? 'unknown';
          logAnalyticsEvent('trial_eligibility_checked', {
            plan,
            status,
            trial_shown: resolveTrialLabel(pkg.product.introPrice, status) !== null ? 1 : 0,
          });
        }
      }
    } catch (error) {
      if (!current()) return;
      const reason: PaywallOffersFailureReason =
        error instanceof PaywallOffersError ? error.reason : 'error';
      setOffersError(reason);
      logAnalyticsEvent('paywall_offerings_failed', { reason });
    } finally {
      if (current()) setIsLoadingOffers(false);
    }
  }, [entrySource]);

  useEffect(() => {
    if (isSubscriptionLoading) return;
    if (isRevenueCatReady) {
      loadOffers();
    } else if (!isSubscriptionLoading) {
      // Context初期化は完了したがSDK準備不可 → エラー表示
      setIsLoadingOffers(false);
      setOffersError('sdk_not_ready');
      logAnalyticsEvent('paywall_offerings_failed', { reason: 'sdk_not_ready' });
    }
  }, [isRevenueCatReady, isSubscriptionLoading, loadOffers]);

  const refreshPrices = useCallback((expired: boolean) => {
    void loadOffers(true);
    Alert.alert(expired ? '初年度半額の期間が終了しました' : 'プランを再確認してください',
      '購入は行われていません。最新の料金をご確認のうえ、もう一度お選びください。');
  }, [loadOffers]);

  // 期限ちょうど・バックグラウンド復帰時の両方で再判定する。
  useEffect(() => {
    if (!welcomeState || isPurchasing || checkingPrice || isRestoring) return;
    let refreshed = false;
    const check = () => {
      const time = Date.now();
      setNow(time);
      if (!refreshed && !purchaseLock.current && getWelcomeOfferPhase(welcomeState, time) !== 'active') {
        refreshed = true;
        refreshPrices(true);
      }
    };
    const tick = setInterval(check, WELCOME_TICK_MS);
    const deadline = setTimeout(check, Math.max(0, Date.parse(welcomeState.expiresAt) - Date.now()));
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { clearTimeout(deadline); clearInterval(tick); sub.remove(); };
  }, [welcomeState, isPurchasing, checkingPrice, isRestoring, refreshPrices]);

  const monthlyPackage = offers?.monthly ?? null;
  const annualPackage = offers?.annual ?? null;
  const welcomeRemainingLabel = welcomeIntro ? formatWelcomeOfferRemaining(welcomeState, now) : null;

  // 無料トライアル表示（ストア側でIntro Offerを設定すると自動で反映される）
  // iOSではユーザー単位の資格が 'eligible' の場合のみ表示する
  // （トライアル利用済みユーザーへの「7日間無料」誤表示を防ぐ。迷ったら非表示）
  const monthlyTrialLabel = monthlyPackage
    ? resolveTrialLabel(monthlyPackage.product.introPrice, getEligibilityFor(offers, monthlyPackage))
    : null;
  const annualTrialLabel = annualPackage
    ? resolveTrialLabel(annualPackage.product.introPrice, getEligibilityFor(offers, annualPackage))
    : null;
  const discountPercent = getDiscountPercent(monthlyPackage?.product.price, annualPackage?.product.price);
  const annualPerDayLabel = getAnnualPerDayLabel(
    welcomeIntro ? annualPackage?.product.introPrice?.price : annualPackage?.product.price,
    annualPackage?.product.currencyCode,
  );

  const selectedPackage = selectedPlan === 'annual' ? annualPackage : monthlyPackage;
  const selectedTrialLabel = selectedPlan === 'annual' ? annualTrialLabel : monthlyTrialLabel;
  const selectedPaidIntro = selectedPlan === 'annual' ? welcomeIntro : null;
  // 購入ボタン直下の1行：トライアル・初年度割引のあとの価格・自動更新・いつでも解約
  const renewalNote = getRenewalNote({
    trialLabel: selectedTrialLabel,
    priceString: selectedPackage?.product.priceString ?? null,
    plan: selectedPlan,
    paidIntro: selectedPaidIntro,
  });

  const monthlyNotes = monthlyTrialLabel ? [`${monthlyTrialLabel}無料トライアル付き`] : [];
  const annualNotes = welcomeIntro
    ? [
        [welcomeIntro.discountLabel, welcomeRemainingLabel ? `この案内は${welcomeRemainingLabel}` : null]
          .filter(Boolean)
          .join('・'),
        ...(annualPerDayLabel ? [`${welcomeIntro.periodLabel}は${annualPerDayLabel}`] : []),
      ].filter((note) => note.length > 0)
    : [
        ...(annualTrialLabel ? [`${annualTrialLabel}無料トライアル付き`] : []),
        ...(discountPercent !== null
          ? [`${discountPercent}%お得${annualPerDayLabel ? `・${annualPerDayLabel}` : ''}`]
          : []),
      ];
  // 半額案内中は年額に絞った見せ方にする（月額を選びたい人はリンクから全プランへ）
  const isWelcomeLayout = welcomeIntro !== null && annualPackage !== null && !showAllPlans;
  const source = route.params?.source;
  const previewKind = getLifeNotePreviewKind(source);
  const feature = getPaywallFeature(source);
  const hero = getPaywallHeroCopy(source, !!welcomeIntro && !!annualPackage);
  const purchaseColor = isDark ? themeColors.primary : '#47654F';
  const footerNote =
    selectedPaidIntro && welcomeRemainingLabel ? `半額は${welcomeRemainingLabel}。${renewalNote}` : renewalNote;

  // 計測用：ウェルカムオファーの価格で買おうとしているか
  const offerParam = selectedPaidIntro ? ({ offer: 'welcome_half' } as const) : {};

  const handlePurchase = async () => {
    if (!selectedPackage || purchaseLock.current || isLoadingOffers || isRestoring) return;
    purchaseLock.current = true;
    setCheckingPrice(true);
    const id = loadId.current;
    try {
      if (welcomeState && getWelcomeOfferPhase(welcomeState, Date.now()) !== 'active') {
        refreshPrices(true);
        return;
      }
      // 購入前にストアのプラン・資格を再取得。表示した条件と異なる場合は購入を進めない。
      const fresh = await loadPaywallOffers({
        force: true, offeringId: welcomeState ? WELCOME_OFFER_OFFERING_ID : null, timeoutMs: OFFERS_TIMEOUT_MS,
      });
      if (!isMountedRef.current || id !== loadId.current || !navigation.isFocused()) return;
      const pkg = fresh[selectedPlan];
      const expired = !!welcomeState && getWelcomeOfferPhase(welcomeState, Date.now()) !== 'active';
      if (expired || !pkg || !samePurchaseTerms(selectedPackage.product, pkg.product) ||
          getEligibilityFor(offers, selectedPackage) !== getEligibilityFor(fresh, pkg)) {
        refreshPrices(expired);
        return;
      }
      setCheckingPrice(false);
      logAnalyticsEvent('purchase_started', { source: source ?? 'unknown', plan: selectedPlan, ...offerParam });
      const result = await purchasePackage(pkg);
      switch (result) {
        case 'purchased':
          logAnalyticsEvent('purchase_completed', { source: source ?? 'unknown', plan: selectedPlan, ...offerParam });
          navigation.goBack();
          break;
        case 'pending':
          logAnalyticsEvent('purchase_pending', { plan: selectedPlan, ...offerParam });
          Alert.alert(
            '処理中',
            '購入は完了しましたが、プレミアム機能の反映に時間がかかっています。「購入を復元」ボタンをお試しください。',
            [
              { text: '購入を復元', onPress: handleRestore },
              { text: 'OK', onPress: () => navigation.goBack() },
            ],
          );
          break;
        case 'restored':
          Alert.alert(
            '復元完了',
            '以前のサブスクリプションが復元されました。',
            [{ text: 'OK', onPress: () => navigation.goBack() }],
          );
          break;
        case 'cancelled':
          logAnalyticsEvent('purchase_cancelled', { plan: selectedPlan, ...offerParam });
          break;
      }
    } catch (error) {
      if (error instanceof PaywallOffersError) {
        if (isMountedRef.current) Alert.alert('料金を確認できませんでした', '購入は行われていません。通信環境を確認して、もう一度お試しください。');
        return;
      }
      logAnalyticsEvent('purchase_failed', {
        plan: selectedPlan,
        reason: getPurchasesErrorReason(error),
        ...offerParam,
      });
      Alert.alert(
        '購入エラー',
        '購入処理中にエラーが発生しました。しばらくしてから再度お試しください。',
      );
    } finally {
      purchaseLock.current = false;
      setCheckingPrice(false);
    }
  };

  const handleRestore = async () => {
    const result = await restorePurchases();
    switch (result) {
      case 'restored':
        navigation.goBack();
        break;
      case 'not_found':
        Alert.alert(
          '復元結果',
          '復元できるサブスクリプションが見つかりませんでした。',
        );
        break;
      case 'transfer_blocked':
        Alert.alert(
          '別のアカウントに紐付いています',
          'このサブスクリプションは別のアカウントで購入されています。購入時に使用したアカウントでログインし直してください。',
        );
        break;
      case 'unavailable':
        Alert.alert(
          '復元エラー',
          '現在サブスクリプションの確認ができません。しばらくしてから再度お試しください。',
        );
        break;
    }
  };

  // 再試行ボタン: SDK未初期化ならretryInitialization、初期化済みならキャッシュを使わず再取得
  const handleRetry = useCallback(async () => {
    if (!isRevenueCatReady) {
      setIsLoadingOffers(true);
      setOffersError(null);
      await retryInitialization();
      // 成功すれば isRevenueCatReady=true → useEffectが loadOffers() を自動発火
    } else {
      loadOffers(true);
    }
  }, [isRevenueCatReady, retryInitialization, loadOffers]);

  const isProcessing = checkingPrice || isPurchasing || isRestoring;
  const canPurchase = !isProcessing && !isLoadingOffers && selectedPackage !== null;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]}>
      {/* ヘッダー */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.closeButton}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel="閉じる"
        >
          <Ionicons name="close" size={28} color={themeColors.text.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* 半額の残り時間（案内中だけ） */}
        {welcomeIntro && welcomeRemainingLabel && <WelcomeOfferTimerBand remainingLabel={welcomeRemainingLabel} />}

        {/* 見出し（入口ごとに変える） */}
        <Text style={[styles.eyebrow, { color: purchaseColor }, textBase]}>
          PivotLog Premium
        </Text>
        <Text
          style={[styles.title, { color: themeColors.text.primary }, textBase]}
          accessibilityRole="header"
        >
          {hero.title}
        </Text>
        {hero.subtitle.length > 0 ? (
          <Text style={[styles.subtitle, { color: themeColors.text.secondary }, textBase]}>
            {hero.subtitle}
          </Text>
        ) : (
          <View style={styles.subtitleSpacer} />
        )}

        {previewKind ? <LifeNotePreview kind={previewKind} /> : <FeaturePreview feature={feature} />}

        {/* プラン選択 */}
        {isLoadingOffers ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={themeColors.primary} />
            <Text style={[styles.loadingText, { color: themeColors.text.secondary }, textBase]}>
              プランを読み込み中...
            </Text>
          </View>
        ) : offersError ? (
          <View style={styles.errorContainer}>
            <Text style={[styles.errorText, { color: themeColors.text.secondary }, textBase]}>
              {offersError === 'billing_unavailable'
                ? 'この端末ではストアの課金が利用できないため、プランを表示できません。'
                : offersError === 'sdk_not_ready'
                  ? 'ストアとの接続に失敗しました。'
                  : 'プランの読み込みに失敗しました。'}
              {'\n'}再度お試しください。
            </Text>
            {__DEV__ && (
              <Text style={[styles.errorText, { color: themeColors.text.placeholder, fontSize: 11 }, textBase]}>
                SDK初期化: {isRevenueCatReady ? 'OK' : 'NG'}
              </Text>
            )}
            <TouchableOpacity
              style={[styles.retryButton, { borderColor: themeColors.primary }]}
              onPress={handleRetry}
              accessibilityRole="button"
            >
              <Text style={[styles.retryButtonText, { color: themeColors.primary }, textBase]}>
                再試行
              </Text>
            </TouchableOpacity>
          </View>
        ) : isWelcomeLayout && welcomeIntro && annualPackage ? (
          <WelcomeOfferPlan
            discountLabel={welcomeIntro.discountLabel}
            introPriceString={welcomeIntro.priceString}
            regularPriceLabel={formatPlanPrice(annualPackage.product.priceString, 'annual')}
            perDayLabel={annualPerDayLabel}
            monthlyPriceLabel={monthlyPackage ? formatPlanPrice(monthlyPackage.product.priceString, 'monthly') : null}
            onShowMonthly={() => {
              logAnalyticsEvent('welcome_offer_monthly_link_tapped');
              setShowAllPlans(true);
            }}
            disabled={isProcessing}
          />
        ) : (
          <View style={styles.planContainer} accessibilityRole="radiogroup">
            {monthlyPackage && (
              <PlanCard
                name="月額プラン"
                priceLabel={formatPlanPrice(monthlyPackage.product.priceString, 'monthly')}
                notes={monthlyNotes}
                selected={selectedPlan === 'monthly'}
                disabled={isProcessing}
                onPress={() => setSelectedPlan('monthly')}
              />
            )}
            {annualPackage && (
              <PlanCard
                name="年額プラン"
                priceLabel={
                  welcomeIntro
                    ? `${welcomeIntro.periodLabel} ${welcomeIntro.priceString}`
                    : formatPlanPrice(annualPackage.product.priceString, 'annual')
                }
                originalPriceLabel={
                  welcomeIntro ? formatPlanPrice(annualPackage.product.priceString, 'annual') : null
                }
                notes={annualNotes}
                selected={selectedPlan === 'annual'}
                disabled={isProcessing}
                onPress={() => setSelectedPlan('annual')}
              />
            )}
          </View>
        )}

        <View style={styles.details}>
          {previewKind && (
            <Text style={[styles.notesReassurance, textBase, { color: themeColors.text.secondary }]}>
              無料プランに戻っても、書いたノートは読み返したり、編集したりできます。
            </Text>
          )}
          <Text accessibilityRole="header" style={[styles.detailTitle, textBase, { color: themeColors.text.primary }]}>
            無料とプレミアムの違い
          </Text>
          <PremiumComparisonTable feature={feature} />
          <Text style={[styles.notesReassurance, textBase, { color: themeColors.text.secondary }]}>
            「今日の気づき」は再生成を含めて1日{DEFAULT_AI_USAGE_LIMITS.premiumDailyLimit}回まで利用できます。
          </Text>
        </View>

        {/* 復元・利用規約 */}
        <TouchableOpacity
          style={styles.restoreButton}
          onPress={handleRestore}
          disabled={isProcessing}
          accessibilityRole="button"
          accessibilityState={{ disabled: isProcessing }}
        >
          {isRestoring ? (
            <ActivityIndicator size="small" color={themeColors.text.secondary} />
          ) : (
            <Text style={[styles.restoreText, { color: themeColors.text.secondary }, textBase]}>
              購入を復元する
            </Text>
          )}
        </TouchableOpacity>

        <View style={styles.legalContainer}>
          <TouchableOpacity onPress={() => Linking.openURL(LEGAL_URLS.TERMS)} accessibilityRole="link">
            <Text style={[styles.legalText, { color: themeColors.text.placeholder }, textBase]}>
              利用規約
            </Text>
          </TouchableOpacity>
          <Text style={[styles.legalSeparator, { color: themeColors.text.placeholder }]}>・</Text>
          <TouchableOpacity onPress={() => Linking.openURL(LEGAL_URLS.PRIVACY)} accessibilityRole="link">
            <Text style={[styles.legalText, { color: themeColors.text.placeholder }, textBase]}>
              プライバシーポリシー
            </Text>
          </TouchableOpacity>
          <Text style={[styles.legalSeparator, { color: themeColors.text.placeholder }]}>・</Text>
          <TouchableOpacity onPress={() => Linking.openURL(LEGAL_URLS.TOKUSHOHO)} accessibilityRole="link">
            <Text style={[styles.legalText, { color: themeColors.text.placeholder }, textBase]}>
              特定商取引法に基づく表記
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* 購入ボタン（画面下に固定。スクロールしなくても価格と押す場所が見える） */}
      <View
        style={[
          styles.footer,
          { borderTopColor: themeColors.border, backgroundColor: themeColors.background },
        ]}
      >
        <TouchableOpacity
          style={[
            styles.purchaseButton,
            { backgroundColor: purchaseColor },
            !canPurchase && styles.purchaseButtonDisabled,
          ]}
          onPress={handlePurchase}
          disabled={!canPurchase}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canPurchase, busy: isPurchasing || checkingPrice }}
        >
          {isPurchasing || checkingPrice ? (
            <ActivityIndicator size="small" color={themeColors.text.inverse} />
          ) : (
            <Text style={[styles.purchaseButtonText, { color: themeColors.text.inverse }, textBase]}>
              {getPurchaseButtonLabel(selectedTrialLabel, selectedPaidIntro)}
            </Text>
          )}
        </TouchableOpacity>
        <Text style={[styles.renewalNote, { color: themeColors.text.secondary }, textBase]}>
          {footerNote}
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.padding.screen,
    paddingTop: spacing.sm,
  },
  closeButton: {
    padding: spacing.xs,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.padding.screen,
    paddingBottom: spacing.lg,
  },
  eyebrow: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
    letterSpacing: 1,
    marginTop: spacing.lg,
  },
  title: {
    fontSize: fonts.size.title,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
    lineHeight: 34,
    marginTop: spacing.sm,
  },
  subtitle: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    lineHeight: fonts.lineHeight.insightSub + 2,
    marginTop: spacing.md,
    marginBottom: spacing.xl,
  },
  subtitleSpacer: {
    height: spacing.xl,
  },
  details: { marginTop: spacing.lg, gap: spacing.md },
  detailTitle: { fontFamily: fonts.family.bold, fontSize: fonts.size.body, marginTop: spacing.sm },
  notesReassurance: { fontFamily: fonts.family.regular, fontSize: fonts.size.labelSmall, lineHeight: 19, textAlign: 'center' },
  loadingContainer: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
  },
  loadingText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    marginTop: spacing.md,
  },
  errorContainer: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
  },
  errorText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    marginBottom: spacing.lg,
  },
  retryButton: {
    borderWidth: 1,
    borderRadius: spacing.borderRadius.medium,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xl,
  },
  retryButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
  },
  planContainer: {
    gap: spacing.md,
    marginBottom: spacing.sm,
  },
  restoreButton: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    minHeight: 48,
    justifyContent: 'center',
  },
  restoreText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  legalContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
  },
  legalText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
  },
  legalSeparator: {
    fontSize: fonts.size.labelSmall,
    marginHorizontal: spacing.xs,
  },
  footer: {
    paddingHorizontal: spacing.padding.screen,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  purchaseButton: {
    borderRadius: spacing.borderRadius.large,
    paddingVertical: spacing.padding.button,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
  },
  purchaseButtonDisabled: {
    opacity: 0.5,
  },
  purchaseButtonText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
  },
  renewalNote: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: spacing.sm,
  },
});
