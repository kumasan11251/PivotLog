import { LanguagePicker, useCopy } from '../i18n';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Alert,
  Modal,
  FlatList,
  Animated,
  Linking,
  Platform,
  Switch,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { SettingsScreenNavigationProp } from '../types/navigation';
import { colors, fonts, spacing, textBase, getColors, Colors } from '../theme';
import { loadUserSettings, saveUserSettings, resetOnboarding } from '../utils/storage';
import { getCurrentUser, signOut } from '../services/firebase';
import { deleteMyAccountViaCloudFunctions } from '../services/firebase/functions';
import { cancelAllScheduledNotifications } from '../services/notification/notificationService';
import { clearAllLocalUserData, loadAIConsent, saveAIConsent } from '../utils/storage';
import { CURRENT_CONSENT_VERSION } from '../types/aiConsent';
import AIConsentModal from '../components/common/AIConsentModal';
import { clearWidgetData } from '../utils/widgetStorage';
import { useAuth } from '../contexts/AuthContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { useTheme, ThemeMode } from '../contexts/ThemeContext';
import { useDisplaySettings } from '../hooks/useDisplaySettings';
import { getBackdropMonth, MONTH_BACKDROPS } from '../components/home/SeasonalBackdrop';
import { getEffectiveToday } from '../utils/dateUtils';
import ScreenHeader from '../components/common/ScreenHeader';
import DevDebugPanel from '../components/common/DevDebugPanel';
import { getLegalUrls } from '../constants/legal';
import { openStoreReviewPage } from '../utils/storeReview';
import { logAnalyticsEvent } from '../services/firebase/analytics';

// 1日の開始時刻の選択肢（0時〜12時）
const DAY_START_HOUR_OPTIONS = Array.from({ length: 13 }, (_, i) => i);

// テーマの選択肢
const THEME_OPTIONS: { value: ThemeMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'light', label: 'ライト', icon: 'sunny-outline' },
  { value: 'dark', label: 'ダーク', icon: 'moon-outline' },
  { value: 'system', label: 'システム設定に従う', icon: 'phone-portrait-outline' },
];

interface SettingItemProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value?: string;
  onPress?: () => void;
  isLoading?: boolean;
  isLast?: boolean;
  themeColors?: Colors;
}

const SettingItem: React.FC<SettingItemProps> = ({
  icon,
  label,
  value,
  onPress,
  isLoading = false,
  isLast = false,
  themeColors: tc = colors,
}) => (
  <TouchableOpacity
    style={[styles.settingItem, { borderBottomColor: tc.border }, isLast && styles.settingItemLast]}
    onPress={onPress ? () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onPress();
    } : undefined}
    activeOpacity={onPress ? 0.6 : 1}
    disabled={!onPress}
  >
    <View style={[styles.settingIconContainer, { backgroundColor: `${tc.primary}15` }]}>
      <Ionicons name={icon} size={20} color={tc.primary} />
    </View>
    <View style={styles.settingContent}>
      <Text style={[styles.settingLabel, { color: tc.text.primary }]}>{label}</Text>
      {(value || isLoading) && (
        <View style={styles.settingValueContainer}>
          {isLoading ? (
            <View style={[styles.loadingPlaceholder, { backgroundColor: tc.border }]} />
          ) : (
            <Text style={[styles.settingValue, { color: tc.text.secondary }]}>{value}</Text>
          )}
        </View>
      )}
    </View>
    <Ionicons name="chevron-forward" size={18} color={tc.text.secondary} />
  </TouchableOpacity>
);

