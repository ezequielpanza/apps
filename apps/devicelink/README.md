# DeviceLink 0.3.40 — nombres de viajes

En Configuración > Seguimiento de ruta, el lápiz permite asignar o quitar un nombre
al viaje abierto o histórico. Sin nombre se muestra la fecha local y el estado.
Los nombres son opcionales, admiten hasta 80 caracteres Unicode y se normalizan a NFC.
La migración SQLite conserva IDs, puntos, fechas y confirmaciones.

Para consultar por MCP, usá `devicelink_route_command` con `action=status`
y consultá el resultado con `devicelink_get_command_result`. Cada ruta incluye
`name` y `nameRevision`. Para renombrar, usá `action=rename`, `routeId`,
`name` (null para quitarlo) y `expectedRevision` con la revisión leída.
Una revisión desactualizada se rechaza. El control remoto local debe estar habilitado.
Los clientes anteriores pueden no reconocer el comando. La consulta cloud
`devicelink_route_data` incluye nombres únicamente de rutas sincronizadas.

Las rutas solo locales no se suben. En modo automático el nombre acompaña la
sincronización de puntos. En modo consulta, después de editar una ruta ya
sincronizada, pedí sincronizarla nuevamente para actualizar su nombre cloud.
Se conserva la revisión pendiente hasta recibir confirmación durable. Si no hay
puntos todavía, el nombre se sincroniza junto con el primer punto autorizado.
La exportación local permite CSV, GPX y GeoJSON. No se infieren destinos ni se
consulta un geocodificador.

# DeviceLink 0.3.39

Android, Cloudflare transport, MCP and pairing source live in this project.

- `android/` contains the Android application. Package `com.chezteam.devicelink`, versionCode 39. Build a release using the original private JKS and local `signing.properties`; neither is stored in this repository.
- `cloudflare/` contains the canonical `devicelink` Worker. HTTP requests use a fixed allowlist and the existing pairing Site. WSS uses the existing SQLite Durable Object namespace owned by `devicelink-channel`. The old Worker stays online for older clients. Do not deploy the legacy configuration as part of the canonical workflow or create another namespace.
- `mcp/` and `pairing/` mirror the existing Sites deployments. The Sites remain the authenticated ChatGPT MCP and pairing façades. Their existing D1 database, identity, secrets and deployment settings remain in place. Deploy changes to Sites through its authorized publishing workflow. These mirrors contain no credentials or database contents.
- `tests/` runs an isolated workerd/SQLite integration test with synthetic identities. Install dependencies with `npm ci` and run `npm test` in that directory. Android tests and checks are in `android/tests/`.

WebSocket is the only Android transport, with configurable Ping and no HTTP polling or fallback. Legacy Android transport and Beat interval preferences are removed on upgrade. Solo Wi-Fi and Cloud settings govern the socket. GPS is demand-driven, with explicit monitoring and alarm sessions preserved. Android Doze can delay connectivity and execution. The daily Ping estimate is a model, not a device measurement.

Canonical endpoint `https://devicelink.ezequielpanza.workers.dev`, WebSocket `wss://devicelink.ezequielpanza.workers.dev/socket`. The old endpoint remains available at `https://devicelink-channel.ezequielpanza.workers.dev`. Pairing continues through the existing authenticated Site. Keep the legacy namespace and endpoint until physical migration is verified and removal is authorized.

Android uses HTTPS for the user-initiated pairing page and the authenticated WSS upgrade. The server retains its legacy HTTP endpoints for older apps. Route sync and remote settings require the compatible MCP and socket-owner updates included here.

The GPS disconnect timeout is configurable in Settings (5, 15, 30, 60 or 120 seconds; default 30). It starts at detected loss of an authenticated WSS connection and does not restart on failed reconnects. Local visible GPS, explicit continuous monitoring, geofences and speed alarms remain independent. Android may delay detection or execution during sleep.

The Android interface groups settings into Conexión, GPS y sensores, Voz, Control de Android, Funciones y eventos, Diagnóstico and Acerca de. The dashboard keeps connection, usage and local sensor status visible. Navigation does not enable sensors or permissions.

## Route tracking

Tracking is off until explicitly started. Time, distance and combined modes use fresh fixes with accuracy checks. Combined mode emits one point when either threshold is met. Distance is conservative about reported accuracy and may miss movement between fixes. Offline tracking is independent of the remote GPS disconnect timeout. Points are stored locally before any upload, with stable IDs and sequence numbers. Cloud acceptance is acknowledged only after durable storage. Retries reuse IDs. Pending points are never automatically deleted.

