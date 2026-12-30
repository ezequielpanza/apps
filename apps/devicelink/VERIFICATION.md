# DeviceLink 0.3.42

- Release firmada, paquete com.chezteam.devicelink, versionCode 42.
- apksigner verifica firma v2, un firmante, certificado SHA-256 59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd.
- Gradle testDebugUnitTest: 102 pruebas, 0 fallos, 0 errores, 1 omitida.
- Pruebas sintéticas: inicio/fin compartidos, pausas, señal inválida, histéresis, tonos, ruido, fallback autorizado, permisos simulados, TTS, reglas antiguas, ACK/deduplicación y navegación de ajustes.
- suites tests/test.mjs y mcp/tests/events.mjs correctas. Se reutiliza audio_status autenticado y el transporte WSS existente. No se modificó el servidor.
- No se probó el micrófono físico, el perfil Bluetooth, cable/USB, llamadas, Doze ni actualización instalada en un S24. No se contactó el teléfono de Eze.
- La detección es estimada. No se incorporaron STT, KWS, servicios ni permisos nuevos. Véase VOICE-42.md para la prueba física.
