# Wise Steps

PWA de seguimiento de tareas para móvil, con tarjetas agrupadas por proyecto, búsqueda, filtros por etapa, edición rápida y resumen compacto. Incluye logotipo, instalación y caché local de la interfaz. Los datos de la planilla se consultan en línea y no se guardan en la caché del navegador.

## Conexión con Google Drive

Desde el engranaje, iniciá sesión con Google y seleccioná la planilla desde Google Picker. Wise Steps usa OAuth con el permiso `drive.file`, limitado a los archivos que se seleccionan para la app. La pestaña `Pendientes` se usa si existe; si no, se usa la primera pestaña. Si faltan columnas del esquema, la app las añade al encabezado; asigna ID a filas sin uno y aplica Media como prioridad predeterminada.

La app consulta y actualiza la planilla directamente con Google Sheets API. No necesita URL de Apps Script. Guarda el token de acceso temporal en el dispositivo y lo reutiliza mientras está vigente; si vence, hay que tocar `Conectar Google`. Las credenciales web de Google son identificadores públicos restringidos al dominio Wise Steps y a las APIs utilizadas; no se incluye un secreto OAuth en el cliente.

## Datos y jerarquía

El título visible de cada tarea o proyecto se llama `Nombre`. Se mantienen compatibles planillas existentes que todavía tienen la columna `Tarea o pendiente`. Las filas raíz de proyecto funcionan como encabezados de las columnas del tablero: no se muestran como tarjetas ni se cuentan como tareas. Tocá el nombre del proyecto para editarlo.

El selector `Proyecto` muestra los proyectos disponibles. Al guardar una tarea, Wise Steps guarda el ID del proyecto seleccionado en `Padre`; no necesita una columna `Proyecto`. Los nombres de tareas y proyectos se guardan en `Nombre`. El editor de proyectos usa el mismo modal que el de tareas y permite modificar `Nombre` y `Notas`. El ID de la tarea es interno y no aparece en la interfaz.

Columnas: `Nombre` (o `Tarea o pendiente` en planillas antiguas), `Estado`, `Notas` (compatible con `Próximo paso`), `Próximo control / fecha`, `Actualizado`, `Referencia`, `ID`, `Padre`, `Etapa` y `Prioridad`.

Etapas: `Por Hacer`, `Esperando`, `En Progreso`, `Hecho`. Prioridades: `Wish`, `Baja`, `Media`, `Alta`, `ASAP`; `Media` es el valor predeterminado y no se admiten tareas sin prioridad. Los nueve filtros de etapa y prioridad comienzan activos; al destildar uno, queda gris y oculta esa categoría. El selector de vista permite elegir Cómoda, Compacta (una línea) o Extendida (texto completo).

## Despliegue

Sitio estático en `apps/wise-steps`; no necesita compilación.