Choose local only, on-request access, or automatic WSS delivery. Export CSV or delete a route locally from Settings. Cloud copies are private to the device owner and expire 30 days after receipt, with cleanup on access. Cloud deletion is separate from local deletion. Notifications are optional, rate limited to one event per 15 minutes per device. An accepted event does not guarantee a ChatGPT message.

Remote settings require local opt-in. The MCP exposes a versioned allowlist with typed validation. Android permissions, application allowlists, device identity and secrets cannot be changed remotely. Transport-affecting changes are acknowledged before application. Older clients keep their existing transport and queue. The existing legacy Durable Object owner receives the compatible route message extension.

Run Android tests with Gradle testDebugUnitTest; run npm ci and npm test in tests/ and node mcp/tests/events.mjs. Android background execution, location fixes and delivery remain subject to permissions and Doze.

## Automated trips

Three end modes are available for manually started trips. Automatic mode is off by default, requires local confirmation and precise location permission, and cannot be armed through MCP. It starts a trip after sustained valid movement, ends it after sustained low speed, and remains armed for the next trip. New defaults are above 5 km/h for 60 seconds to start and below 1 km/h for 60 seconds to stop. Existing explicitly saved settings are preserved. Thresholds are configurable. Manual stop-on-stationary trips and automatic trips share one stop threshold and duration. Changes reset the current evidence window and apply to open trips. Completed trips retain their final threshold snapshot.

While armed and waiting, the app requests GPS in 20-second windows every 60 seconds. Confirmed movement extends the window. A stop-detection trip requests updates every 5 seconds. Speed and speed accuracy must be available, fixes must be fresh, and gaps reset the evidence. Missing fixes never count as a stop. Manual pause or stop suppresses automatic restart until a sustained stationary period. Disarming pauses automatically started trips; manually resumed trips remain under manual control. No new Android permissions are added.

Android can restrict foreground location service starts after reboot or from the background. Open the app to resume if Android blocks location. Doze, GPS reception and manufacturer policies can delay detection. Battery consumption has not been physically measured. No background-location permission is requested.

The compact history uses the device's local time. Distance is the approximate sum of straight segments between stored fixes and is unavailable when there are insufficient points or gaps. Older trips without an end timestamp show duration unavailable. Local deletion leaves cloud copies intact and is blocked for unsynced cloud-policy points. CSV export does not request location. MCP can read automation status and change thresholds with existing local remote-control consent, but cannot arm automation or grant Android permissions. The existing Worker and WSS protocol are unchanged.

## Shared stop settings

The manual start flow selects the ending for one trip. Persistent automatic mode independently starts trips on sustained motion and closes them with the same stop detector. It remains locally opt-in and off by default. Existing MCP keys and schema remain unchanged.

On first use after upgrading, an active stop-mode trip's threshold is preserved as the shared setting. If none is active, the most recent paused stop-mode trip is used. Previous defaults are retained privately when different. No trip state, consent, deadline or stored point is changed by migration.



## Dashboard and stop detection (0.3.33)

The dashboard shows the current trip using stored local state and points only. Tap it to open the trip settings. The start and stop controls have separate condition editors. Automatic start remains a local opt-in; choosing automatic end never arms automatic start.

Stop detection consumes fresh GPS callbacks independently of route point intervals and WSS. It requests updates every 5 seconds while a stop-mode trip is active. The monotonic timer advances only across valid fixes, with a maximum 20-second gap. A reported speed below the threshold, bounded speed uncertainty (up to 1 m/s for the default threshold), horizontal accuracy up to 25 m and displacement consistent with the threshold and position uncertainty are required. Stale, missing or uncertain fixes cannot prove a stop. Sustained movement resets the timer. Android may delay or suspend delivery; no stop is inferred during a gap.

The previous detector rejected speed uncertainty above 1 km/h at the default threshold and required uninterrupted fixes within 15 seconds. Either condition could prevent closure even with displayed speed zero. The physical report alone cannot establish which occurred. New installs use 60-second defaults. Existing explicit settings and implicit settings of open trips are preserved on upgrade. No new permissions, server changes, or HTTP polling are introduced.

## 0.3.34 · Funciones y eventos

