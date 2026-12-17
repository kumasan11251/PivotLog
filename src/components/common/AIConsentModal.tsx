import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Linking,
  ScrollView,
} from 'react-native';
import { useMemo } from 'react';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { LEGAL_URLS } from '../../constants/legal';

interface AIConsentModalProps {
  visible: boolean;
  onConsent: () => void;
  onCancel: () => void;
}

/**
 * AI機能の同意モーダル
 * Apple App Storeガイドライン対応：AIへのデータ送信前に明示的な同意を取得
 */
const AIConsentModal: React.FC<AIConsentModalProps> = ({
  visible,
  onConsent,
  onCancel,
}) => {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <AIConsentOverlay onConsent={onConsent} onCancel={onCancel} />
    </Modal>
  );
};

// 編集シート内ではネイティブ Modal を重ねずに同じ同意内容を表示する。
export const AIConsentOverlay = ({
  onConsent, onCancel, saving = false, wish = false,
}: Omit<AIConsentModalProps, 'visible'> & { saving?: boolean; wish?: boolean }) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  const handlePrivacyPolicy = () => {
    // プライバシーポリシーのURLを開く
    Linking.openURL(LEGAL_URLS.PRIVACY);
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.overlay]} accessibilityViewIsModal onAccessibilityEscape={onCancel}>
      <View style={[styles.container, { backgroundColor: themeColors.surface }]}>
        <ScrollView showsVerticalScrollIndicator={false}>
          {/* ヘッダー */}
          <View style={styles.header}>
            <Text style={[styles.title, { color: themeColors.text.primary }]}>
              AI機能の利用について
            </Text>
          </View>

          {/* 説明文 */}
          <View style={styles.content}>
            <Text style={[styles.description, { color: themeColors.text.primary }]}>
              同意は「次の一歩」の提案と、日記・週・月の振り返りに共通です。AI（Anthropic の Claude）に以下の情報を送信します。
            </Text>

            <View style={[styles.infoBox, { backgroundColor: `${themeColors.primary}10` }]}>
              <Text style={[styles.infoTitle, { color: themeColors.primary }]}>
                データの取り扱いについて
              </Text>
              <View style={styles.infoList}>
                <Text style={[styles.infoItem, { color: themeColors.text.primary }]}>
                  「次の一歩」の自動提案には、叶えたいことのタイトル、現在の年齢、目標年齢、直近の一歩（最大5件）を使います。
                </Text>
                <Text style={[styles.infoItem, { color: themeColors.text.primary }]}>
                  振り返りには、日記や習慣、週の目標と、年齢・目標寿命を使います。
                </Text>
                <Text style={[styles.infoItem, { color: themeColors.text.primary }]}>
                  AIの学習目的には使用されません。
                </Text>
                <Text style={[styles.infoItem, { color: themeColors.text.primary }]}>
                  生成された内容は参考情報であり、専門家のアドバイスではありません。
                </Text>
              </View>
            </View>

            <TouchableOpacity onPress={handlePrivacyPolicy} style={styles.privacyLink}>
              <Text style={[styles.privacyLinkText, { color: themeColors.primary }]}>
                プライバシーポリシーを確認
              </Text>
            </TouchableOpacity>
          </View>

          {/* ボタン */}
          <View style={[styles.buttons, wish && { flexDirection: 'column-reverse' }]}>
            <TouchableOpacity
              disabled={saving}
              accessibilityRole="button"
              onPress={onCancel}
              style={[styles.button, styles.cancelButton]}
            >
              <Text style={[styles.buttonText, { color: themeColors.text.secondary }]}>
                キャンセル
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={saving}
              accessibilityRole="button"
              onPress={onConsent}
              style={[styles.button, styles.consentButton, { backgroundColor: themeColors.primary }]}
            >
              <Text style={[styles.buttonText, { color: '#FFFFFF' }]}>
                {saving ? '保存中…' : wish ? '同意して提案を見る' : '同意して利用'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  container: {
    borderRadius: spacing.borderRadius.large,
    padding: spacing.xl,
    width: '100%',
    maxWidth: 360,
    maxHeight: '80%',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  headerIcon: {
    fontSize: 20,
    marginRight: spacing.sm,
  },
  title: {
    fontSize: fonts.size.title,
    fontFamily: fonts.family.bold,
    flex: 1,
    ...textBase,
  },
  content: {
    marginBottom: spacing.lg,
  },
  description: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 24,
    marginBottom: spacing.md,
    ...textBase,
  },
  infoBox: {
    borderRadius: spacing.borderRadius.medium,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  infoTitle: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    marginBottom: spacing.sm,
    ...textBase,
  },
  infoList: {
    gap: spacing.xs,
  },
  infoItem: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    lineHeight: 22,
    ...textBase,
  },
  privacyLink: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.xs,
  },
  privacyLinkText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textDecorationLine: 'underline',
    ...textBase,
  },
  buttons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.md,
  },
  button: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: spacing.borderRadius.medium,
    minWidth: 100,
  },
  cancelButton: {
    backgroundColor: 'transparent',
  },
  consentButton: {
    // backgroundColor is set dynamically
  },
  buttonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
    ...textBase,
  },
});

export default AIConsentModal;
