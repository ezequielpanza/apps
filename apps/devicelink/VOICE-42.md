# DeviceLink 0.3.42 · Actividad vocal e entrada

La sesión acústica sigue siendo local, temporal y de inicio explícito. No guarda ni transmite audio, no transcribe ni identifica personas. La actividad vocal es una estimación acústica y puede fallar con ruido, música o voces débiles.

En Configuración > Voz y conversación se elige entrada automática, teléfono o una entrada conectada. Automático prefiere una entrada externa. El respaldo al teléfono requiere activar su interruptor. Una entrada elegida explícitamente que se desconecta detiene la sesión. El dispositivo seleccionado sólo se acepta si Android confirma la ruta efectiva. Bluetooth HFP/BLE requiere Android 12 o posterior, permiso local de dispositivos cercanos y una ruta de comunicación disponible. Al cerrar se libera la ruta solicitada. Cable y USB dependen de las entradas que exponga Android.

El detector comparte el estado de inicio y fin para reglas con el mismo umbral e histéresis. Inicio predeterminado 250 ms, fin 800 ms y tolerancia a pausas breves de 120 ms. Se conservan los umbrales existentes. Duraciones antiguas mayores de un segundo siguen actuando como mínimo adicional. El cooldown limita avisos sin modificar el estado del detector. Una entrada silenciada o inválida y la reproducción TTS reinician la evidencia sin emitir un fin. Se espera un margen de 700 ms tras TTS.

El medidor expresa dBFS, no SPL. El último inicio/fin y el último ACK de nube se muestran por tipo. El ACK confirma aceptación de servidor, no recepción de ChatGPT. MCP conserva devicelink_travel_events con action audio_status para consultar diagnóstico sin activar el micrófono.

## Prueba física sugerida

1. Elegir Micrófono del teléfono. Iniciar sesión local, hablar brevemente y observar medidor, inicio y fin. Ajustar el umbral sólo si el nivel de voz medido lo requiere.
2. Conectar auriculares Bluetooth, elegir su entrada y alejar el teléfono. Confirmar el nombre y tipo efectivos. Hablar al auricular y comprobar las transiciones.
3. Repetir con cable o USB si existe una entrada compatible. Desconectar durante la sesión y verificar que se detiene o usa el respaldo autorizado.
4. Reproducir TTS y comprobar que no produce avisos vocales propios. Verificar también la pausa ante llamadas y la liberación al detener.

No se incluyen invocación por frase, STT ni conversación en tiempo real.
