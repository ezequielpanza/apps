# DeviceLink 0.3.43 — historial de eventos

Cada ocurrencia autorizada que pasa por TravelEvents se guarda localmente con ID estable, fecha de medición, regla, datos numéricos limitados y estado de entrega. El historial local no contiene audio, texto libre ni coordenadas. La cola de envío y el historial son independientes. La retención local inicial es de 30 días (1–90); el borrado del historial no cancela reglas ni pendientes. Eventos anteriores no almacenados no se reconstruyen.

En Inicio > Eventos pendientes se abre el historial, con filtro, paginación y ajustes. Sincronizar también eventos locales futuros es opcional y está apagado por defecto. Al activarlo se envían metadatos limitados por WSS cuando Cloud y la política de red lo permiten. No activa suscripciones ni envía registros locales anteriores. Los eventos con notificación autorizada conservan su entrega habitual. Revocar la sincronización evita enviar pendientes exclusivos del historial. No se añade tráfico periódico.

## MCP
- devicelink_event_history: mode=latest devuelve la última alarma; range admite from/to ISO 8601, kind, deviceId, limit y cursor; after recorre por recepción. Use nextCursor para continuar la misma consulta. Filtra dispositivos de la identidad autenticada. El ID de cloud incluye el identificador de ocurrencia.
- devicelink_event_history_retention: consulta o cambia days (1–90) para un dispositivo propio. La limpieza física se efectúa al ingresar eventos; las consultas excluyen expirados.
- devicelink_delete_event_history: confirm=true y deviceId, before opcional. Borra historial cloud, sin alterar la copia local ni reglas.
- lastCheckIn no acredita una alarma. lastHistoryReceived sólo refleja recepciones conocidas. Un ACK cloud no prueba que ChatGPT haya leído o despertado. No hay reconstrucción de eventos locales exclusivos ni de registros antiguos inexistentes.

La aplicación mantiene el transporte WSS y la autenticación existentes. El historial cloud cubre eventos efectivamente sincronizados o notificados. La entrega a suscripciones y sus límites siguen siendo independientes. Al consultar after tras una interrupción larga, repita una ventana temporal anterior y deduplique por ID para cubrir empates de reloj o llegadas tardías.
