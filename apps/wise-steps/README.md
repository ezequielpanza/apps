# Wise Steps

PWA de seguimiento de tareas pensada para móvil. Presenta tarjetas agrupadas por proyecto, con búsqueda, filtro por etapa, edición rápida y resumen compacto. Incluye logotipo, soporte de instalación y caché local de la interfaz.

Cada tarea usa las columnas `Etapa` (`Por Hacer`, `Esperando`, `En Progreso`, `Hecho`) y `Prioridad` (`Wish`, `Baja`, `Media`, `Alta`, `ASAP`). Las etapas anteriores de `Estado` se migran a `Etapa` al preparar la planilla. La app mantiene sincronizado `Estado` por compatibilidad con filas y herramientas existentes.

## Conexión con la planilla

Abrí el engranaje y pegá la URL de implementación de Apps Script. La dirección queda guardada en el navegador. La app consulta `GET ?action=list` y manda `POST` JSON para actualizar filas por ID.

La PWA cachea la interfaz, no los datos de la planilla. Antes de habilitar escritura, verificá la autorización del Apps Script.

## Despliegue

Sitio estático en `apps/wise-steps`; no necesita compilación.
