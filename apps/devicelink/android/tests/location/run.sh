#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
classes="$(mktemp -d)"
trap 'rm -rf "$classes"' EXIT
javac -d "$classes" "$root/app/src/main/java/com/chezteam/devicelink/LocationSampling.java" "$root/tests/location/LocationSamplingTest.java"
java -cp "$classes" com.chezteam.devicelink.LocationSamplingTest
