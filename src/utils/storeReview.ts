import { Linking, Platform } from 'react-native';
import { STORE_REVIEW_URLS } from '../constants/store';

/**
 * ストアの評価・レビュー書き込みページを開く。
 * まずストアアプリのスキームを試し、開けなければ https のストアページへ倒す。
 * @returns 何らかのURLを開けたら true
 */
export const openStoreReviewPage = async (): Promise<boolean> => {
  const [primary, fallback] =
    Platform.OS === 'ios'
      ? [STORE_REVIEW_URLS.IOS, STORE_REVIEW_URLS.IOS_FALLBACK]
      : [STORE_REVIEW_URLS.ANDROID, STORE_REVIEW_URLS.ANDROID_FALLBACK];

  for (const url of [primary, fallback]) {
    try {
      await Linking.openURL(url);
      return true;
    } catch (error) {
      console.warn('[StoreReview] ストアページを開けませんでした:', url, error);
    }
  }
  return false;
};
