#!/usr/bin/env bash
# iOS 提出前チェック
#
# 2026-09 に Xcode 27 でビルドした 1.0.7〜1.0.9(1) が iOS 27 端末で起動直後に終了した
# （UIScene 必須化。クラッシュログにも GA4 にも残らない）。同じことを提出前に止めるためのチェック。
#
#   1. ipa の中身: ビルドした Xcode（DTXcode）・本体/ウィジェットのバージョン一致・APIキー埋め込み
#   2. シミュレーター起動: 同じ Xcode で作った Release のシミュレーター用ビルドを、
#      入っている iOS のうち「最新」と「最古」で起動し、15秒後も生きているか確認する
#
# 使い方:
#   scripts/ios-preflight.sh <ipa>                 # シミュレーター用ビルドも作ってから確認（数分〜10分）
#   scripts/ios-preflight.sh <ipa> --skip-build    # 前回作ったシミュレーター用ビルドを使う
#   scripts/ios-preflight.sh <ipa> --skip-sim      # ipa の中身だけ確認
#
# 環境変数:
#   PREFLIGHT_XCODE_MAJOR  提出に使ってよい Xcode のメジャー番号（既定 26）。Expo を SDK 57+ にして
#                          scene 対応したら 27 に上げる
#   DEVELOPER_DIR          シミュレーター用ビルドに使う Xcode（既定 /Applications/Xcode-26.app/Contents/Developer）
#   PREFLIGHT_RUNTIMES     起動確認する iOS をスペース区切りで指定（例: "26.0 27.0"）。未指定なら最新と最古

set -uo pipefail

BUNDLE_ID="com.kumasan11251.pivotlog"
XCODE_MAJOR="${PREFLIGHT_XCODE_MAJOR:-26}"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode-26.app/Contents/Developer}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SIM_DERIVED="${PREFLIGHT_SIM_DERIVED:-$ROOT/ios/build/sim-preflight}"
SIM_APP="$SIM_DERIVED/Build/Products/Release-iphonesimulator/PivotLog.app"
LAUNCH_WAIT=15

IPA=""
SKIP_BUILD=0
SKIP_SIM=0
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --skip-sim) SKIP_SIM=1 ;;
    -*) echo "不明なオプション: $arg" >&2; exit 2 ;;
    *) IPA="$arg" ;;
  esac
done
if [[ -z "$IPA" || ! -f "$IPA" ]]; then
  sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
fi

