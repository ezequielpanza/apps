# Verificación 0.3.27

- Android conserva el paquete y el certificado de 0.3.26; versionCode 27.
- WSS es el único transporte de órdenes, resultados y eventos. La página de vinculación usa HTTPS y la conexión autenticada inicia con la actualización TLS a WebSocket.
- Pruebas Robolectric de la pantalla real, migración de preferencias HTTP y WSS, cancelación de alarma antigua, vinculación, pausa de Cloud, política Wi-Fi y estimaciones Ping.
- Pruebas de ubicación y ciclo de vida y comprobación del manifiesto efectivo.
- El diagnóstico MCP existente prueba con identidades sintéticas la entrega WSS, ACK, resultado y reconexión. El diagnóstico también comprueba compatibilidad HTTP del servidor para clientes antiguos. La APK no usa esos endpoints.
- La prueba MCP se ejecuta en el servidor y no sustituye una ejecución física de la APK. No se modificó ni desplegó infraestructura de servidor.
- Pendiente físico en Android: actualización sobre 0.3.26, cambios de red reales, suspensión Doze, audio y consumo de batería y red. La estimación Ping excluye TLS, TCP/IP y reconexiones.
