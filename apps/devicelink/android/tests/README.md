# Pruebas de DeviceLink

- location/run.sh ejercita la planificación de producción, los cinco intervalos,
  100 ciclos de foco, demandas simultáneas, revocación y lecturas frescas.
- app/src/test incluye pruebas Robolectric de las actividades reales, el
  selector, la suscripción GPS compartida, consultas y expiración.
- protocol/run.sh comprueba transporte, autenticación, política de red y estimador.
- manifest/check-source.sh y manifest/check.sh revisan código y APK.
- ui/check-settings.py comprueba el cableado del selector del Beat.

Las pruebas simuladas no sustituyen mediciones de batería, señal GPS, suspensión
o políticas de ahorro de energía en un dispositivo físico.
