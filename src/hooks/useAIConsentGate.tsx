import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { translate as t } from '../i18n';
import AIConsentModal from '../components/common/AIConsentModal';
import { CURRENT_CONSENT_VERSION } from '../types/aiConsent';
import { loadAIConsent, recordAIConsent } from '../utils/storage';

/**
 * AIに送る前に同意を確かめ、まだなら（内容が新しくなったときも）その場で同意画面を出す。
 * 同意できたら、押した操作をそのまま続ける。
 *
 * scope: いま見ている対象（週・月のキー）。確かめている間に変わったら、前の対象の操作は続けない
 */
export const useAIConsentGate = (scope: string) => {
  const [visible, setVisible] = useState(false);
  const [isCheckingConsent, setIsCheckingConsent] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const requestRef = useRef(0);
  const savingRef = useRef(false);

  useEffect(() => () => {
    // 対象が変わった・画面を閉じた: 進行中の確認を無効にする
    requestRef.current++;
    pendingActionRef.current = null;
    setIsCheckingConsent(false);
    setVisible(false);
  }, [scope]);

  const requestConsent = useCallback(async (action: () => void): Promise<void> => {
    const request = ++requestRef.current;
    setIsCheckingConsent(true);
    try {
      const consent = await loadAIConsent();
      if (request !== requestRef.current) return;
      if (consent?.hasConsented && consent.version >= CURRENT_CONSENT_VERSION) {
        action();
        return;
      }
      pendingActionRef.current = action;
      setVisible(true);
    } catch {
      // 同意の状態はサーバーで確かめるので、通信できないと分からない（同意済みの人に聞き直さない）
      if (request === requestRef.current) {
        Alert.alert(t('consentCheckFailed'), t('noteNetwork'));
      }
    } finally {
      if (request === requestRef.current) setIsCheckingConsent(false);
    }
  }, []);

  const handleCancel = useCallback(() => {
    if (savingRef.current) return;
    pendingActionRef.current = null;
    setVisible(false);
  }, []);

  const handleConsent = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    const request = requestRef.current;
    try {
      await recordAIConsent();
      if (request !== requestRef.current) return;
      const action = pendingActionRef.current;
      pendingActionRef.current = null;
      setVisible(false);
      action?.();
    } catch {
      Alert.alert(t('consentSaveFailed'), t('noteNetwork'));
    } finally {
      savingRef.current = false;
    }
  }, []);

  const consentModal = (
    <AIConsentModal visible={visible} onConsent={() => void handleConsent()} onCancel={handleCancel} />
  );

  return { requestConsent, isCheckingConsent, consentModal };
};
