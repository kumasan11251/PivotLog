/**
 * WheelPicker - 指で回して数字を選ぶホイール（iOS の日付ピッカーのような見た目）
 *
 * ネイティブのライブラリを足さずに、ScrollView の吸い付きスクロールで作っている。
 * 回している途中から onChange を呼ぶので、横に出している「あと◯年」もいっしょに動く。
 * value が外から変わったとき（月を変えて日が丸められた など）は、その位置まで回す。
 */
import React, { useEffect, useRef } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { fonts, getColors, spacing, textBase } from '../../theme';

interface WheelPickerProps {
  /** 選べる値（上から順に並ぶ） */
  values: number[];
  value: number;
  onChange: (value: number) => void;
  /** 値の横に添える言葉（例: 「歳」） */
  suffix?: string;
  themeColors: ReturnType<typeof getColors>;
  accessibilityLabel?: string;
}

const ITEM_HEIGHT = 40;
const VISIBLE_ROWS = 5;
const SIDE_ROWS = (VISIBLE_ROWS - 1) / 2;

const WheelPicker: React.FC<WheelPickerProps> = ({
  values,
  value,
  onChange,
  suffix = '',
  themeColors,
  accessibilityLabel,
}) => {
  const scrollRef = useRef<ScrollView>(null);
  const initialIndex = Math.max(0, values.indexOf(value));
  const lastIndexRef = useRef(initialIndex);
  // 指で触るまでは値を変えない（開いた直後の位置合わせのスクロールで、いちばん上の値に変わらないように）
  const touchedRef = useRef(false);

  // 開いたときの位置に合わせる（Android は contentOffset が効かないことがあるので scrollTo でも合わせる）
  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: initialIndex * ITEM_HEIGHT, animated: false });
    }, 0);
    return () => clearTimeout(timer);
    // 開いたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外から value が変わったら（回している途中の自分の onChange は除く）その位置に合わせる
  const externalIndex = values.indexOf(value);
  useEffect(() => {
    if (externalIndex < 0 || externalIndex === lastIndexRef.current) return;
    lastIndexRef.current = externalIndex;
    scrollRef.current?.scrollTo({ y: externalIndex * ITEM_HEIGHT, animated: false });
  }, [externalIndex]);

  const indexFromEvent = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.y / ITEM_HEIGHT);
    return Math.min(values.length - 1, Math.max(0, index));
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!touchedRef.current) return;
    const index = indexFromEvent(event);
    if (index === lastIndexRef.current) return;
    lastIndexRef.current = index;
    onChange(values[index]);
  };

  const selectedIndex = Math.max(0, values.indexOf(value));

  const step = (delta: number) => {
    const index = Math.min(values.length - 1, Math.max(0, selectedIndex + delta));
    if (index === selectedIndex) return;
    lastIndexRef.current = index;
    onChange(values[index]);
    scrollRef.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: true });
  };

  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: `${value}${suffix}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      {/* 真ん中の選ばれている行の帯 */}
      <View
        pointerEvents="none"
        style={[styles.selectionBand, { backgroundColor: themeColors.primary + '14', borderColor: themeColors.primary + '40' }]}
      />
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        onScroll={handleScroll}
        onScrollBeginDrag={() => {
          touchedRef.current = true;
        }}
        scrollEventThrottle={16}
        nestedScrollEnabled
        contentOffset={Platform.OS === 'ios' ? { x: 0, y: initialIndex * ITEM_HEIGHT } : undefined}
        contentContainerStyle={styles.content}
      >
        {values.map((item, index) => {
          const distance = Math.abs(index - selectedIndex);
          const isSelected = distance === 0;
          return (
            <View key={item} style={styles.item}>
              <Text
                style={[
                  styles.itemText,
                  isSelected
                    ? [styles.itemTextSelected, { color: themeColors.text.primary }]
                    : [{ color: themeColors.text.secondary }, distance === 1 ? styles.itemNear : styles.itemFar],
                ]}
              >
                {item}
                {suffix}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    height: ITEM_HEIGHT * VISIBLE_ROWS,
    justifyContent: 'center',
  },
  selectionBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: ITEM_HEIGHT * SIDE_ROWS,
    height: ITEM_HEIGHT,
    borderRadius: spacing.borderRadius.medium,
    borderWidth: spacing.borderWidth,
  },
  content: {
    paddingVertical: ITEM_HEIGHT * SIDE_ROWS,
  },
  item: {
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  itemNear: {
    opacity: 0.7,
  },
  itemFar: {
    opacity: 0.35,
  },
  itemTextSelected: {
    fontSize: 20,
    fontFamily: fonts.family.bold,
  },
});

export default WheelPicker;