Configuración separa las funciones locales de los avisos a ChatGPT. Cada aviso es opt-in. Los engranajes permiten administrar reglas, umbrales, duración e intervalo cuando corresponden. Inicio y fin reutilizan las condiciones de Seguimiento de ruta. Las reglas anteriores siguen disponibles en Reglas existentes.

Los avisos usan la cola SQLite local y el transporte WSS existente. Inicio y fin tienen prioridad sobre otros avisos y no esperan el lote de puntos. El ACK confirma almacenamiento en el servidor, no recepción en una conversación. Para recibir eventos en ChatGPT se necesita una suscripción autorizada y operativa a devicelink.triggered. No se emite un aviso por cada punto. El control remoto requiere el consentimiento local existente.

GPS usa muestras recientes con precisión válida. El rumbo usa el rumbo GPS con velocidad y precisión suficientes, no la orientación del teléfono. Aceleración y frenado se estiman a partir de cambios de velocidad GPS válidos. La distancia recorrida es una estimación filtrada de muestras y no sustituye un odómetro. Los sensores ambientales se muestran como no disponibles cuando el dispositivo no los ofrece. Android puede suspender lecturas o servicios en segundo plano. No se garantiza una alarma en tiempo real bajo Doze.

El MCP expone devicelink_travel_events para listar, habilitar, guardar y borrar reglas. También permite editar o borrar reglas anteriores de ubicación y temporizadores. Consultar el resultado del comando para confirmar su aplicación. El usuario conserva el control local de los permisos y del consentimiento remoto.

## 0.3.35 · Recuperación de conexión y GPS

Los pendientes ya intentados se reintentan al autenticar WSS. Se conserva el orden de la cola, los IDs y las fechas originales. Las reconexiones repetidas se agrupan durante 60 segundos. Los temporizadores aún no vencidos mantienen su fecha. Los puntos de ruta conservan su ACK independiente.

Pérdida y recuperación de conexión se habilitan por separado en Notificar a ChatGPT. Se distinguen Cloud desactivado, Wi-Fi requerido, Internet sin validar y WSS no disponible. La recuperación requiere cinco segundos estables. El instante registrado es el de detección local y puede diferir del corte físico. Si ya había una ubicación válida solicitada, puede adjuntarse con su fecha y antigüedad. No se activa GPS para estos eventos.

El proveedor GPS se vuelve a solicitar si una demanda activa permanece sin fix válido. Las ventanas de adquisición de ruta permiten hasta 75 segundos y aplican pausas crecientes de 30 a 120 segundos. No se generan posiciones durante los cortes. El diagnóstico local conserva hasta 160 entradas sin coordenadas. Con consentimiento remoto local, consultar devicelink_travel_events con action=gps_diagnostics para obtener resumen y log.

La causa del hueco físico informado sigue sin determinarse. Android puede suspender el proceso o denegar el servicio de ubicación en segundo plano. La detección y los reintentos dependen de que Android ejecute la aplicación. El ACK de nube no acredita recepción en una conversación.

## 0.3.36 · Versión instalada y sensores locales

Usá devicelink_app_version con deviceId. Consultá el commandId devuelto mediante
devicelink_get_command_result. versionState=read contiene la lectura del paquete
Android, con versionName, versionCode, firstInstalledAt, lastUpdatedAt y readAt
(UTC). lastUpdatedAt es la fecha de actualización registrada por Android, no la
fecha de compilación. Una APK antigua que responde sin versión devuelve unknown;
sin respuesta el estado es pending. last_seen_at de la lista de dispositivos es
histórico y no acredita una versión actual. get_settings también incluye
appVersion cuando el control remoto local de ajustes está habilitado.

La pantalla muestra ubicación, movimiento y orientación, entorno y energía.
Altitud GPS sobre el elipsoide, rumbo de desplazamiento GPS y brújula magnética
son lecturas distintas. La aceleración usa m/s², el giroscopio rad/s y la presión
hPa. La temperatura ambiente requiere un sensor ambiental compatible y nunca
se sustituye por la temperatura de la batería. Se pueden copiar los campos
visibles y consultar la lista de sensores del sistema. Las lecturas ausentes o
antiguas se identifican como tales.

Los sensores de la vista se liberan al pausar la actividad. Las reglas locales
activas conservan sus propias demandas mediante un listener compartido por tipo.
La vista reutiliza las lecturas GPS autorizadas existentes y no transmite datos
al abrirse. No se añaden permisos ni se modifica el transporte.

## 0.3.37 · Eventos pendientes y voz condicional

