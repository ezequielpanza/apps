# Verificación de DeviceLink 0.3.41

- Release Android: compilación correcta, paquete com.chezteam.devicelink, versionCode 41.
- apksigner: firma v2 válida, un firmante, SHA-256 del certificado 59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd.
- Gradle testDebugUnitTest: 94 pruebas, 0 fallos, 0 errores, 1 omitida.
- Pruebas aisladas del transporte y MCP: tests/test.mjs y mcp/tests/events.mjs correctos. Incluyen aislamiento, validación de reglas, consulta de estado de audio y rechazo de activación remota de captura.
- Robolectric: navegación de ajustes, permisos simulados, valores RMS sintéticos, ausencia de señal, histéresis, filtros de volumen y reglas desactivadas por defecto.
- MCP Sites: versión 36, commit 68f589986d8e4a6a541b1195f8b4cf767c522d26, despliegue appgdep_6b35465e6dd881919a6a301959b03396 exitoso.
- No se probó captura acústica real, precisión del estimador vocal, interrupciones de micrófono, restricciones FGS/Doze ni instalación sobre el S24. No se contactó ni modificó el teléfono.
- No se incluye reconocimiento de frase ni conversación STT. No se verificó la licencia completa de un modelo y diccionario redistribuibles. Véase VOICE-41.md.
