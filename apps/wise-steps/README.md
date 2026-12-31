# Wise Steps

PWA de proyectos y tareas. Cloudflare D1 es la única fuente de datos. La planilla de Google Sheets ya no participa en la lectura ni en la escritura.

## Acceso

Al abrir la PWA se recupera la sesión de Wise Steps mediante una cookie segura, HttpOnly y SameSite. Si sigue vigente, se cargan los proyectos desde D1 automáticamente. Una interrupción de red muestra el estado de conexión y permite reintentar. El service worker guarda solo la interfaz, nunca respuestas de la API ni datos privados.

Para iniciar una sesión nueva se puede usar Google o una passkey. Registrá una passkey desde Configuración con una sesión autorizada. La passkey permite iniciar sesión sin Google en ese dispositivo o gestor de credenciales. Solo se admiten cuentas habilitadas en D1. Se requiere verificación del usuario en el autenticador. Las claves privadas permanecen en el autenticador. D1 almacena la clave pública y el contador.

El MCP privado está en `/api/mcp`. En Configuración se puede crear o revocar un acceso privado. Las herramientas disponibles son `list_tasks`, `create_task` y `update_task`. Las actualizaciones requieren la versión actual.

## Publicación

El workflow `deploy-wise-steps.yml` instala dependencias, verifica el código, agrega las tablas de autenticación de manera idempotente y publica en el proyecto Pages existente. Vincula la base `wise-steps-prod` sin importar ni modificar tareas. Requiere los secretos de Cloudflare ya configurados en GitHub Actions.

## Respaldo y recuperación

El propietario puede descargar una exportación JSON privada desde Configuración. Incluye campos, jerarquía y orden. Guardala en una ubicación privada. D1 ofrece Time Travel. Antes de restaurar, exportá el estado actual y verificá el marcador y la fecha de destino. Una restauración afecta a toda la base y requiere una decisión explícita del operador.

## Pruebas

Con Node 24, ejecutá `npm ci` y `npm test`. Las pruebas unitarias usan SQLite en memoria y datos ficticios. Para la prueba de navegador, instalá Chromium y ejecutá `CHROMIUM_PATH=/ruta/a/chromium node tests/browser-e2e.mjs`. Usa un perfil temporal, datos ficticios y un autenticador virtual. Comprueba actualización de caché, reapertura, passkeys, cierre de sesión, desconexión y escritura aislada. El servidor de pruebas no se publica.
