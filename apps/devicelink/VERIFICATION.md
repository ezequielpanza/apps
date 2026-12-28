# Verificación 0.3.26

- Compilación Android release, Gradle testDebugUnitTest (9 pruebas), comprobación del manifest efectivo y firma APK v2.
- Paquete `com.chezteam.devicelink`, versionCode 26, certificado SHA-256 `59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd`.
- Pruebas locales de selección de intervalos, política de red, transporte, GPS y ciclo de vida. Simulación de 100 ciclos de foco y 216 operaciones de inicio y parada.
- Integración workerd con SQLite y dos Workers sobre el mismo namespace. Se verificaron autenticación, aislamiento, revocación, HTTP, entrega, ACK, resultados y reconexión.
- MCP real, identidad sintética descartable. HTTP, apertura WSS, Ping/Pong, entrega, ACK, resultado y reconexión aprobados por ambos endpoints. Latencia de entrega sintética medida en servidor, sin Android, 406 ms canónico y 499 ms anterior. Estas cifras no miden latencia de reproducción ni suspensión del teléfono.
- Se preserva el Worker anterior como propietario del namespace existente. La cola y los resultados siguen en la misma base del Site. No se migró ni eliminó almacenamiento.
- No se probó instalación, reproducción, conectividad física, consumo de batería ni suspensión Doze en el S24. Tampoco se midió el tráfico de red real del teléfono. Android puede suspender el socket. La estimación de Ping es orientativa.
- La demora TTS informada de 82 s no identifica el transporte usado y no permite atribuirla a WebSocket.
