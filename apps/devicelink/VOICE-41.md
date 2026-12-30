# DeviceLink 0.3.41 · Voz y conversación
Los eventos de volumen usan AudioManager y el ciclo de servicio existente de 5 segundos. Los cambios muy breves pueden no observarse. No necesitan micrófono.

En Configuración > Funciones y eventos se pueden configurar nivel, duración, histéresis y repetición. Para analizar sonido, conceder localmente micrófono y notificaciones e iniciar una sesión de duración limitada desde Voz y conversación. La notificación permite detenerla. Las reglas no inician la captura y MCP no puede iniciarla. Android puede impedir o silenciar el micrófono, especialmente durante llamadas o restricciones de ejecución. La sesión no se reinicia tras reiniciar el proceso.

Se calcula RMS digital en dBFS, sin calibración acústica. La actividad vocal es una estimación espectral, no reconocimiento de voz ni prueba de presencia humana. Se omiten muestras durante TTS y no se guardan archivos de audio ni se transmite audio. Sólo los eventos autorizados usan la cola habitual.

MCP: devicelink_travel_events con action audio_status consulta niveles y estado cuando el dispositivo está conectado y autorizado. Las acciones list, enable, save y actions_set permiten gestionar reglas según el consentimiento local. El resultado se consulta con devicelink_get_command_result. Los clientes anteriores pueden responder comando no soportado.

No se incluye invocación Hey Chezy ni conversación STT. No se verificó una cadena completa de licencias de pesos y diccionario para redistribución offline. No se transmite ni transcribe ambiente. La salida TTS existente se conserva.
