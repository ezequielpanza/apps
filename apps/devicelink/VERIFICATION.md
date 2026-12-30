# DeviceLink 0.3.33

- Android release and Robolectric tests exercise dashboard navigation, settings, migration, synthetic GPS callbacks, stop boundaries, gaps, uncertainty and automatic rearming.
- The reported physical trip cannot establish a root cause without raw fix and service diagnostics. The previous uncertainty and continuity checks could reject stationary fixes.
- No physical S24, real trip, backend or MCP configuration was accessed or changed. Physical GPS, locked-screen behavior, Doze and battery consumption remain unverified.
- Original package and signing certificate retained. No signing secrets included in source.

## 0.3.34

Pruebas automatizadas con Robolectric y datos sintéticos para navegación de Configuración, reglas, muestras inválidas, eventos de viaje, deduplicación, ACK perdido y consentimiento remoto. Las pruebas Node del Site usan SQLite temporal y callbacks simulados para aislamiento, autenticación y eventos idempotentes. No se accedió al S24 ni se modificaron sus rutas o permisos.

Pendiente de validación física con un dispositivo de prueba autorizado el comportamiento de sensores específicos, restricciones de segundo plano, Doze y recepción efectiva de eventos en una conversación. Las pruebas simuladas no demuestran la entrega a ChatGPT ni la disponibilidad de sensores ambientales en un modelo concreto.

## 0.3.35

Pruebas sintéticas de colas, transiciones de red, GPS, permisos, seguimiento offline, validación MCP y compatibilidad del servidor. Sin acceso al S24 ni a la ruta activa. Las ventanas anteriores de 20 s y pausas de 30 s son una condición que puede perder fixes lentos, pero no demuestran la causa del hueco observado. Se necesita una prueba física separada con diagnóstico local para distinguir GNSS, permisos, suspensión y servicio foreground.

## 0.3.36

Pruebas Robolectric de lectura de PackageManager, sensores sintéticos, unidades,
inventario y ciclo de vida del listener compartido. Pruebas del manejador MCP
con SQLite temporal para lectura pendiente, versión informada, cliente antiguo
y aislamiento entre dispositivos. Se conserva la suite de regresión anterior.
No se accedió al S24 ni a su ruta. Disponibilidad de sensores, precisión física,
consumo y comportamiento bajo Doze requieren validación en un dispositivo real.

## 0.3.37

Pruebas Android sintéticas de reglas, acciones independientes, deduplicación,
caducidad, consentimiento y tarjeta de inicio. Pruebas MCP con SQLite temporal
para validación y aislamiento. Se conserva la suite anterior. La reproducción
real, voces offline instaladas, foco de audio y ejecución bajo Doze requieren
un dispositivo de prueba. No se accedió al S24 ni a su ruta.

## 0.3.38
- Eventos nuevos opt-in: Bluetooth ACL, salidas disponibles, reproducción agregada,
  pasos, reposo/movimiento y pantalla. Red, cargador y batería conservan reglas existentes.
- La salida efectiva por aplicación y la clasificación caminar/correr/vehículo
  no están disponibles de forma universal mediante estas APIs públicas.
- Las pruebas físicas de Bluetooth, sensores, pantalla bloqueada y Doze siguen
  pendientes. Las pruebas de JVM y del MCP usan identidades sintéticas.

Resultado de compilación final: testDebugUnitTest y assembleRelease correctos.
77 pruebas Android JVM/Robolectric, 0 fallos, 0 errores y 1 omitida.
La navegación de Configuración se ejercitó mediante SettingsActivity.
La suite MCP ejecutó el manejador real sobre SQLite temporal con identidades
sintéticas, incluyendo nuevos tipos, filtros inválidos y aislamiento.
Site DeviceLink: versión 32, deployment appgdep_6b3529f18bb081918e9c4fe05d84ff67
publicado con MCP habilitado. No se modificó el Worker.
APK: paquete com.chezteam.devicelink, versionCode 38, certificado SHA-256
59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd.
No se probó hardware Bluetooth, rutas de audio reales, contador o actividad
en un Android físico. Tampoco se verificó entrega efectiva al chat o consumo
de batería bajo Doze. No se accedió al S24 de Eze.

## 0.3.39

Release Android y suite Robolectric correctos. 84 pruebas, 0 fallos, 0 errores,
1 omitida. Siete pruebas específicas de catálogo, importación/exportación,
duplicados, consentimiento, reapertura SQLite, geocercas y navegación.
La suite del manejador MCP usa SQLite temporal e identidades sintéticas para
validar operaciones, entradas inválidas y aislamiento entre cuentas.
Site publicado con MCP habilitado, versión 33, deployment
appgdep_6b3531f325948191969c54433b916253. Worker sin cambios.

APK com.chezteam.devicelink, versionCode 39, certificado SHA-256
59afcabbe6e40ed860e59aa7f0d5358c7dce2dce371e1e7d3f6e77188f47c9bd.
No se accedió al S24. Pendientes las pruebas físicas de GPS, voz, Doze y
precisión de avisos en movimiento. El mapa de coordenadas carece de calles.
