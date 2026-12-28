# Verification 0.3.30

- Release build and Android Robolectric unit suite passed. 29 tests, zero failures, one optional screenshot test skipped.
- Isolated workerd/SQLite tests cover authenticated WSS, ownership isolation, durable ACK, duplicate handling, reconnect, legacy HTTP, typed settings and route retention. MCP event tests passed.
- Local Android tests cover route sampling and persistence, remote settings validation and direct Android control navigation. No physical device was used.
- Production Site and existing socket-owner deployment status must be checked separately. Device sleep, GPS accuracy, real battery use and actual ChatGPT event receipt require physical/platform verification.
