/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');

// version と runtimeVersion はここから常に同じ値を参照する。
// version を上げるときはこの定数だけを更新すれば OK（runtimeVersion も自動追随）。
// ※ version と runtimeVersion を意図的に分けたいケース（OTA で旧 native に新 JS を配信したい等）
// が出てきた場合は、このポリシーを見直すこと。
const APP_VERSION = '1.2.3';

// .envファイルを読み込む
const envPath = path.resolve(__dirname, '.env');
const env = {};

if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const [key, ...valueParts] = trimmed.split('=');
      if (key && valueParts.length > 0) {
        env[key.trim()] = valueParts.join('=').trim();
      }
    }
  });
}

module.exports = {
  expo: {
    name: 'PivotLog',
    slug: 'pivot-log',
    scheme: 'pivotlog',
    version: APP_VERSION,
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'automatic',
    newArchEnabled: true,
    ios: {
      supportsTablet: false,
      bundleIdentifier: 'com.kumasan11251.pivotlog',
      buildNumber: '1',
      googleServicesFile: './GoogleService-Info.plist',
      usesAppleSignIn: true,
      appleTeamId: '4823HQK9AB',
      // src/constants/legal.ts の LEGAL_URLS.PRIVACY と同期すること
      privacyUrl: 'https://pivotlog.app/privacy',
      entitlements: {
        'com.apple.security.application-groups': [
          'group.com.kumasan11251.pivotlog.expowidgets',
        ],
        // usesAppleSignIn は expo-apple-authentication が無いと付かないので直接書く
        'com.apple.developer.applesignin': ['Default'],
      },
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyCollectedDataTypes: [],
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
            NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
            NSPrivacyAccessedAPITypeReasons: ['CA92.1', '1C8F.1', 'C56D.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
            NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
            NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'],
          },
        ],
      },
      infoPlist: {
        CFBundleDevelopmentRegion: 'ja',
        CFBundleLocalizations: ['ja', 'en'],
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    android: {
      versionCode: 74,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#8B9D83',
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
      package: 'com.kumasan11251.pivotlog',
      googleServicesFile: './google-services.json',
      permissions: ['com.android.vending.BILLING'],
      // 広告 ID は使わない（Play の広告 ID 申告を「なし」にしている）
      blockedPermissions: ['com.google.android.gms.permission.AD_ID'],
    },
    web: {
      favicon: './assets/favicon.png',
    },
    locales: {
      ja: './locales/ja.json',
      en: './locales/en.json',
    },
    plugins: [
      ['expo-localization', { supportedLocales: ['ja', 'en'] }],
      'expo-font',
      [
        '@react-native-firebase/app',
        {
          // v26.1 から Firebase を SPM で入れるのが既定になった。GoogleSignIn など CocoaPods 側の
          // Google 系ライブラリと二重に入らないよう、これまでどおり CocoaPods で入れる
          ios: { disableSPM: true },
        },
      ],
      // クラッシュとアプリ内のエラーを Firebase Crashlytics に送る（設定は firebase.json の react-native）。
      // iOS の dSYM アップロードは pod install が足す「[CP-User] [RNFB] Crashlytics Configuration」ビルドフェーズ
      '@react-native-firebase/crashlytics',
      [
        '@react-native-google-signin/google-signin',
        {
          iosUrlScheme: 'com.googleusercontent.apps.882479887406-e4u4v0e8e63lepdlgcc5oqa0jcc7sh7v',
        },
      ],
      [
        'expo-build-properties',
        {
          ios: {
            useFrameworks: 'static',
            deploymentTarget: '15.1',
          },
        },
      ],
      [
        // 日記の「今日の1枚」。ライブラリからの選択は PHPicker / Photo Picker なので写真全体の許可は求めない（カメラだけ許可を求める）
        'expo-image-picker',
        {
          photosPermission: '日記の「今日の1枚」や、叶えたいことの表紙の写真を選ぶために、写真ライブラリを使います。',
          cameraPermission: '日記の「今日の1枚」や、叶えたいことの表紙の写真を撮るために、カメラを使います。',
          microphonePermission: false,
        },
      ],
      '@bacons/apple-targets',
      './plugins/withAndroidWidget',
      './plugins/withNativeFixes',
      [
        'expo-notifications',
        {
          sounds: [],
        },
      ],
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          imageWidth: 200,
          resizeMode: 'contain',
          backgroundColor: '#F5F5F5',
          dark: {
            backgroundColor: '#121212',
          },
        },
      ],
    ],
    extra: {
      // Gemini の API キーはアプリに入れない（配布物から抜き取られるため）。AI は常に Cloud Functions 経由
      revenueCatApiKeyIos: env.REVENUECAT_API_KEY_IOS || process.env.REVENUECAT_API_KEY_IOS || '',
      revenueCatApiKeyAndroid: env.REVENUECAT_API_KEY_ANDROID || process.env.REVENUECAT_API_KEY_ANDROID || '',
      // 開発時だけ: FUNCTIONS_EMULATOR_HOST=localhost を付けて Metro を起動すると、ローカルの Functions エミュレーターにつなぐ（src/services/firebase/functions.ts）
      functionsEmulatorHost: process.env.FUNCTIONS_EMULATOR_HOST || '',
      eas: {
        projectId: '41c32323-fec2-4cb3-bed7-afd879da5ea4',
      },
    },
    runtimeVersion: APP_VERSION,
    updates: {
      url: 'https://u.expo.dev/41c32323-fec2-4cb3-bed7-afd879da5ea4',
    },
  },
};
