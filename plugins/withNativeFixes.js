/**
 * ios/・android/ に手作業で入れていた設定を prebuild で再現する config plugin。
 * `npx expo prebuild --clean` で消えないように、ここに集めておく。
 */
const {
  withInfoPlist,
  withPodfile,
  withXcodeProject,
  withAndroidManifest,
  withGradleProperties,
} = require("@expo/config-plugins");
const { mergeContents } = require("@expo/config-plugins/build/utils/generateCode");

const IOS_DEPLOYMENT_TARGET = "15.1";

// iOS: 本体とウィジェットのバージョンを pbxproj の値で揃える。
// Info.plist に直書きすると、pbxproj だけ上げたときにウィジェットとずれて Apple の検証で弾かれる（2026-06）
const withVersionFromBuildSettings = (config) => {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.CFBundleShortVersionString = "$(MARKETING_VERSION)";
    cfg.modResults.CFBundleVersion = "$(CURRENT_PROJECT_VERSION)";
    cfg.modResults.LSMinimumSystemVersion = IOS_DEPLOYMENT_TARGET;
    return cfg;
  });
  return withXcodeProject(config, (cfg) => {
    const buildNumber = String(cfg.ios?.buildNumber ?? "1");
    const configurations = cfg.modResults.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configurations)) {
      const settings = configurations[key]?.buildSettings;
      if (settings?.PRODUCT_BUNDLE_IDENTIFIER) {
        settings.CURRENT_PROJECT_VERSION = buildNumber;
        settings.MARKETING_VERSION = cfg.version;
      }
    }
    return cfg;
  });
};

// iOS: Podfile の post_install に Xcode 26/27 対策を足す
const withPodfileFixes = (config) =>
  withPodfile(config, (cfg) => {
    cfg.modResults.contents = mergeContents({
      tag: "pivotlog-pod-fixes",
      src: cfg.modResults.contents,
      newSrc: [
        "    # Fix fmt consteval error with Xcode 26 (facebook/react-native#55601)",
        "    # Xcode 27 は deployment target 15.0 未満の Pod をエラーにするため、古い Pod の",
        "    # IPHONEOS_DEPLOYMENT_TARGET をアプリの最低バージョンまで引き上げる",
        `    min_ios = podfile_properties['ios.deploymentTarget'] || '${IOS_DEPLOYMENT_TARGET}'`,
        "    installer.pods_project.targets.each do |target|",
        "      target.build_configurations.each do |config|",
        "        if target.name == 'fmt'",
        "          config.build_settings['CLANG_CXX_LANGUAGE_STANDARD'] = 'c++17'",
        "        end",
        "        current = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']",
        "        if current && Gem::Version.new(current) < Gem::Version.new(min_ios)",
        "          config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios",
        "        end",
        "      end",
        "    end",
      ].join("\n"),
      anchor: /:ccache_enabled => ccache_enabled\?\(podfile_properties\),/,
      offset: 2,
      comment: "#",
    }).contents;
    return cfg;
  });

// Android: 広告 ID を Firebase Analytics に集めさせない（AD_ID 権限は app.config.js の blockedPermissions で外す）
const withNoAdIdCollection = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    const app = manifest.application[0];
    app["meta-data"] = (app["meta-data"] ?? []).filter(
      (m) => m.$["android:name"] !== "google_analytics_adid_collection_enabled"
    );
    app["meta-data"].unshift({
      $: {
        "android:name": "google_analytics_adid_collection_enabled",
        "android:value": "false",
        "tools:replace": "android:value",
      },
    });
    return cfg;
  });

// Android: 写真はライブラリからも選べるので、カメラの無い端末も配信対象に残す
// （CAMERA 権限だけだと、カメラ必須のアプリとして扱われる）
const withOptionalCamera = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const name = "android.hardware.camera";
    manifest["uses-feature"] = [
      ...(manifest["uses-feature"] ?? []).filter((f) => f.$["android:name"] !== name),
      { $: { "android:name": name, "android:required": "false" } },
    ];
    return cfg;
  });

// Android: ローカルビルドで Gradle がメモリ不足にならないように
const withGradleMemory = (config) =>
  withGradleProperties(config, (cfg) => {
    const item = cfg.modResults.find((p) => p.type === "property" && p.key === "org.gradle.jvmargs");
    const value = "-Xmx4096m -XX:MaxMetaspaceSize=1024m";
    if (item) item.value = value;
    else cfg.modResults.push({ type: "property", key: "org.gradle.jvmargs", value });
    return cfg;
  });

module.exports = (config) => {
  config = withVersionFromBuildSettings(config);
  config = withPodfileFixes(config);
  config = withNoAdIdCollection(config);
  config = withOptionalCamera(config);
  config = withGradleMemory(config);
  return config;
};
