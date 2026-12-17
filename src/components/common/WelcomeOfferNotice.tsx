import React from 'react';
import { View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import WelcomeOfferBanner from '../home/WelcomeOfferBanner';
import { useWelcomeOffer } from '../../hooks/useWelcomeOffer';
import { logAnalyticsEvent } from '../../services/firebase/analytics';
import type { PaywallSource } from '../../constants/paywall';
import type { RootStackParamList } from '../../types/navigation';

interface WelcomeOfferNoticeProps {
  /** 案内のきっかけ（ペイウォールの入口としてもそのまま渡す） */
  source: NonNullable<PaywallSource>;
  /** 無料枠を使い切ったことが確認できている */
  enabled: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * 無料枠を使い切った画面の中に出す「はじめの1年半額」の案内
 *
 * まだ始まっていなければ、ここで48時間の案内を始める。
 * 入力や保存の途中を遮らないよう、ペイウォールは自動で開かずバナーだけにする。
 */
const WelcomeOfferNotice: React.FC<WelcomeOfferNoticeProps> = ({ source, enabled, style }) => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isFocused = useIsFocused();
  const { visible, paidIntro, remainingLabel } = useWelcomeOffer({ enabled: enabled && isFocused, source });

  if (!enabled || !visible || !paidIntro) return null;

  return (
    <View style={style}>
      <WelcomeOfferBanner
        paidIntro={paidIntro}
        remainingLabel={remainingLabel}
        onOpen={() => {
          logAnalyticsEvent('welcome_offer_card_tapped', { source });
          navigation.navigate('Paywall', { source });
        }}
      />
    </View>
  );
};

export default WelcomeOfferNotice;
