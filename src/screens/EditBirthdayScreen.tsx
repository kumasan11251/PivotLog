import { useCopy } from '../i18n';
import { EN_MONTHS } from '../i18n/dates';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Alert,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import type { EditBirthdayScreenNavigationProp } from '../types/navigation';
import { loadUserSettings, saveUserSettings } from '../utils/storage';
import { syncWidgetData } from '../utils/widgetStorage';
import { getColors, fonts, spacing, textBase } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import ScreenHeader from '../components/common/ScreenHeader';

// 年月日の選択肢を生成
const generateYears = () => {
  const currentYear = new Date().getFullYear();
  const years: number[] = [];
  for (let y = currentYear; y >= 1920; y--) {
    years.push(y);
  }
  return years;
};

const generateMonths = () => Array.from({ length: 12 }, (_, i) => i + 1);

const getDaysInMonth = (year: number, month: number): number => {
  return new Date(year, month, 0).getDate();
};

const generateDays = (daysCount: number) => Array.from({ length: daysCount }, (_, i) => i + 1);

const YEARS = generateYears();
const MONTHS = generateMonths();

// ピッカーアイテムコンポーネント
interface PickerItemProps {
  value: number | string;
  isSelected: boolean;
  onPress: () => void;
  suffix: string;
  themeColors: ReturnType<typeof getColors>;
}

const PickerItem: React.FC<PickerItemProps> = ({ value, isSelected, onPress, suffix, themeColors }) => (
  <TouchableOpacity
    style={[
      styles.pickerItem,
      { backgroundColor: themeColors.surface, borderColor: themeColors.border },
      isSelected && { backgroundColor: themeColors.primary, borderColor: themeColors.primary },
    ]}
    onPress={onPress}
    activeOpacity={0.7}
  >
    <Text style={[
      styles.pickerItemText,
      { color: themeColors.text.primary },
      isSelected && { color: themeColors.text.inverse },
    ]}>
      {value}
    </Text>
    <Text style={[
      styles.pickerItemSuffix,
      { color: themeColors.text.secondary },
      isSelected && { color: themeColors.text.inverse },
    ]}>
      {suffix}
    </Text>
  </TouchableOpacity>
);

// ピッカーアイテムの幅（paddingHorizontal: 16 * 2 + 最小幅56の概算）
const YEAR_ITEM_WIDTH = 72;
const YEAR_ITEM_GAP = 4; // spacing.xs

