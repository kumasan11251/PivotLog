import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * アプリがバックグラウンドから前面に戻ったときに onResume を呼ぶフック
 *
 * ホーム・記録一覧・習慣の各タブはマウントされたままなので、OS にプロセスを残されたまま翌日に開くと
 * 前回の「今日」や記録が残る。それを計算し直すきっかけに使う。
 * 通知センターを下ろしただけ（iOS の inactive → active）では呼ばない。
 */
export const useAppResume = (onResume: () => void): void => {
  const onResumeRef = useRef(onResume);
  useEffect(() => {
    onResumeRef.current = onResume;
  }, [onResume]);

  useEffect(() => {
    // iOS は background → inactive → active と進むことがあるため、直前の状態ではなく印で覚える
    let wasInBackground = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        wasInBackground = true;
      } else if (next === 'active' && wasInBackground) {
        wasInBackground = false;
        onResumeRef.current();
      }
    });
    return () => subscription.remove();
  }, []);
};
