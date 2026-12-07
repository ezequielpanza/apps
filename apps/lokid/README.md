# Lokid

PWA estática para Samsung Galaxy S24 y otros móviles. Incluye la interfaz de tareas, agrupación por columna `Padre`, filtros, búsqueda, edición y completado; logotipo SVG y service worker que cachea únicamente la carcasa de la app (nunca el contenido de tareas).

## Conexión con la planilla

En la app, abrí el engranaje y pegá la URL de implementación de Apps Script. La dirección queda guardada en el navegador. La app consulta `GET ?action=list` y manda `POST` JSON para actualizar filas por ID.

**Importante:** la PWA solo funcionará en modo conectado cuando el Apps Script esté implementado y su configuración de acceso permita las operaciones autorizadas. No desplegar un servicio anónimo que ejecute cambios con los permisos del propietario. Antes de usar escritura desde navegador, verificar la autenticación/autorización y el comportamiento CORS de Google Apps Script.

## Despliegue

Sitio estático en `apps/lokid`; no necesita compilación.