La tarjeta plegable de inicio muestra reglas armadas o pausadas por separado
de entregas disparadas pendientes de ACK. Cancelar una regla requiere
confirmación y conserva las entregas ya pendientes. La vista solo consulta
estado local. Las reglas anteriores y los temporizadores recurrentes siguen
disponibles.

En Configuración > Funciones y eventos, Acciones permite elegir voz local,
notificación a ChatGPT, ambas o ninguna. Una regla individual puede heredar las
acciones del tipo o tener las suyas. La voz respeta los ajustes de voz y silencio,
requiere una voz instalada declarada sin conexión y caduca según el plazo
configurado. El sistema puede denegar el foco de audio o suspender el proceso.
La aplicación registra el ID antes de intentar hablar para evitar repeticiones.
No reenvía voces antiguas al reconectar. Una interrupción del proceso puede
impedir una reproducción ya reclamada.

devicelink_travel_events admite actions_get, actions_set y actions_reset con
kind y ruleId opcional. actions_set recibe speak, text, notify, confirm y
ttlSeconds. Requiere el consentimiento remoto local existente. confirm agrega
un evento separado con el resultado de voz cuando también se habilitó la
notificación. El ACK del servidor confirma aceptación durable, no recepción en
un chat ni reproducción física. Consultá devicelink_get_command_result para
verificar el cambio.

## 0.3.38 · Eventos de Android

En Configuración → Funciones y eventos, los nuevos eventos están apagados por defecto.
Bluetooth usa los broadcasts públicos de conexión ACL y el permiso Dispositivos
cercanos en Android 12 o posterior. El nombre se incluye solo si Android lo
proporciona con permiso. No se almacenan ni transmiten direcciones Bluetooth.
Los cambios de salida reflejan dispositivos disponibles, no garantizan identificar
la ruta efectiva de cada reproducción. La reproducción se observa como estado
agregado de música mediante AudioManager, sin identificar aplicaciones, pistas
ni grabar audio.

Pasos usa el contador de hardware y una referencia local por regla. Un reinicio
del contador establece una referencia nueva. Se agrupan saltos grandes para evitar
ráfagas. Reposo/movimiento requiere sensores públicos compatibles; Android no
ofrece una clasificación universal de caminar, correr o vehículo sin servicios
adicionales, por lo que esos estados no se infieren. Pasos y actividad requieren
consentimiento local de actividad física desde Android 10. La pantalla usa
broadcasts dinámicos mientras la demanda esté activa. Batería, cargador y red
reutilizan las reglas existentes.

Las acciones de voz y ChatGPT son independientes. Los eventos para nube se
guardan en la cola durable existente hasta recibir ACK; la aceptación no confirma
la entrega a un chat. Android puede suspender listeners o limitar su frecuencia
en segundo plano. No se solicitan permisos de uso de aplicaciones, accesibilidad,
notificaciones ajenas ni grabación de audio.

## 0.3.39 · Puntos de interés

Configuración → Puntos de interés guarda hasta 1000 puntos privados. El mapa
es una representación de coordenadas sin calles ni teselas y funciona sin red.
No consulta GPS al navegar por el catálogo. Se pueden armar hasta 20 alertas
explícitamente, compartiendo la adquisición GPS existente. Acercamiento cruza
el radio exterior; entrada y salida usan el radio interior. Se exige una lectura
precisa y una transición observada. La falta de fix no genera avisos.
Seleccionar por viaje compara muestras y segmentos conocidos, sin interpolar
huecos largos. Se admiten hasta 5000 muestras por viaje para esta búsqueda.

Exportación GeoJSON FeatureCollection de Point en orden longitud, latitud.
Las propiedades contienen ID, nombre, categoría, grupo, descripción, radios,
condición y ajustes de aviso. La importación admite este formato y waypoints
GPX con nombre y descripción. Máximo 16 MB y 1000 puntos. Se omiten IDs o
nombres/coordenadas duplicados. Todo punto importado queda desarmado y sin
acciones de voz o nube. La exportación es una acción local explícita.

El acceso MCP devicelink_pois requiere el control remoto general y el permiso
local específico de puntos. list usa offset y limit (máximo 50); get consulta
un ID; save aplica campos parciales; arm cambia armed; delete requiere confirm=true.
El dispositivo valida permisos y límites. Los avisos elegidos para ChatGPT
incluyen ID, nombre y condición, sin coordenadas. El ACK confirma almacenamiento,
no una entrega en el chat.
