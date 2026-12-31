# Regreso de Stripe a Yavoi! Pasajero y Drive

Estado al 30 de diciembre de 2026, hora de Chihuahua.

## Publicado y comprobado

- Servicio `yavoi-stripe` v26 ACTIVE en Supabase. Mantiene autenticación propia y validación de webhooks.
- Vercel producción READY: `dpl_GUHWKBeoZMZKuiExdxHBwNRPXN9t`, alias https://yavoi-app.vercel.app.
- Página de regreso https://yavoi-app.vercel.app/stripe-return. Distingue Pasajero y Drive, ofrece regreso a Android y continuación web. Al intentar abrir Android incluye paquete explícito y respaldo manual para evitar bucles.
- Las nuevas sesiones de alta de tarjeta usan esta página como success/cancel URL. Sesiones ya emitidas conservan su URL anterior hasta expirar.
- El alta se confirma recuperando la Checkout Session y su SetupIntent desde Stripe. Se exigen propietario, Customer, producto, ambiente y estados complete/succeeded. La URL no autoriza ni demuestra el guardado por sí sola.
- Tras confirmar, se sincronizan métodos con Stripe y se recarga el perfil. Las tarjetas siguen almacenadas en Stripe; Yavoi! utiliza metadatos de identificación.
- Drive mantiene su onboarding integrado: al salir del componente vuelve al perfil y consulta Stripe de nuevo. Salir no equivale a aprobación. Los requisitos pendientes se mantienen y se informa de la revisión.
- Endpoint de refresco de Drive solo utiliza la cuenta asociada al usuario autenticado, sin permitir elegir un identificador externo.
- El cliente Supabase y el resto de la aplicación se conservaron; la adaptación reproducible está en `deploy/patch-stripe-return.mjs`. No se reconstruyó producción desde la fuente antigua del portal.

## Android: cambios preparados, sin publicar

Ambos manifiestos originales carecían de filtros VIEW/BROWSABLE. Se añadieron rutas separadas:

- Pasajero: `mx.yavoi.pasajero://stripe-return/complete`.
- Drive: `mx.yavoi.conductor://stripe-return/complete`.

MainActivity maneja inicio en frío e intents nuevos con singleTask; acepta solo esquema/host/ruta esperados y carga el perfil en el origen local de Capacitor. En Pasajero limita estado y formato de session ID; nunca permite navegar a una URL suministrada por el enlace.

**Estos cambios requieren compilar y distribuir nuevas versiones Android con los recursos web de retorno integrados. No modifican automáticamente las APK ya instaladas.** La fuente local del portal es anterior a la integración Stripe desplegada: reconciliarla antes de una reconstrucción general; preservar la integración actual y la selección de perfil por paquete.

Intenté `:app:compileDebugJavaWithJavac` en Pasajero. El wrapper no pudo descargar Gradle 8.14.3 por `Network is unreachable`. No se generó ni publicó APK/AAB; no hubo dispositivo/emulador Android disponible para comprobar el salto real.

El esquema personalizado ofrece un botón de regreso explícito. Chrome puede impedir un intento automático sin gesto; no se garantiza apertura automática en todas sus versiones. Para Android App Links HTTPS verificados se requieren los certificados de firma efectivos de Play y su asociación assetlinks, además de una nueva versión nativa. No se publicaron certificados supuestos.

## Verificación

25 pruebas aprobadas: retorno y validación de Stripe (19), reportes/compatibilidad de pagos y escala dinámica. Se rechazaron otra cuenta, producto/ambiente incorrectos y session IDs inválidos; sesiones abiertas, caducadas o pendientes no muestran éxito.

HTTP 200 en la página de retorno y los módulos publicados; cliente Supabase conservó SHA1 `0434987318ec2e971fc652f9aa5537041a74bded`. Solicitud de confirmación sin sesión devuelve HTTP 401. Se comprobaron visualmente los enlaces de Drive y Pasajero en Chrome de escritorio.

No se introdujo una tarjeta, no se autorizó un pago ni se completó un alta de cuenta financiera durante esta revisión. Falta la prueba final en un Android actualizado: Guardar/autorizar tarjeta → regresar → tarjeta visible; completar/salir de onboarding Drive → perfil con estado real; repetir cancelación y requisitos pendientes.

## Referencias técnicas

- Chrome Intents y restricciones de gesto: https://developer.chrome.com/docs/android/intents
- Android deep links y manifiesto: https://developer.android.com/training/app-links/create-deeplinks
- Asociación de certificados Android: https://developer.android.com/training/app-links/configure-assetlinks

Rollback web disponible en la producción anterior `dpl_pkDMzA54FB75xBTxQan1R1PAGoQQ`; rollback Edge al contenido v25 conservado en el historial de Supabase/repo. No se alteraron tarifas, cobros existentes ni términos aceptados.
