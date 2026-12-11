#!/usr/bin/env bash
set -euo pipefail

BASE_APK="$(find "$RUNNER_TEMP/baseline" -type f -name '*.apk' -print -quit)"
if [[ -z "$BASE_APK" ]]; then
  echo "No se encontró la APK base en $RUNNER_TEMP/baseline" >&2
  exit 1
fi

AAPT="$ANDROID_HOME/build-tools/35.0.0/aapt"
"$AAPT" dump badging "$BASE_APK" | grep -F "package: name='com.boatstation.app' versionCode='11226' versionName='1.2.234'"

adb install "$BASE_APK"
adb install apps/boat-station/core/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

adb shell am instrument -w -e class com.boatstation.app.BoatStationStartupTest#seedUpgradeFixture com.boatstation.app.test/androidx.test.runner.AndroidJUnitRunner | tee "$RUNNER_TEMP/seed-test.log"
grep -Fq 'OK (1 test)' "$RUNNER_TEMP/seed-test.log"

adb install -r apps/boat-station/core/app/build/outputs/apk/release/app-release.apk

adb shell am instrument -w -e class com.boatstation.app.BoatStationStartupTest#verifyUpgradeFixtureSurvivesUpdate,com.boatstation.app.BoatStationStartupTest#updatedAppMenuAndModulesAreReady,com.boatstation.app.BoatStationStartupTest#mountedModuleCollapsesAndFreshSampleReplacesCachedReading com.boatstation.app.test/androidx.test.runner.AndroidJUnitRunner | tee "$RUNNER_TEMP/update-test.log"
grep -Fq 'OK (3 tests)' "$RUNNER_TEMP/update-test.log"
