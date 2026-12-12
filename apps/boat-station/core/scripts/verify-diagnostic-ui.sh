#!/usr/bin/env bash
set -euo pipefail
adb install apps/boat-station/core/app/build/outputs/apk/release/app-release.apk
adb install apps/boat-station/core/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w -e class com.boatstation.app.BoatStationDiagnosticTest#visibleDiagnosticUiRespondsToMenuResizeAndCollapseTouches com.boatstation.app.test/androidx.test.runner.AndroidJUnitRunner | tee "$RUNNER_TEMP/diagnostic-ui-test.log"
grep -Fq 'OK (1 test)' "$RUNNER_TEMP/diagnostic-ui-test.log"