FAILS=0
ok()   { echo "  ✅ $*"; }
fail() { echo "  ❌ $*"; FAILS=$((FAILS + 1)); }
plist() { plutil -extract "$2" raw "$1/Info.plist" 2>/dev/null || echo "?"; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------------------
echo "▶ 1. ipa の中身"
unzip -q "$IPA" -d "$WORK"
APP="$(ls -d "$WORK"/Payload/*.app | head -1)"
IPA_XCODE="$(plist "$APP" DTXcode)"
IPA_VERSION="$(plist "$APP" CFBundleShortVersionString)"
IPA_BUILD="$(plist "$APP" CFBundleVersion)"
echo "  バージョン $IPA_VERSION ($IPA_BUILD) / Xcode $IPA_XCODE / SDK iOS $(plist "$APP" DTPlatformVersion) / 最低 iOS $(plist "$APP" MinimumOSVersion)"

for bundle in "$APP" "$APP"/PlugIns/*.appex; do
  [[ -d "$bundle" ]] || continue
  name="$(basename "$bundle")"
  x="$(plist "$bundle" DTXcode)"
  if [[ "${x:0:2}" == "$XCODE_MAJOR" ]]; then
    ok "$name: Xcode $x でビルド"
  else
    fail "$name: Xcode $x でビルドされている（Xcode $XCODE_MAJOR.x のみ可。DEVELOPER_DIR を確認）"
  fi
  if [[ "$bundle" != "$APP" ]]; then
    v="$(plist "$bundle" CFBundleShortVersionString)"; b="$(plist "$bundle" CFBundleVersion)"
    if [[ "$v" == "$IPA_VERSION" && "$b" == "$IPA_BUILD" ]]; then
      ok "$name: バージョンが本体と一致"
    else
      fail "$name: バージョン $v ($b) が本体 $IPA_VERSION ($IPA_BUILD) と違う"
    fi
  fi
done

APP_CONFIG="$APP/EXConstants.bundle/app.config"
extra_len() {
  python3 -c "import json,sys;print(len(str(json.load(open(sys.argv[1])).get('extra',{}).get(sys.argv[2]) or '')))" "$APP_CONFIG" "$1" 2>/dev/null || echo 0
}
len="$(extra_len revenueCatApiKeyIos)"
if [[ "$len" -gt 0 ]]; then ok "revenueCatApiKeyIos が埋め込まれている（${len}文字）"; else fail "revenueCatApiKeyIos が空（.env が反映されていない）"; fi
# Gemini のキーはアプリに入れない（AI は Cloud Functions 経由。2026-10 に配布物からの流出で不正利用された）
len="$(extra_len geminiApiKey)"
if [[ "$len" -eq 0 ]]; then ok "geminiApiKey が含まれていない"; else fail "geminiApiKey が埋め込まれている（${len}文字）"; fi

# ---------------------------------------------------------------------------
if [[ "$SKIP_SIM" == 1 ]]; then
  echo "▶ 2. シミュレーター起動確認はスキップ（--skip-sim）"
else
  echo "▶ 2. シミュレーターでの起動確認"
  SIM_BUILD_FAILED=0
  if [[ "$SKIP_BUILD" == 0 ]]; then
    echo "  シミュレーター用 Release ビルドを作成中（${DEVELOPER_DIR}）… ログ: $SIM_DERIVED.log"
    if ! xcodebuild -workspace "$ROOT/ios/PivotLog.xcworkspace" -scheme PivotLog -configuration Release \
        -sdk iphonesimulator -destination "generic/platform=iOS Simulator" \
        -derivedDataPath "$SIM_DERIVED" CODE_SIGNING_ALLOWED=NO build > "$SIM_DERIVED.log" 2>&1; then
      fail "シミュレーター用ビルドに失敗（$SIM_DERIVED.log の末尾を確認）"
      SIM_BUILD_FAILED=1
    fi
  fi

  # ビルドに失敗しても途中までの .app が残るので、それで起動確認に進まない
  if [[ "$SIM_BUILD_FAILED" == 1 ]]; then
    :
  elif [[ ! -d "$SIM_APP" ]]; then
    fail "シミュレーター用ビルドが無い: $SIM_APP"
  else
    SIM_XCODE="$(plist "$SIM_APP" DTXcode)"
    if [[ "$SIM_XCODE" == "$IPA_XCODE" ]]; then
      ok "シミュレーター用ビルドも Xcode ${SIM_XCODE}（ipa と同じ）"
    else
      fail "シミュレーター用ビルドは Xcode ${SIM_XCODE}、ipa は ${IPA_XCODE}。同じ Xcode で作り直す（--skip-build を外す）"
    fi

    # 確認する iOS: 指定が無ければ、入っている iOS ランタイムの最新と最古
    if [[ -n "${PREFLIGHT_RUNTIMES:-}" ]]; then
      RUNTIMES="$PREFLIGHT_RUNTIMES"
    else
      ALL="$(xcrun simctl list runtimes available | sed -n 's/^iOS \([0-9.]*\) .*/\1/p' | sort -t. -k1,1n -k2,2n)"
      RUNTIMES="$(echo "$ALL" | tail -1) $(echo "$ALL" | head -1)"
      RUNTIMES="$(echo $RUNTIMES | tr ' ' '\n' | awk '!seen[$0]++' | tr '\n' ' ')"
    fi

    for rt in $RUNTIMES; do
      udid="$(xcrun simctl list devices available "iOS $rt" | sed -n 's/^ *iPhone[^(]*(\([0-9A-F-]\{36\}\)).*/\1/p' | head -1)"
      if [[ -z "$udid" ]]; then fail "iOS $rt の iPhone シミュレーターが見つからない"; continue; fi
      was_booted=0
      xcrun simctl list devices | grep -q "$udid) (Booted)" && was_booted=1
      [[ "$was_booted" == 0 ]] && xcrun simctl boot "$udid" >/dev/null 2>&1
      xcrun simctl bootstatus "$udid" >/dev/null 2>&1

      xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
      # 前に入っていたビルド（開発ビルドなど）を起動して合格にしないよう、消してから入れる
      xcrun simctl uninstall "$udid" "$BUNDLE_ID" >/dev/null 2>&1
      if ! install_out="$(xcrun simctl install "$udid" "$SIM_APP" 2>&1)"; then
        fail "iOS $rt: インストールできない（$(echo "$install_out" | grep -m1 -iE 'error|missing' | sed 's/^[[:space:]]*//')）"
        [[ "$was_booted" == 0 ]] && xcrun simctl shutdown "$udid" >/dev/null 2>&1
        continue
      fi
      since="$(date '+%Y-%m-%d %H:%M:%S')"
      launch_out="$(xcrun simctl launch "$udid" "$BUNDLE_ID" 2>&1)"
      sleep "$LAUNCH_WAIT"

      # シミュレーターのアプリは Mac 上のプロセスなので、launch が返した PID がまだ居るかで判定する
      pid="$(echo "$launch_out" | sed -n "s/^$BUNDLE_ID: \([0-9]*\)$/\1/p")"
      alive=0
      [[ -n "$pid" ]] && ps -p "$pid" >/dev/null 2>&1 && alive=1
      # log 自身（検索条件の文字列を含む）は除く
      logs="$(xcrun simctl spawn "$udid" log show --style compact --start "$since" \
        --predicate 'process != "log" AND (eventMessage CONTAINS[c] "failed to launch" OR (process == "PivotLog" AND messageType == fault))' \
        2>/dev/null | grep -v '^Timestamp')"
      fatal="$(echo "$logs" | grep -iE 'failed to launch|life ?cycle is required' | head -3)"
      # 「まもなく必須」などの予告は止めずに見せる（次の iOS で起動できなくなる前触れ）
      warns="$(echo "$logs" | grep -v '^$' | grep -viE 'failed to launch|life ?cycle is required' | sed 's/^.*\] //' | sort -u | head -3)"

      if [[ "$alive" == 1 && -z "$fatal" ]]; then
        ok "iOS $rt: 起動して ${LAUNCH_WAIT}秒後も動いている"
      else
        fail "iOS $rt: 起動できていない（${launch_out}）"
        [[ -n "$fatal" ]] && echo "$fatal" | sed 's/^/       /'
      fi
      [[ -n "$warns" ]] && echo "$warns" | sed 's/^/     ⚠️  /'
      xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
      [[ "$was_booted" == 0 ]] && xcrun simctl shutdown "$udid" >/dev/null 2>&1
    done
  fi
fi

# ---------------------------------------------------------------------------
echo
if [[ "$FAILS" -eq 0 ]]; then
  echo "✅ 提出前チェック OK（$IPA_VERSION ($IPA_BUILD)）"
else
  echo "❌ 提出前チェックで ${FAILS} 件の問題。アップロードしないでください"
  exit 1
fi
