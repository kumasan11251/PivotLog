import React, { useState, useCallback, useRef, useEffect } from 'react';
import { View, StyleSheet, Keyboard } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import TabBar from '../components/common/TabBar';
import HomeContent from '../components/HomeContent';
import DiaryListContent from '../components/DiaryListContent';
import HabitContent from '../components/HabitContent';
import LifeNotesContent from '../components/LifeNotesContent';
import { colors, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import type { RootStackParamList, MainTabType, HomeScreenNavigationProp } from '../types/navigation';
import type { HabitTabRequest } from '../components/HabitContent';
import { useSyncOnReconnect } from '../hooks/useSyncOnReconnect';
import { logAnalyticsEvent } from '../services/firebase';

type MainTabScreenRouteProp = RouteProp<RootStackParamList, 'Home'>;

const MainTabScreen: React.FC = () => {
  const route = useRoute<MainTabScreenRouteProp>();
  const navigation = useNavigation<HomeScreenNavigationProp>();
  const initialTab = route.params?.initialTab ?? 'home';
  const [activeTab, setActiveTab] = useState<MainTabType>(initialTab);
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  useSyncOnReconnect();

  const [shouldRefresh, setShouldRefresh] = useState(false);

  // 習慣タブへの「この日を開いて」の依頼（週末のふりかえりカード・ふりかえり末尾のボタンから）。
  // パラメータは受け取ったら消して、戻ってきたときにまた飛ばないようにする
  const [habitRequest, setHabitRequest] = useState<HabitTabRequest | null>(null);
  const habitDateParam = route.params?.habitDate;
  const expandWeeklyGoalsParam = route.params?.expandWeeklyGoals;
  useEffect(() => {
    if (!habitDateParam) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ルートパラメータ（外部入力）を一度だけ内部の依頼に写し、パラメータ側は消す
    setHabitRequest({ date: habitDateParam, expandWeeklyGoals: !!expandWeeklyGoalsParam, nonce: Date.now() });
    setActiveTab('habit');
    navigation.setParams({ initialTab: undefined, habitDate: undefined, expandWeeklyGoals: undefined });
  }, [habitDateParam, expandWeeklyGoalsParam, navigation]);

  // 計測用に現在のタブを参照で持つ（handleTabChangeを再生成せずに切り替え元を知るため）
  const activeTabRef = useRef<MainTabType>(initialTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const handleTabChange = useCallback((tab: MainTabType) => {
    // 入力中のキーボードを閉じてからタブを切り替える
    Keyboard.dismiss();
    const from = activeTabRef.current;
    if (from !== tab) {
      logAnalyticsEvent('tab_selected', { tab, from });
    }
    setActiveTab(tab);
  }, []);

  useFocusEffect(
    useCallback(() => {
      // 画面がフォーカスされたら再読み込み（設定画面から戻った時など）
      setShouldRefresh(true);
      // すぐにリセットして次回のトリガーに備える
      const timer = setTimeout(() => setShouldRefresh(false), 100);

      // パラメータで指定されたタブに切り替え
      if (route.params?.initialTab) {
        setActiveTab(route.params.initialTab);
      }

      return () => clearTimeout(timer);
    }, [route.params])
  );

  // ホームは季節の背景をステータスバーの裏まで敷くため、上の余白は各タブで取る
  const insets = useSafeAreaInsets();
  const topInsetStyle = { paddingTop: insets.top };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['left', 'right']}>
      <View style={styles.contentContainer}>
        {/* 両コンテンツを常にマウントしておき、表示/非表示を切り替える */}
        {/* これによりDiaryListのキャッシュが保持され、タブ切り替えが高速化される */}
        <View style={[styles.tabContent, activeTab !== 'home' && styles.hidden]}>
          <HomeContent isActive={activeTab === 'home'} />
        </View>
        <View style={[styles.tabContent, topInsetStyle, activeTab !== 'diaryList' && styles.hidden]}>
          <DiaryListContent shouldRefresh={shouldRefresh} isActive={activeTab === 'diaryList'} />
        </View>
        <View style={[styles.tabContent, topInsetStyle, activeTab !== 'habit' && styles.hidden]}>
          <HabitContent isActive={activeTab === 'habit'} request={habitRequest} />
        </View>
        <View style={[styles.tabContent, topInsetStyle, activeTab !== 'notes' && styles.hidden]}>
          <LifeNotesContent isActive={activeTab === 'notes'} />
        </View>
      </View>
      <TabBar activeTab={activeTab} onTabChange={handleTabChange} />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  contentContainer: {
    flex: 1,
  },
  tabContent: {
    flex: 1,
  },
  hidden: {
    display: 'none',
  },
});

export default MainTabScreen;
