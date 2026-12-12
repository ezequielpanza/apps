# Prueba visual aislada de Live Edit

Este paquete contiene solo la interfaz Live Edit, el runtime y un proyecto sintético. No incluye el proyecto Monkey Island, escenas, guion, credenciales ni datos de usuario.

## Ejecución en GitHub Actions

El workflow `adventure-studio-live-edit-visual.yml` usa la imagen oficial `mcr.microsoft.com/playwright:v1.57.0-noble`, que ya trae Chromium, y agrega el paquete Playwright de la misma versión. No descarga un navegador desde el executor local.

## Ejecución local con Chromium/Playwright ya instalados

La escena de prueba incluye fondos sintéticos apaisado y vertical para comprobar que el encuadre automático cubra los cuatro bordes sin bandas negras. La suite compara los límites del fondo con los del escenario y revisa ventanas, controles ×/✓ y el recorrido transaccional Hot Spot → Acciones → Hablar → Nuevo diálogo.

Desde esta carpeta:

```sh
npm install --no-save playwright@1.57.0
node verify.mjs
```

El harness se sirve solo en `127.0.0.1:4173`. Genera capturas JPG sintéticas en `screenshots/` y comprueba el layout en 1440×900 y 390×844, la ventana raíz, Escena, Personaje, Hablar y guardar/cancelar diálogo desde Hot Spot.

## Candidate PR #121

The runtime fixture is copied from PR head `94675abb5b842899d29ec17fb9aec89474cf5ff8`. It uses a synthetic project, synthetic scene artwork, and a synthetic character; it does not include Monkey Island project content or credentials. Tests run only against the isolated fixture and do not contact production.


La corrida automatizada se activa al actualizar la rama aislada `codex/as-pr121-visual-proof`; no ejecuta despliegues ni consulta la URL de producción.
