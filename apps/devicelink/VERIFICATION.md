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
