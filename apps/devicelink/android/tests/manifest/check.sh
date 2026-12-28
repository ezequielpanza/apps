#!/usr/bin/env bash
set -euo pipefail
: "${AAPT:?Set AAPT to the Android build-tools aapt executable}"
apk="${1:?Pass the release APK}"
manifest="$("$AAPT" dump xmltree "$apk" AndroidManifest.xml)"
for forbidden in BIND_NOTIFICATION_LISTENER_SERVICE NotificationListenerService MediaAccessService WRITE_SETTINGS READ_SMS RECEIVE_SMS BIND_ACCESSIBILITY_SERVICE AccessibilityService; do
  if grep -Fq "$forbidden" <<<"$manifest"; then
    echo "Forbidden manifest entry: $forbidden" >&2
    exit 1
  fi
done
permissions="$("$AAPT" dump permissions "$apk")"
for required in INTERNET ACCESS_NETWORK_STATE SET_ALARM MODIFY_AUDIO_SETTINGS; do
  grep -Fq "android.permission.$required" <<<"$permissions"
done
echo "Manifest checks passed"
