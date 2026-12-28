# DeviceLink 0.3.31 verification

- Android release build and Robolectric tests exercise automatic start/stop, gaps, jitter/invalid accuracy, manual interruption, disarming, local consent, migration from the 0.3.30 database, and history navigation.
- Isolated workerd/SQLite and MCP event tests cover existing WSS, authentication, isolation, ACK, deduplication and settings validation. New settings are additive. Existing Worker and transport are unchanged.
- No physical device or real identity was used. Screen-off behavior, Doze, actual GPS accuracy, battery consumption, and Android background start restrictions need physical validation. No settings or route on the S24 were changed.
- Release APK preserves the original package and certificate, versionCode 31. Signing material is excluded from source.
