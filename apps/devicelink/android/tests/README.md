# Android checks

Run `./gradlew :app:testDebugUnitTest :app:assembleRelease` with JDK 21 and Android SDK 35.
Run `bash tests/location/run.sh`, `bash tests/manifest/check-source.sh`,
and `python3 tests/ui/check-settings.py`. Set AAPT to the Android build-tools
executable and run `bash tests/manifest/check.sh <release.apk>` to check the APK.
Robolectric covers settings, migration and network policy. Physical Android
network handover, Doze and audio require device verification.
