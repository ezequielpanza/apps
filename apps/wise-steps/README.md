# Wise Steps

PWA de proyectos y tareas. La API de Pages Functions utiliza Cloudflare D1 como única fuente de datos. El HTML, CSS y JavaScript públicos contienen únicamente la interfaz.

## Acceso

La sesión se inicia con Google Identity Services. El servidor verifica la firma, el destinatario, la vigencia y el nonce de la credencial. Solo las cuentas autorizadas en D1 pueden acceder. La sesión utiliza una cookie segura, HttpOnly y con renovación por actividad. Los permisos de lectura y escritura se comprueban en el servidor.

En Configuración se puede crear o revocar un acceso para el MCP privado. El endpoint es `/api/mcp` y acepta un token Bearer. El token se muestra una vez y su hash se guarda en D1. Las herramientas disponibles son `list_tasks`, `create_task` y `update_task`. Las actualizaciones requieren la versión actual.

## Publicación

El workflow `deploy-wise-steps.yml` publica en el proyecto Pages existente mediante Wrangler. Requiere los secretos de GitHub Actions de Cloudflare ya configurados, con permisos para Pages y D1. El workflow vincula la base existente por su nombre. Las funciones están en `functions` y la interfaz se publica desde una carpeta que contiene solo los recursos públicos.

## Respaldo y recuperación

El propietario puede descargar una exportación JSON privada desde Configuración. Incluye los campos originales, la jerarquía y el orden. Guardá la exportación en una ubicación privada. D1 ofrece Time Travel con retención de siete días en el plan gratuito. Antes de restaurar, exportá el estado actual y verificá el marcador y la fecha de destino. La restauración de D1 afecta a toda la base y requiere una decisión explícita del operador.

Para recuperar desde una exportación, prepará una base aislada con `schema.sql`, importá los elementos respetando sus IDs y padres y compará el contenido antes de vincularla. Conservá la base actual hasta verificar la recuperación. La planilla original quedó como respaldo del momento de la migración y ya no recibe cambios de la PWA.

## Verificación local

Con Node 24, ejecutá `node --test tests/core.test.mjs` y `node --check app.js`. Las pruebas usan una base SQLite en memoria y datos ficticios.
