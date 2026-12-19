/**
 * WheelPicker - 指で回して数字を選ぶホイール（iOS の日付ピッカーのような見た目）
 *
 * ネイティブのライブラリを足さずに、ScrollView の吸い付きスクロールで作っている。
 * 滑らかに回すための決まりごと:
 * - 行の大きさ・濃さはスクロール位置からネイティブ側で動かす（回している間に行を描き直さない）
 * - contentOffset は開いたときの値から変えない（変えると iOS はその位置へ飛び、回転が止まる）
 * - onChange は回している途中も呼ぶが、間引く（親の画面を1行ごとに描き直さない）
 * value が外から変わったとき（月を変えて日が丸められた など）は、その位置に合わせる。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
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

/** 回している途中に onChange を呼ぶ間隔（ミリ秒） */
const CHANGE_INTERVAL_MS = 100;
const SELECTED_FONT_SIZE = 20;
const SIDE_SCALE = fonts.size.body / SELECTED_FONT_SIZE;

/** 1行。真ん中からの距離で大きさと濃さが変わる */
const WheelItem = React.memo<{
  label: string;
  index: number;
  scrollY: Animated.Value;
  color: string;
}>(({ label, index, scrollY, color }) => {
  const animatedStyle = useMemo(() => {
    const inputRange = [-2, -1, 0, 1, 2].map((row) => (index + row) * ITEM_HEIGHT);
    return {
      opacity: scrollY.interpolate({
        inputRange,
        outputRange: [0.3, 0.6, 1, 0.6, 0.3],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: scrollY.interpolate({
            inputRange,
            outputRange: [SIDE_SCALE, SIDE_SCALE, 1, SIDE_SCALE, SIDE_SCALE],
            extrapolate: 'clamp',
          }),
        },
      ],
    };
  }, [index, scrollY]);

  return (
    <View style={styles.item}>
      <Animated.Text style={[styles.itemText, { color }, animatedStyle]}>{label}</Animated.Text>
    </View>
  );
});
WheelItem.displayName = 'WheelItem';

const WheelPicker: React.FC<WheelPickerProps> = ({
  values,
  value,
  onChange,
  suffix = '',
  themeColors,
  accessibilityLabel,
}) => {
  const scrollRef = useRef<ScrollView>(null);
  // 開いたときの位置。描き直しても変えない
  const [initialOffset] = useState(() => ({ x: 0, y: Math.max(0, values.indexOf(value)) * ITEM_HEIGHT }));
  const [scrollY] = useState(() => new Animated.Value(initialOffset.y));
  /** いま真ん中にある行 */
  const currentIndexRef = useRef(initialOffset.y / ITEM_HEIGHT);
  /** 最後に onChange で伝えた値（自分が伝えた値が戻ってきただけなら、位置を合わせ直さない） */
  const reportedValueRef = useRef(value);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 指で触るまでは値を変えない（開いた直後の位置合わせのスクロールで、いちばん上の値に変わらないように）
  const touchedRef = useRef(false);

  const latestRef = useRef({ values, onChange });
  useEffect(() => {
    latestRef.current = { values, onChange };
  });

  /** いま真ん中にある値を伝える */
  const report = useCallback(() => {
    if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
    reportTimerRef.current = null;
    const latest = latestRef.current;
    const next = latest.values[Math.min(latest.values.length - 1, currentIndexRef.current)];
    if (next === undefined || next === reportedValueRef.current) return;
    reportedValueRef.current = next;
    latest.onChange(next);
  }, []);

  // 開いたときの位置に合わせる（Android は contentOffset が効かないことがあるので scrollTo でも合わせる）
  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: initialOffset.y, animated: false });
    }, 0);
    return () => {
      clearTimeout(timer);
      if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
    };
  }, [initialOffset]);

  // 外から value が変わったら（回している途中の自分の onChange は除く）その位置に合わせる
  const externalIndex = values.indexOf(value);
  useEffect(() => {
    if (externalIndex < 0 || value === reportedValueRef.current) return;
    if (reportTimerRef.current) clearTimeout(reportTimerRef.current);
    reportTimerRef.current = null;
    reportedValueRef.current = value;
    currentIndexRef.current = externalIndex;
    scrollRef.current?.scrollTo({ y: externalIndex * ITEM_HEIGHT, animated: false });
  }, [externalIndex, value]);

  const handleScroll = useMemo(
    () =>
      // ref を読むのはスクロールしたとき（listener の中）だけで、描画中には読まない
      // eslint-disable-next-line react-hooks/refs
      Animated.event<NativeScrollEvent>([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: true,
        listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
          if (!touchedRef.current) return;
          const lastIndex = latestRef.current.values.length - 1;
          const index = Math.min(
            lastIndex,
            Math.max(0, Math.round(event.nativeEvent.contentOffset.y / ITEM_HEIGHT))
          );
          if (index === currentIndexRef.current) return;
          currentIndexRef.current = index;
          if (!reportTimerRef.current) reportTimerRef.current = setTimeout(report, CHANGE_INTERVAL_MS);
        },
      }),
    [report, scrollY]
  );

  const step = (delta: number) => {
    const index = Math.min(values.length - 1, Math.max(0, currentIndexRef.current + delta));
    if (index === currentIndexRef.current) return;
    currentIndexRef.current = index;
    scrollRef.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: false });
    report();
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
      <Animated.ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        onScroll={handleScroll}
        onScrollBeginDrag={() => {
          touchedRef.current = true;
        }}
        onMomentumScrollEnd={report}
        scrollEventThrottle={1}
        nestedScrollEnabled
        contentOffset={Platform.OS === 'ios' ? initialOffset : undefined}
        contentContainerStyle={styles.content}
      >
        {values.map((item, index) => (
          <WheelItem
            key={item}
            label={`${item}${suffix}`}
            index={index}
            scrollY={scrollY}
            color={themeColors.text.primary}
          />
        ))}
      </Animated.ScrollView>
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
    fontSize: SELECTED_FONT_SIZE,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default WheelPicker;
