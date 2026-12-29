# DeviceLink 0.3.32

- Android release build and Robolectric tests cover the settings entry point, shared stop threshold, manual and automatic trips, rearming, migration and existing regressions.
- MCP command handling is tested with synthetic settings and local consent. Existing Sites and Worker interfaces are unchanged.
- Original package, signing certificate and permissions are retained. No signing secrets are included in source.
- Physical GPS, screen-off behavior, Doze and battery usage remain unverified. No S24 or real trip was accessed.