const SettingsScreen: React.FC = () => {
  const navigation = useNavigation<SettingsScreenNavigationProp>();
  const [birthday, setBirthday] = useState<string>('');
  const [targetLifespan, setTargetLifespan] = useState<number>(0);
  const [dayStartHour, setDayStartHour] = useState<number>(0);
  const [showDayStartPicker, setShowDayStartPicker] = useState(false);
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [showSeasonalPicker, setShowSeasonalPicker] = useState(false);
  const [showPremiumInfoModal, setShowPremiumInfoModal] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showDebugSection, setShowDebugSection] = useState(false);
  const [showDevDebugPanel, setShowDevDebugPanel] = useState(false);
  const user = getCurrentUser();
  const { isPremium, status } = useSubscription();
  const { t, english, locale } = useCopy();
  const { themeMode, setThemeMode, isDark } = useTheme();
  const themeColors = getColors(isDark);
  const {
    seasonalBackdropEnabled,
    setSeasonalBackdropEnabled,
    isLoading: isDisplaySettingsLoading,
  } = useDisplaySettings();

  // デバッグセクションのアニメーション
  const debugHeightAnim = useRef(new Animated.Value(0)).current;

  const loadSettings = useCallback(async () => {
    setIsLoading(true);
    try {
      const settings = await loadUserSettings();
      if (settings) {
        setBirthday(settings.birthday);
        setTargetLifespan(settings.targetLifespan);
        setDayStartHour(settings.dayStartHour ?? 0);
      }
    } catch (error) {
      console.error('設定の読み込みに失敗しました:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const [consentVisible, setConsentVisible] = useState(false);
  const [consentStatus, setConsentStatus] = useState<'on' | 'off' | 'unknown'>('unknown');
  const [savingConsent, setSavingConsent] = useState(false);
  const consentUid = user?.uid;
  useFocusEffect(useCallback(() => {
    let active = true;
    setConsentStatus('unknown');
    void loadAIConsent().then(value => {
      if (active) setConsentStatus(value?.hasConsented && value.version >= CURRENT_CONSENT_VERSION ? 'on' : 'off');
    }).catch(() => {});
    return () => { active = false; };
  }, [consentUid]));

  const changeConsent = async (enabled: boolean) => {
    if (savingConsent || !consentUid || getCurrentUser()?.uid !== consentUid) return;
    setConsentVisible(false);
    setSavingConsent(true);
    try {
      await saveAIConsent({
        hasConsented: enabled,
        version: CURRENT_CONSENT_VERSION,
        ...(enabled ? { consentedAt: new Date().toISOString() } : {}),
      });
      if (getCurrentUser()?.uid === consentUid) setConsentStatus(enabled ? 'on' : 'off');
    } catch {
      Alert.alert(t('saveConsentFailed'), t('tryNetwork'));
    } finally {
      setSavingConsent(false);
    }
  };

  const manageConsent = async () => {
    // 通信できず分からないまま「取り消しますか」と聞かないよう、もう一度確かめる
    if (consentStatus === 'unknown') {
      try {
        const value = await loadAIConsent();
        setConsentStatus(value?.hasConsented && value.version >= CURRENT_CONSENT_VERSION ? 'on' : 'off');
      } catch {
        Alert.alert(t('consentUnknown'), t('tryNetwork'));
      }
      return;
    }
    if (consentStatus === 'off') {
      setConsentVisible(true);
      return;
    }
    Alert.alert(t('revokeTitle'),
      t('revokeBody'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('revoke'), style: 'destructive', onPress: () => void changeConsent(false) },
      ]);
  };

  // 画面がフォーカスされるたびに設定を再読み込み
  useFocusEffect(
    useCallback(() => {
      loadSettings();
    }, [loadSettings])
  );

  // デバッグセクションのトグルアニメーション
  useEffect(() => {
    Animated.timing(debugHeightAnim, {
      toValue: showDebugSection ? 1 : 0,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [showDebugSection, debugHeightAnim]);

  const toggleDebugSection = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setShowDebugSection(!showDebugSection);
  };

  const { logout } = useAuth();

  const handleSignOut = () => {
    Alert.alert(
      t('logout'),
      t('confirmLogout'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('logout'),
          style: 'destructive',
          onPress: async () => {
            try {
              await logout();
              // AuthProviderが自動的に状態を更新し、ログイン画面に遷移
            } catch {
              Alert.alert(t('genericError'), t('logoutFailed'));
            }
          },
        },
      ]
    );
  };

  const handleDeleteAccount = () => {
    const subscriptionNote = isPremium
      ? '\n\n' + t('cancelWarning')
      : '';
    Alert.alert(
      t('deleteAccountTitle'),
      t('deleteWarning', { subscriptionNote }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('deleteContinue'),
          style: 'destructive',
          onPress: () => {
            // 二重確認
            Alert.alert(
              t('finalConfirmation'),
              t('finalWarning'),
              [
                { text: t('cancel'), style: 'cancel' },
                {
                  text: t('permanentDelete'),
                  style: 'destructive',
                  onPress: async () => {
                    const uid = getCurrentUser()?.uid;
                    if (!uid || uid !== user?.uid) {
                      Alert.alert(t('genericError'), t('accountChanged'));
                      return;
                    }
                    try {
                      // クラウドのデータとアカウントはサーバーで消す（再ログイン不要。失敗したら端末側は何も消さない）
                      await deleteMyAccountViaCloudFunctions();
                    } catch (error) {
                      console.error('アカウント削除エラー:', error);
                      Alert.alert(
                        t('genericError'),
                        t('accountDeleteFailed')
                      );
                      return;
                    }
                    // 端末の後始末。ここで失敗しても、アカウントはもう消えているので先へ進む
                    await cancelAllScheduledNotifications().catch((e) => console.error('通知の取り消しに失敗:', e));
                    await clearWidgetData();
                    await clearAllLocalUserData(uid).catch((e) => console.error('端末データの削除に失敗:', e));
                    // サーバーで消したユーザーが端末に残っているので、ログアウトして認証画面へ
                    await signOut().catch((e) => console.error('ログアウトに失敗:', e));
                  },
                },
              ]
            );
          },
        },
      ]
    );
  };

  const handleDayStartHourChange = async (hour: number) => {
    setShowDayStartPicker(false);
    try {
      const settings = await loadUserSettings();
      if (settings) {
        await saveUserSettings({
          ...settings,
          dayStartHour: hour,
        });
        setDayStartHour(hour);
      }
    } catch (error) {
      console.error('開始時刻の保存に失敗:', error);
      Alert.alert(t('genericError'), t('settingsFailed'));
    }
  };

  const handleThemeChange = async (mode: ThemeMode) => {
    setShowThemePicker(false);
    try {
      await setThemeMode(mode);
    } catch (error) {
      console.error('テーマの保存に失敗:', error);
      Alert.alert(t('genericError'), t('settingsFailed'));
    }
  };

  const PREMIUM_FEATURES = [
    { text: t('dailyQuota', { n: DEFAULT_AI_USAGE_LIMITS.premiumDailyLimit }) },
    { text: t('weeklyFeature') },
    { text: t('monthlyFeature') },
    { text: t('regenerateFeature') },
  ];

  // expiresAt は時刻付き ISO 8601 文字列のため new Date() で直接パースして問題なし。
  // getFullYear/getMonth/getDate はローカル時刻で返す。本アプリは日本向けのため
  // UTC との差異が表示上の問題になることはないが、意図を明示するため getDate() を使用。
  const formatExpiresAt = (isoString?: string): string => {
    if (!isoString) return '―';
    const d = new Date(isoString);
    if (english) return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  };

  const formatDayStartHour = (hour: number): string => {
    if (english) return new Date(2000, 0, 1, hour).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    return hour === 0 ? '0時（深夜0時）' : `${hour}時`;
  };

  const formatBirthday = (dateString: string): string => {
    if (english) return new Date(dateString + 'T12:00:00').toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
    const [year, month, day] = dateString.split('-');
    return `${year}年${parseInt(month)}月${parseInt(day)}日`;
  };

  const getThemeLabel = (mode: ThemeMode): string => {
    if (english) return { light: 'Light', dark: 'Dark', system: 'System' }[mode];
    const option = THEME_OPTIONS.find((opt) => opt.value === mode);
    return option?.label || 'システム設定に従う';
  };

  // 現在の月（プレビューのハイライト用。1日の開始時刻を考慮）
  const currentMonth = getBackdropMonth(getEffectiveToday(dayStartHour));
  const currentMonthBackdrop = MONTH_BACKDROPS.find(({ month }) => month === currentMonth);

  // 動的なスタイル
  const dynamicStyles = {
    container: {
      backgroundColor: themeColors.background,
    },
    sectionTitle: {
      color: themeColors.text.secondary,
    },
    sectionCard: {
      backgroundColor: themeColors.surface,
      shadowColor: themeColors.shadow,
    },
    settingItem: {
      borderBottomColor: themeColors.border,
    },
    settingIconContainer: {
      backgroundColor: `${themeColors.primary}15`,
    },
    settingLabel: {
      color: themeColors.text.primary,
    },
    settingValue: {
      color: themeColors.text.secondary,
    },
    footerText: {
      color: themeColors.primary,
    },
    footerSubtext: {
      color: themeColors.text.secondary,
    },
    modalOverlay: {
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
    },
    modalContent: {
      backgroundColor: themeColors.surface,
      shadowColor: themeColors.shadow,
    },
    modalHeader: {
      borderBottomColor: themeColors.border,
    },
    modalTitle: {
      color: themeColors.text.primary,
    },
    modalOption: {
      borderBottomColor: themeColors.border,
    },
    modalOptionText: {
      color: themeColors.text.primary,
    },
    premiumIconCircle: {
      backgroundColor: `${themeColors.primary}15`,
    },
    premiumFeaturesCard: {
      backgroundColor: `${themeColors.primary}08`,
    },
    premiumFeatureRowBorder: {
      borderBottomColor: `${themeColors.primary}15`,
    },
    premiumSubscriptionCard: {
      backgroundColor: themeColors.surface,
      borderColor: themeColors.border,
    },
  };

  return (
    <SafeAreaView style={[styles.container, dynamicStyles.container]} edges={['top', 'left', 'right']}>
      <ScreenHeader
        title={t('settings')}
        leftAction={{
          type: 'backIcon',
          onPress: () => navigation.goBack(),
        }}
      />

      <AIConsentModal visible={consentVisible} onConsent={() => void changeConsent(true)}
        onCancel={() => setConsentVisible(false)} />
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        <LanguagePicker dark={isDark} />
        {/* ① ウィジェット・通知セクション */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('widgets')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <SettingItem
              icon="apps-outline"
              label={t('widget')}
              value={t('addWidget')}
              onPress={() => navigation.navigate('WidgetSettings')}
              themeColors={themeColors}
            />
            <SettingItem
              icon="notifications-outline"
              label={t('reminder')}
              value={t('habitHelp')}
              onPress={() => navigation.navigate('ReminderSettings')}
              isLast
              themeColors={themeColors}
            />
          </View>
        </View>

        {/* ② 一般設定セクション（外観 + 記録設定を統合） */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('general')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <SettingItem
              icon="contrast-outline"
              label={t('theme')}
              value={getThemeLabel(themeMode)}
              onPress={() => setShowThemePicker(true)}
              themeColors={themeColors}
            />
            <SettingItem
              icon="leaf-outline"
              label={t('season')}
              value={seasonalBackdropEnabled ? t('visible') : t('hidden')}
              onPress={() => setShowSeasonalPicker(true)}
              isLoading={isDisplaySettingsLoading}
              themeColors={themeColors}
            />
            {consentUid && (
              <SettingItem
                icon="sparkles-outline"
                label={t('ai')}
                value={consentStatus === 'on' ? t('consented') : consentStatus === 'off' ? t('declined') : t('unknown')}
                onPress={savingConsent ? undefined : () => void manageConsent()}
                isLoading={savingConsent}
                themeColors={themeColors}
              />
            )}
            <SettingItem
              icon="time-outline"
              label={t('dayStart')}
              value={formatDayStartHour(dayStartHour)}
              onPress={() => setShowDayStartPicker(true)}
              isLoading={isLoading}
              isLast
              themeColors={themeColors}
            />
          </View>
        </View>

        {/* ③ プロフィール設定セクション */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('profile')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <SettingItem
              icon="calendar-outline"
              label={t('dob')}
              value={birthday ? formatBirthday(birthday) : undefined}
              onPress={() => navigation.navigate('EditBirthday')}
              isLoading={isLoading}
              themeColors={themeColors}
            />
            <SettingItem
              icon="flag-outline"
              label={t('target')}
              value={targetLifespan > 0 ? english ? String(targetLifespan) : `${targetLifespan}歳` : undefined}
              onPress={() => navigation.navigate('EditLifespan')}
              isLoading={isLoading}
              isLast
              themeColors={themeColors}
            />
          </View>
        </View>

        {/* プランセクション */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('plan')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <SettingItem
              icon="diamond-outline"
              label={t('premiumPlan')}
              value={isPremium ? t('active') : t('upgrade')}
              onPress={isPremium
                ? () => setShowPremiumInfoModal(true)
                : () => navigation.navigate('Paywall', { source: 'settings' })}
              isLast={!isPremium}
              themeColors={themeColors}
            />
            {isPremium && (
              <SettingItem
                icon="storefront-outline"
                label={t('manage')}
                value={Platform.OS === 'ios' ? 'App Store' : 'Google Play'}
                onPress={() => {
                  const url = Platform.OS === 'ios'
                    ? 'itms-apps://apps.apple.com/account/subscriptions'
                    : 'https://play.google.com/store/account/subscriptions';
                  Linking.openURL(url);
                }}
                isLast
                themeColors={themeColors}
              />
            )}
          </View>
        </View>

        {/* ④ アカウントセクション（フィードバックを統合） */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('account')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <View style={[styles.infoItem, dynamicStyles.settingItem]}>
              <View style={[styles.settingIconContainer, dynamicStyles.settingIconContainer]}>
                <Ionicons name="person-outline" size={20} color={themeColors.primary} />
              </View>
              <View style={styles.settingContent}>
                <Text style={[styles.settingLabel, dynamicStyles.settingLabel]}>{t('status')}</Text>
                <View style={styles.accountStatusRow}>
                  <Text style={[styles.settingValue, dynamicStyles.settingValue, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="middle">
                    {user?.isAnonymous ? t('guestUser') : user?.email || t('unknownUser')}
                  </Text>
                  <View style={[
                    styles.accountBadge,
                    user?.isAnonymous ? styles.guestBadge : styles.linkedBadge
                  ]}>
                    <Ionicons
                      name={user?.isAnonymous ? 'warning-outline' : 'checkmark-circle'}
                      size={12}
                      color={user?.isAnonymous ? '#FF9800' : '#4CAF50'}
                    />
                    <Text style={[
                      styles.badgeText,
                      user?.isAnonymous ? styles.guestBadgeText : styles.linkedBadgeText
                    ]}>
                      {user?.isAnonymous ? t('notLinked') : t('linked')}
                    </Text>
                  </View>
                </View>
              </View>
            </View>
            {user?.isAnonymous ? (
              // 匿名ユーザーの場合：アカウント連携を表示
              <TouchableOpacity
                style={[styles.settingItem, dynamicStyles.settingItem]}
                onPress={() => navigation.navigate('LinkAccount')}
                activeOpacity={0.6}
              >
                <View style={[styles.settingIconContainer, styles.linkAccountIconContainer, dynamicStyles.settingIconContainer]}>
                  <Ionicons name="link-outline" size={20} color={themeColors.primary} />
                </View>
                <View style={styles.settingContent}>
                  <Text style={[styles.settingLabel, dynamicStyles.settingLabel]}>{t('link')}</Text>
                  <Text style={[styles.linkAccountSubtext, dynamicStyles.settingValue]}>{t('backup')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={themeColors.text.secondary} />
              </TouchableOpacity>
            ) : (
              // 非匿名ユーザーの場合：ログアウトを表示
              <TouchableOpacity
                style={[styles.settingItem, dynamicStyles.settingItem]}
                onPress={handleSignOut}
                activeOpacity={0.6}
              >
                <View style={[styles.settingIconContainer, styles.logoutIconContainer]}>
                  <Ionicons name="log-out-outline" size={20} color="#D32F2F" />
                </View>
                <View style={styles.settingContent}>
                  <Text style={[styles.settingLabel, styles.logoutText]}>{t('logout')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={themeColors.text.secondary} />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* ⑤ その他セクション（アプリ情報 + データ管理を統合） */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('other')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            {/* ストア評価（純正ダイアログは表示保証がないので、ここはストアへの直リンク） */}
            <SettingItem
              icon="star-outline"
              label={t('rate')}
              value={Platform.OS === 'ios' ? t('rateApple') : t('ratePlay')}
              onPress={() => {
                logAnalyticsEvent('review_link_opened', { source: 'settings' });
                openStoreReviewPage();
              }}
              themeColors={themeColors}
            />
            {/* フィードバック */}
            <SettingItem
              icon="chatbubble-ellipses-outline"
              label={t('feedback')}
              value={t('issues')}
              onPress={() => Linking.openURL('https://forms.gle/jAxfCEiMS9As6EtC7')}
              themeColors={themeColors}
            />
            {/* バージョン（タップで開発者メニューをトグル、開発モードのみ表示） */}
            {__DEV__ && (
              <TouchableOpacity
                style={[styles.settingItem, dynamicStyles.settingItem]}
                onPress={toggleDebugSection}
                activeOpacity={0.6}
              >
                <View style={[styles.settingIconContainer, dynamicStyles.settingIconContainer]}>
                  <Ionicons name="information-circle-outline" size={20} color={themeColors.primary} />
                </View>
                <View style={styles.settingContent}>
                  <Text style={[styles.settingLabel, dynamicStyles.settingLabel]}>{t('version')}</Text>
                  <Text style={[styles.settingValue, dynamicStyles.settingValue]}>
                    {Constants.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '-'}
                  </Text>
                </View>
                <Ionicons
                  name={showDebugSection ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={themeColors.text.secondary}
                />
              </TouchableOpacity>
            )}

            {/* 開発者メニュー（アニメーション付きトグル） */}
            {__DEV__ && showDebugSection && (
              <Animated.View
                style={[
                  styles.debugSection,
                  {
                    opacity: debugHeightAnim,
                  },
                ]}
              >
                {/* 開発者メニューヘッダー */}
                <View style={styles.debugHeader}>
                  <Ionicons name="construct-outline" size={14} color="#FF9800" />
                  <Text style={styles.debugHeaderText}>開発者メニュー</Text>
                </View>

                <TouchableOpacity
                  style={[styles.debugItem]}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    Alert.alert(
                      'オンボーディング再表示',
                      'オンボーディング画面を表示しますか？',
                      [
                        { text: t('cancel'), style: 'cancel' },
                        {
                          text: '表示する',
                          onPress: async () => {
                            try {
                              await resetOnboarding();
                              navigation.reset({
                                index: 0,
                                routes: [{ name: 'Onboarding' }],
                              });
                            } catch {
                              Alert.alert(t('genericError'), 'リセットに失敗しました。');
                            }
                          },
                        },
                      ]
                    );
                  }}
                  activeOpacity={0.6}
                >
                  <Ionicons name="refresh-outline" size={18} color="#FF9800" />
                  <Text style={styles.debugItemText}>オンボーディングを再表示</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.text.secondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.debugItem, styles.debugItemLast]}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    Alert.alert(
                      '初期設定を再表示',
                      '初期設定画面を表示しますか？',
                      [
                        { text: t('cancel'), style: 'cancel' },
                        {
                          text: '表示する',
                          onPress: () => {
                            navigation.navigate('InitialSetup');
                          },
                        },
                      ]
                    );
                  }}
                  activeOpacity={0.6}
                >
                  <Ionicons name="settings-outline" size={18} color="#FF9800" />
                  <Text style={styles.debugItemText}>初期設定を再表示</Text>
                  <Ionicons name="chevron-forward" size={16} color={themeColors.text.secondary} />
                </TouchableOpacity>

                {/* サブスクリプション・利用状況デバッグ */}
                <TouchableOpacity
                  style={[styles.debugItem, styles.debugItemLast]}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setShowDevDebugPanel(true);
                  }}
                  activeOpacity={0.6}
                >
                  <Ionicons name="bug-outline" size={18} color="#9C27B0" />
                  <Text style={[styles.debugItemText, { color: '#9C27B0' }]}>
                    課金・利用状況デバッグ
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={themeColors.text.secondary} />
                </TouchableOpacity>
              </Animated.View>
            )}

            {/* アカウント削除 */}
            <TouchableOpacity
              style={[styles.settingItem, styles.settingItemLast]}
              onPress={handleDeleteAccount}
              activeOpacity={0.6}
            >
              <View style={[styles.settingIconContainer, styles.deleteIconContainer]}>
                <Ionicons name="trash-outline" size={20} color="#D32F2F" />
              </View>
              <View style={styles.settingContent}>
                <Text style={[styles.settingLabel, styles.deleteText]}>
                  {user?.isAnonymous ? t('deleteAll') : t('deleteAccount')}
                </Text>
                <Text style={[styles.deleteSubtext, dynamicStyles.settingValue]}>
                  {user?.isAnonymous
                    ? t('deleteLocal')
                    : t('deleteAllWarning')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={themeColors.text.secondary} />
            </TouchableOpacity>
          </View>
        </View>

        {/* ⑥ 法的書類セクション */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>{t('legalInfo')}</Text>
          <View style={[styles.sectionCard, dynamicStyles.sectionCard]}>
            <SettingItem
              icon="shield-checkmark-outline"
              label={t('privacy')}
              onPress={() => Linking.openURL(getLegalUrls(english).PRIVACY)}
              themeColors={themeColors}
            />
            <SettingItem
              icon="document-text-outline"
              label={t('terms')}
              onPress={() => Linking.openURL(getLegalUrls(english).TERMS)}
              themeColors={themeColors}
            />
            <SettingItem
              icon="storefront-outline"
              label={t('legal')}
              onPress={() => Linking.openURL(getLegalUrls(english).TOKUSHOHO)}
              isLast
              themeColors={themeColors}
            />
          </View>
        </View>

        {/* フッター */}
        <View style={styles.footer}>
          <Text style={[styles.footerText, dynamicStyles.footerText]}>PivotLog</Text>
          <Text style={[styles.footerSubtext, dynamicStyles.footerSubtext]}>{t('tagline')}</Text>
        </View>
      </ScrollView>

      {/* 1日の開始時刻ピッカーモーダル */}
      <Modal
        visible={showDayStartPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDayStartPicker(false)}
      >
        <TouchableOpacity
          style={[styles.modalOverlay, dynamicStyles.modalOverlay]}
          activeOpacity={1}
          onPress={() => setShowDayStartPicker(false)}
        >
          <View style={[styles.modalContent, dynamicStyles.modalContent]}>
            <View style={[styles.modalHeader, dynamicStyles.modalHeader]}>
              <Text style={[styles.modalTitle, dynamicStyles.modalTitle]}>{t('dayStart')}</Text>
              <TouchableOpacity onPress={() => setShowDayStartPicker(false)}>
                <Ionicons name="close" size={24} color={themeColors.text.secondary} />
              </TouchableOpacity>
            </View>
            <FlatList
              data={DAY_START_HOUR_OPTIONS}
              keyExtractor={(item) => item.toString()}
              renderItem={({ item }) => {
                return (
                  <TouchableOpacity
                    style={[
                      styles.modalOption,
                      dynamicStyles.modalOption,
                      item === dayStartHour && { backgroundColor: `${themeColors.primary}10` },
                    ]}
                    onPress={() => handleDayStartHourChange(item)}
                  >
                    <Text
                      style={[
                        styles.modalOptionText,
                        dynamicStyles.modalOptionText,
                        item === dayStartHour && { color: themeColors.primary, fontWeight: fonts.weight.medium },
                      ]}
                    >
                      {english ? formatDayStartHour(item) : `${item}時`}
                    </Text>
                    {item === dayStartHour && (
                      <Ionicons name="checkmark" size={20} color={themeColors.primary} />
                    )}
                  </TouchableOpacity>
                );
              }}
              style={styles.modalList}
              ListHeaderComponent={
                <View style={[styles.modalDescription, { backgroundColor: `${themeColors.primary}08`, borderBottomColor: themeColors.border }]}>
                  <Text style={[styles.modalDescriptionText, dynamicStyles.settingValue]}>
                    {t('dayStartDescription')}{"\n"}
                    {t('dayStartExample')}
                  </Text>
                </View>
              }
            />
          </View>
        </TouchableOpacity>
      </Modal>

      {/* テーマピッカーモーダル */}
      <Modal
        visible={showThemePicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowThemePicker(false)}
      >
        <TouchableOpacity
          style={[styles.modalOverlay, dynamicStyles.modalOverlay]}
          activeOpacity={1}
          onPress={() => setShowThemePicker(false)}
        >
          <View style={[styles.modalContent, dynamicStyles.modalContent]}>
            <View style={[styles.modalHeader, dynamicStyles.modalHeader]}>
              <Text style={[styles.modalTitle, dynamicStyles.modalTitle]}>{t('theme')}</Text>
              <TouchableOpacity onPress={() => setShowThemePicker(false)}>
                <Ionicons name="close" size={24} color={themeColors.text.secondary} />
              </TouchableOpacity>
            </View>
            <FlatList
              data={THEME_OPTIONS}
              keyExtractor={(item) => item.value}
              renderItem={({ item, index }) => {
                const isSelected = item.value === themeMode;
                const isLast = index === THEME_OPTIONS.length - 1;
                return (
                  <TouchableOpacity
                    style={[
                      styles.modalOption,
                      dynamicStyles.modalOption,
                      isSelected && { backgroundColor: `${themeColors.primary}10` },
                      isLast && { borderBottomWidth: 0 },
                    ]}
                    onPress={() => handleThemeChange(item.value)}
                  >
                    <View style={styles.themeOptionContent}>
                      <Ionicons name={item.icon} size={20} color={isSelected ? themeColors.primary : themeColors.text.secondary} />
                      <Text
                        style={[
                          styles.modalOptionText,
                          dynamicStyles.modalOptionText,
                          isSelected && { color: themeColors.primary, fontWeight: fonts.weight.medium },
                        ]}
                      >
                        {getThemeLabel(item.value)}
                      </Text>
                    </View>
                    {isSelected && (
                      <Ionicons name="checkmark" size={20} color={themeColors.primary} />
                    )}
                  </TouchableOpacity>
                );
              }}
              style={styles.modalList}
            />
          </View>
        </TouchableOpacity>
      </Modal>

      {/* 季節の背景モーダル */}
      <Modal
        visible={showSeasonalPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowSeasonalPicker(false)}
      >
        <TouchableOpacity
          style={[styles.modalOverlay, dynamicStyles.modalOverlay]}
          activeOpacity={1}
          onPress={() => setShowSeasonalPicker(false)}
        >
          <TouchableOpacity
            style={[styles.modalContent, dynamicStyles.modalContent]}
            activeOpacity={1}
          >
            <View style={[styles.modalHeader, dynamicStyles.modalHeader]}>
              <Text style={[styles.modalTitle, dynamicStyles.modalTitle]}>{t('season')}</Text>
              <TouchableOpacity onPress={() => setShowSeasonalPicker(false)}>
                <Ionicons name="close" size={24} color={themeColors.text.secondary} />
              </TouchableOpacity>
            </View>
            <View style={[styles.modalDescription, { backgroundColor: `${themeColors.primary}08`, borderBottomColor: themeColors.border }]}>
              <Text style={[styles.modalDescriptionText, dynamicStyles.settingValue]}>
                {t('seasonHint')}{"\n"}
                {t('seasonDetail')}
              </Text>
              {currentMonthBackdrop && (
                <Text style={[styles.modalDescriptionText, styles.seasonalCurrentMonthText, { color: themeColors.primary }]}>
                  {english ? new Date(currentMonthBackdrop.date + 'T12:00:00').toLocaleDateString(locale, { month: 'long' }) : `今月は「${currentMonthBackdrop.label}」`}
                </Text>
              )}
            </View>
            <View style={styles.seasonalToggleRow}>
              <Text style={[styles.seasonalToggleLabel, { color: themeColors.text.primary }]}>
                {t('showSeason')}
              </Text>
              <Switch
                value={seasonalBackdropEnabled}
                onValueChange={(value) => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setSeasonalBackdropEnabled(value);
                }}
                trackColor={{ false: themeColors.border, true: themeColors.primary }}
                thumbColor="#FFFFFF"
              />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* プレミアム情報モーダル */}
      <Modal
        visible={showPremiumInfoModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPremiumInfoModal(false)}
      >
        <TouchableOpacity
          style={[styles.modalOverlay, dynamicStyles.modalOverlay]}
          activeOpacity={1}
          onPress={() => setShowPremiumInfoModal(false)}
        >
          <TouchableOpacity
            style={[styles.modalContent, styles.premiumModalContent, dynamicStyles.modalContent]}
            activeOpacity={1}
            onPress={() => {}}
          >
            <ScrollView style={styles.premiumModalBody} showsVerticalScrollIndicator={false}>
              {/* セクション1: プレミアムヘッダー */}
              <View style={styles.premiumHeader}>
                <TouchableOpacity
                  style={styles.premiumCloseIcon}
                  onPress={() => setShowPremiumInfoModal(false)}
                  hitSlop={{ top: 12, right: 12, bottom: 12, left: 12 }}
                >
                  <Ionicons name="close" size={22} color={themeColors.text.secondary} />
                </TouchableOpacity>
                <View style={[styles.premiumIconCircle, dynamicStyles.premiumIconCircle]}>
                  <Ionicons name="diamond" size={36} color={themeColors.primary} />
                </View>
                <Text style={[styles.premiumHeaderTitle, { color: themeColors.text.primary }]}>
                  PivotLog Premium
                </Text>
                <View style={[styles.premiumActiveBadge, { backgroundColor: `${themeColors.primary}20` }]}>
                  <Ionicons name="checkmark-circle" size={14} color={themeColors.primary} />
                  <Text style={[styles.premiumActiveBadgeText, { color: themeColors.primary }]}>{t('active')}</Text>
                </View>
                <Text style={[styles.premiumThankYouText, { color: themeColors.text.secondary }]}>
                  {t('thankYou')}
                </Text>
              </View>

              {/* セクション2: 特典一覧カード */}
              <View style={[styles.premiumFeaturesCard, dynamicStyles.premiumFeaturesCard]}>
                {PREMIUM_FEATURES.map((feature, index) => (
                  <View
                    key={feature.text}
                    style={[
                      styles.premiumFeatureRow,
                      index < PREMIUM_FEATURES.length - 1 && [
                        { borderBottomWidth: StyleSheet.hairlineWidth },
                        dynamicStyles.premiumFeatureRowBorder,
                      ],
                    ]}
                  >
                    <Ionicons name="checkmark-circle" size={18} color={themeColors.primary} />
                    <Text style={[styles.premiumFeatureText, { color: themeColors.text.primary }]}>
                      {feature.text}
                    </Text>
                  </View>
                ))}
              </View>

              {/* セクション3: サブスクリプション情報カード */}
              <View style={[styles.premiumSubscriptionCard, dynamicStyles.premiumSubscriptionCard]}>
                <View style={styles.premiumSubInfoRow}>
                  <Text style={[styles.premiumSubInfoLabel, { color: themeColors.text.secondary }]}>{t('expires')}</Text>
                  <Text style={[styles.premiumSubInfoValue, { color: themeColors.text.primary }]}>
                    {formatExpiresAt(status.expiresAt)}
                  </Text>
                </View>
                {status.isAutoRenewEnabled !== undefined && (
                  <View style={styles.premiumSubInfoRow}>
                    <Text style={[styles.premiumSubInfoLabel, { color: themeColors.text.secondary }]}>{t('autoRenew')}</Text>
                    <Text style={[styles.premiumSubInfoValue, { color: themeColors.text.primary }]}>
                      {status.isAutoRenewEnabled ? t('on') : t('off')}
                    </Text>
                  </View>
                )}
              </View>

              {/* セクション4: ストア管理ボタン（iOS / Android） */}
              <TouchableOpacity
                style={[styles.premiumManageButton, { borderColor: themeColors.primary }]}
                onPress={() => {
                  const url = Platform.OS === 'ios'
                    ? 'itms-apps://apps.apple.com/account/subscriptions'
                    : 'https://play.google.com/store/account/subscriptions';
                  Linking.openURL(url);
                }}
                activeOpacity={0.7}
              >
                <Ionicons name="storefront-outline" size={16} color={themeColors.primary} />
                <Text style={[styles.premiumManageButtonText, { color: themeColors.primary }]}>
                  {Platform.OS === 'ios' ? t('manageApple') : t('manageGoogle')}
                </Text>
              </TouchableOpacity>

              {/* セクション5: 閉じるボタン */}
              <TouchableOpacity
                style={[styles.premiumCloseButton, { backgroundColor: themeColors.primary }]}
                onPress={() => setShowPremiumInfoModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.premiumCloseButtonText}>{t('close')}</Text>
              </TouchableOpacity>
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* 開発用デバッグパネル */}
      {__DEV__ && (
        <DevDebugPanel
          visible={showDevDebugPanel}
          onClose={() => setShowDevDebugPanel(false)}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionTitle: {
    fontSize: fonts.size.label,
    fontWeight: fonts.weight.medium,
    color: colors.text.secondary,
    marginBottom: spacing.sm,
    marginHorizontal: spacing.padding.screen,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  sectionCard: {
    backgroundColor: colors.surface,
    marginHorizontal: spacing.md,
    borderRadius: spacing.borderRadius.medium,
    shadowColor: colors.shadow,
    shadowOffset: spacing.shadow.offset,
    shadowOpacity: spacing.shadow.opacity,
    shadowRadius: spacing.shadow.radius,
    elevation: spacing.shadow.elevation,
  },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  settingItemLast: {
    borderBottomWidth: 0,
  },
  settingIconContainer: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: `${colors.primary}15`,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: spacing.md,
  },
  settingContent: {
    flex: 1,
  },
  settingLabel: {
    fontSize: fonts.size.body,
    color: colors.text.primary,
    fontFamily: fonts.family.regular,
    marginBottom: 2,
    ...textBase,
  },
  settingValue: {
    fontSize: fonts.size.label,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    ...textBase,
  },
  settingValueContainer: {
    height: 18,
    justifyContent: 'center',
  },
  loadingPlaceholder: {
    width: 80,
    height: 14,
    backgroundColor: colors.border,
    borderRadius: 4,
  },
  infoItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  footer: {
    alignItems: 'center',
    marginTop: spacing.xl,
    paddingVertical: spacing.xl,
  },
  footerText: {
    fontSize: fonts.size.body,
    fontWeight: fonts.weight.medium,
    color: colors.primary,
    fontFamily: fonts.family.regular,
    marginBottom: spacing.xs,
    ...textBase,
  },
  footerSubtext: {
    fontSize: fonts.size.labelSmall,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  deleteIconContainer: {
    backgroundColor: '#D32F2F15',
  },
  deleteText: {
    color: '#D32F2F',
  },
  deleteSubtext: {
    fontSize: fonts.size.labelSmall,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    marginTop: 2,
    ...textBase,
  },
  logoutIconContainer: {
    backgroundColor: '#D32F2F15',
  },
  logoutText: {
    color: '#D32F2F',
  },
  linkAccountIconContainer: {
    backgroundColor: `${colors.primary}15`,
  },
  linkAccountSubtext: {
    fontSize: fonts.size.labelSmall,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    marginTop: 2,
    ...textBase,
  },
  debugSection: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: '#FFF8E1',
    borderBottomLeftRadius: spacing.borderRadius.medium,
    borderBottomRightRadius: spacing.borderRadius.medium,
    overflow: 'hidden',
  },
  debugHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: '#FFE0B2',
  },
  debugHeaderText: {
    fontSize: fonts.size.labelSmall,
    color: '#E65100',
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  debugItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: '#FFE0B2',
  },
  debugItemLast: {
    borderBottomWidth: 0,
  },
  debugItemText: {
    flex: 1,
    fontSize: fonts.size.label,
    color: colors.text.primary,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  accountStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  accountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: 12,
    gap: 4,
  },
  guestBadge: {
    backgroundColor: '#FF980015',
  },
  linkedBadge: {
    backgroundColor: '#4CAF5015',
  },
  badgeText: {
    fontSize: 10,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  guestBadgeText: {
    color: '#FF9800',
  },
  linkedBadgeText: {
    color: '#4CAF50',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: colors.surface,
    borderRadius: spacing.borderRadius.large,
    width: '80%',
    maxHeight: '60%',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: fonts.size.body,
    fontWeight: fonts.weight.semibold,
    color: colors.text.primary,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  modalList: {
    maxHeight: 300,
  },
  modalOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalOptionSelected: {
    backgroundColor: `${colors.primary}10`,
  },
  modalOptionText: {
    fontSize: fonts.size.body,
    color: colors.text.primary,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  modalOptionTextSelected: {
    color: colors.primary,
    fontWeight: fonts.weight.medium,
  },
  modalDescription: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: `${colors.primary}08`,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalDescriptionText: {
    fontSize: fonts.size.labelSmall,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    ...textBase,
  },
  seasonalToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  seasonalCurrentMonthText: {
    marginTop: spacing.xs,
    fontWeight: fonts.weight.medium,
  },
  seasonalToggleLabel: {
    fontSize: fonts.size.body,
    color: colors.text.primary,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  themeOptionContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  premiumModalContent: {
    width: '88%',
    maxHeight: '80%',
  },
  premiumModalBody: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
  },
  premiumHeader: {
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  premiumIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  premiumHeaderTitle: {
    fontSize: fonts.size.title,
    fontFamily: fonts.family.bold,
    marginBottom: spacing.sm,
    ...textBase,
  },
  premiumActiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: 20,
    marginBottom: spacing.sm,
  },
  premiumActiveBadgeText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  premiumThankYouText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  premiumCloseIcon: {
    position: 'absolute',
    top: 0,
    right: 0,
    zIndex: 1,
  },
  premiumFeaturesCard: {
    borderRadius: spacing.borderRadius.medium,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  premiumFeatureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  premiumFeatureText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  premiumSubscriptionCard: {
    borderRadius: spacing.borderRadius.medium,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  premiumSubInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  premiumSubInfoLabel: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  premiumSubInfoValue: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  premiumManageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: spacing.borderRadius.medium,
    borderWidth: 1,
  },
  premiumManageButtonText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  premiumCloseButton: {
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: spacing.borderRadius.medium,
    alignItems: 'center',
  },
  premiumCloseButtonText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    color: '#FFFFFF',
    ...textBase,
  },
});

export default SettingsScreen;
