# Verificación 0.3.28

- Android release, paquete `com.chezteam.devicelink`, versionCode 28, certificado original SHA-256 `59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd`.
- 22 pruebas Robolectric aprobadas. Incluyen selector real y persistencia, ventana monotónica, pérdida de red y de socket simuladas, fallo de Ping/Pong, reconexión antes y después, reintentos sin reiniciar el plazo, cambios de configuración, expiración puntual, sesión live en segundo plano, cancelación única y demandas locales.
- Se verificaron el manifiesto efectivo y los permisos idénticos a 0.3.27. Pruebas de planificación GPS y revisión de fuente aprobadas.
- Las pruebas de pérdida y bloqueo usan Android simulado. No se verificaron el S24, el GPS físico, Doze ni el comportamiento real de redes durante suspensión.
- El plazo comienza cuando se detecta la pérdida de una conexión WSS autenticada. La detección depende de callbacks de red/socket o del control de Ping/Pong. Android puede suspender la ejecución y demorar el procesamiento hasta que vuelva a ejecutarse.
- La configuración nueva usa 30 s por defecto en la actualización. Se conservan las preferencias existentes. No se modificaron MCP, Worker, Cloudflare ni secretos.