const EditBirthdayScreen: React.FC = () => {
  const navigation = useNavigation<EditBirthdayScreenNavigationProp>();
  const { t, english, locale } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [targetLifespan, setTargetLifespan] = useState<number>(0);

  // 誕生日の状態
  const [selectedYear, setSelectedYear] = useState<number>(1990);
  const [selectedMonth, setSelectedMonth] = useState<number>(1);
  const [selectedDay, setSelectedDay] = useState<number>(1);

  // 年選択ScrollViewのref
  const yearScrollRef = useRef<ScrollView>(null);
  const [initialScrollDone, setInitialScrollDone] = useState(false);

  const today = useMemo(() => new Date(), []);

  useEffect(() => {
    loadCurrentSettings();
  }, []);

  // 設定読み込み完了後に選択中の年までスクロール
  useEffect(() => {
    if (!isLoading && !initialScrollDone && yearScrollRef.current) {
      const yearIndex = YEARS.findIndex((y) => y === selectedYear);
      if (yearIndex > 0) {
        // アイテムの位置を計算（中央寄せ）
        const scrollX = yearIndex * (YEAR_ITEM_WIDTH + YEAR_ITEM_GAP) - 100;
        setTimeout(() => {
          yearScrollRef.current?.scrollTo({ x: Math.max(0, scrollX), animated: false });
        }, 50);
      }
      setInitialScrollDone(true);
    }
  }, [isLoading, initialScrollDone, selectedYear]);

  const loadCurrentSettings = async () => {
    setIsLoading(true);
    try {
      const settings = await loadUserSettings();
      if (settings) {
        const [y, m, d] = settings.birthday.split('-').map(Number);
        setSelectedYear(y);
        setSelectedMonth(m);
        setSelectedDay(d);
        setTargetLifespan(settings.targetLifespan);
      }
    } catch (error) {
      console.error('設定の読み込みに失敗しました:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // 選択された年・月に応じた日数を計算
  const daysInMonth = useMemo(
    () => getDaysInMonth(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const DAYS = useMemo(() => generateDays(daysInMonth), [daysInMonth]);

  const adjustedDay = useMemo(() => {
    return selectedDay > daysInMonth ? daysInMonth : selectedDay;
  }, [selectedDay, daysInMonth]);

  // 選択された日付が未来かどうかをチェック
  const isFutureDate = useMemo(() => {
    const selectedDate = new Date(selectedYear, selectedMonth - 1, adjustedDay);
    const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return selectedDate > todayDate;
  }, [selectedYear, selectedMonth, adjustedDay, today]);

  // 現在の年齢を計算
  const currentAge = useMemo(() => {
    if (isFutureDate) return 0;
    const birthDate = new Date(selectedYear, selectedMonth - 1, adjustedDay);
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return Math.max(0, age);
  }, [selectedYear, selectedMonth, adjustedDay, today, isFutureDate]);

  // ハプティックフィードバック付きのセッター
  const handleYearSelect = useCallback((year: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedYear(year);
    const newDaysInMonth = getDaysInMonth(year, selectedMonth);
    if (selectedDay > newDaysInMonth) {
      setSelectedDay(newDaysInMonth);
    }
  }, [selectedMonth, selectedDay]);

  const handleMonthSelect = useCallback((month: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedMonth(month);
    const newDaysInMonth = getDaysInMonth(selectedYear, month);
    if (selectedDay > newDaysInMonth) {
      setSelectedDay(newDaysInMonth);
    }
  }, [selectedYear, selectedDay]);

  const handleDaySelect = useCallback((day: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedDay(day);
  }, []);

  const handleSave = async () => {
    if (isFutureDate) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('genericError'), t('invalid'));
      return;
    }

    // 現在の年齢が目標寿命を超えていないかチェック
    if (targetLifespan <= currentAge) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t('genericError'), t('targetInvalid', { target: targetLifespan, age: currentAge }));
      return;
    }

    setIsSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      const birthdayString = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-${String(adjustedDay).padStart(2, '0')}`;

      await saveUserSettings({
        birthday: birthdayString,
        targetLifespan: targetLifespan,
      });

      // ウィジェットデータを同期
      await syncWidgetData();

      navigation.goBack();
    } catch {
      Alert.alert(t('genericError'), t('retrySetup'));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]}>
        <ScreenHeader
          title={t('dob')}
          leftAction={{
            type: 'backIcon',
            onPress: () => navigation.goBack(),
          }}
        />
        <View style={styles.loadingContainer}>
          <Text style={[styles.loadingText, { color: themeColors.text.secondary }]}>{t('loading')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]}>
      <ScreenHeader
        title={t('dob')}
        leftAction={{
          type: 'backIcon',
          onPress: () => navigation.goBack(),
        }}
        rightAction={{
          type: 'text',
          label: isSaving ? t('saving') : t('save'),
          onPress: handleSave,
          color: isFutureDate ? themeColors.text.secondary : themeColors.primary,
        }}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* 年選択 */}
        <View style={styles.pickerSection}>
          <Text style={[styles.pickerLabel, { color: themeColors.text.secondary }]}>{t('year')}</Text>
          <ScrollView
            ref={yearScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pickerScrollContainer}
          >
            {YEARS.map((year) => (
              <PickerItem
                key={year}
                value={year}
                isSelected={selectedYear === year}
                onPress={() => handleYearSelect(year)}
                suffix={english ? '' : '年'}
                themeColors={themeColors}
              />
            ))}
          </ScrollView>
        </View>

        {/* 月選択 */}
        <View style={styles.pickerSection}>
          <Text style={[styles.pickerLabel, { color: themeColors.text.secondary }]}>{t('month')}</Text>
          <View style={styles.pickerGrid}>
            {MONTHS.map((month) => (
              <PickerItem
                key={month}
                value={english ? EN_MONTHS[month - 1] : month}
                isSelected={selectedMonth === month}
                onPress={() => handleMonthSelect(month)}
                suffix={english ? '' : '月'}
                themeColors={themeColors}
              />
            ))}
          </View>
        </View>

        {/* 日選択 */}
        <View style={styles.pickerSection}>
          <Text style={[styles.pickerLabel, { color: themeColors.text.secondary }]}>{t('day')}</Text>
          <View style={styles.pickerGrid}>
            {DAYS.map((day) => (
              <PickerItem
                key={day}
                value={day}
                isSelected={adjustedDay === day}
                onPress={() => handleDaySelect(day)}
                suffix={english ? '' : '日'}
                themeColors={themeColors}
              />
            ))}
          </View>
        </View>

        {/* 選択結果表示 */}
        <View style={[
          styles.selectedDateContainer,
          { backgroundColor: `${themeColors.primary}10` },
          isFutureDate && styles.selectedDateContainerError,
        ]}>
          <Text style={[styles.selectedDateLabel, { color: themeColors.text.secondary }]}>{t('selected')}</Text>
          <Text style={[
            styles.selectedDateValue,
            { color: themeColors.text.primary },
            isFutureDate && styles.errorText,
          ]}>
            {english ? new Date(selectedYear, selectedMonth - 1, adjustedDay).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' }) : `${selectedYear}年${selectedMonth}月${adjustedDay}日`}
          </Text>
          {isFutureDate ? (
            <Text style={styles.errorText}>{t('future')}</Text>
          ) : (
            <Text style={[styles.ageText, { color: themeColors.primary }]}>{t('age', { age: currentAge })}</Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.padding.screen,
    paddingBottom: spacing.xxl,
  },
  pickerSection: {
    marginBottom: spacing.lg,
  },
  pickerLabel: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginBottom: spacing.sm,
    ...textBase,
  },
  pickerScrollContainer: {
    gap: spacing.xs,
    paddingRight: spacing.lg,
  },
  pickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    minWidth: 56,
    justifyContent: 'center',
  },
  pickerItemText: {
    fontSize: 15,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  pickerItemSuffix: {
    fontSize: 11,
    fontFamily: fonts.family.regular,
    marginLeft: 2,
    ...textBase,
  },
  selectedDateContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: 12,
  },
  selectedDateContainerError: {
    backgroundColor: '#FEE2E2',
  },
  selectedDateLabel: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  selectedDateValue: {
    fontSize: 16,
    fontFamily: fonts.family.bold,
    marginLeft: spacing.xs,
    ...textBase,
  },
  ageText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginLeft: spacing.xs,
    ...textBase,
  },
  errorText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    color: '#DC2626',
    marginLeft: spacing.xs,
    ...textBase,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default EditBirthdayScreen;
