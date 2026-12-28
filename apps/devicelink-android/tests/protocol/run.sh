#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
classes="$(mktemp -d)"
trap 'rm -rf "$classes"' EXIT
source="$root/app/src/main/java/com/chezteam/devicelink"
javac -d "$classes" "$source/DeviceHttp.java" "$source/NetworkPolicy.java" "$source/BeatEstimate.java" \
  "$root/tests/network/NetworkPolicyTest.java" "$root/tests/protocol/BeatTransportTest.java" "$root/tests/protocol/BeatEstimateTest.java"
java -cp "$classes" com.chezteam.devicelink.NetworkPolicyTest
java -cp "$classes" com.chezteam.devicelink.BeatTransportTest
java -cp "$classes" com.chezteam.devicelink.BeatEstimateTest
