#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
if grep -RInE 'NotificationListenerService|BIND_NOTIFICATION_LISTENER_SERVICE|MediaAccessService|MediaSessionManager|MediaController|AccessibilityService|WRITE_SETTINGS|READ_SMS|RECEIVE_SMS|dispatchMediaKeyEvent' "$root/app/src"; then
  echo "Forbidden access in application source" >&2
  exit 1
fi
echo "Source checks passed"
