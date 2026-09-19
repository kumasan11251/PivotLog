import { Keyboard, Platform } from 'react-native';

/**
 * keyboardDidHide が届かない場合に解決する保険のタイムアウト（ms）。
 * Androidは adjustResize 側で即時にレイアウトが確定するため短めにする。
 */
const KEYBOARD_HIDE_TIMEOUT_MS = Platform.OS === 'android' ? 150 : 400;

/**
 * キーボードを閉じ、非表示アニメーションの完了（keyboardDidHide）まで待つ。
 *
 * iOSでは、TextInputにフォーカスがある状態で Modal を開いてもキーボードが残るため、
 * 「Modalの開閉」と「キーボードの非表示」が同時に走ると KeyboardAvoidingView の
 * 余白計算が狂い、画面下部に空白が残る・レイアウトが崩れることがある。
 * Modal 表示やレイアウト変更を伴う処理の前に必ずこれを await してから進める。
 *
 * キーボードが表示されていなければ即座に解決する。
 */
export const dismissKeyboardAndWait = (): Promise<void> => {
  if (!Keyboard.isVisible()) {
    // 念のため閉じておく（フォーカスだけ残っているケースの保険）
    Keyboard.dismiss();
    return Promise.resolve();
  }

  return new Promise<void>(resolve => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = Keyboard.addListener('keyboardDidHide', () => finish());
    const finish = () => {
      if (settled) return;
      settled = true;
      subscription.remove();
      if (timer) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(finish, KEYBOARD_HIDE_TIMEOUT_MS);
    Keyboard.dismiss();
  });
};
