# Yavoi! — escala hasta 1.25× y corrección de alta de tarjetas

30 de diciembre de 2026, hora de Chihuahua. Cambios aplicados en producción.

## Escala vigente

Migración aplicada: `20261231045802_surge_steps_five_to_twentyfive.sql`.

| Multiplicador | Incremento | Viaje original de $100 |
|---|---:|---:|
| 1.00× | Sin incremento | $100 |
| 1.05× | 5% | $105 |
| 1.10× | 10% | $110 |
| 1.15× | 15% | $115 |
| 1.20× | 20% | $120 |
| 1.25× | 25% | $125 |

El máximo configurado en producción es 1.25×. La confirmación inicial sigue requiriendo dos evaluaciones consecutivas. Después solo se puede avanzar un nivel por bloque de cinco minutos, aunque se actualice o consulte varias veces dentro del mismo bloque. Si mejora la situación, el descenso o terminación no tiene que recorrer todos los niveles. Las condiciones de los viajes ya guardados no se reescriben.

La decisión sigue tomando solicitudes válidas de toda la operación regional en los últimos 60 minutos, volumen habitual, capacidad estimada de conductores, pendientes y espera. La búsqueda de ofertas desde 500 metros sigue separada de este cálculo.

R = solicitudes válidas por hora; B = referencia habitual regional, con piso de 20; C = capacidad estimada por hora; A = conductores libres o con un viaje actual sin reserva; P = pendientes sin asignación.

| Nivel objetivo | Solicitudes R | Carga mínima sobre C | Pendientes P | Espera de una parte de los pendientes |
|---|---|---|---|---|
| 1.05× | máximo(15, 150% de B) | 115% | máximo(5, 10% de R, 100% de A) | máximo(3, 25% de P) esperan 5 minutos |
| 1.10× | máximo(20, 170% de B) | 125% | máximo(6, 12% de R, 125% de A) | máximo(3, 25% de P) esperan 5 minutos |
| 1.15× | máximo(25, 190% de B) | 135% | máximo(8, 15% de R, 150% de A) | máximo(4, 25% de P) esperan 8 minutos |
| 1.20× | máximo(30, 210% de B) | 145% | máximo(10, 20% de R, 175% de A) | máximo(4, 25% de P) esperan 8 minutos |
| 1.25× | máximo(40, 230% de B) | 160% | máximo(12, 25% de R, 200% de A) | máximo(5, 25% de P) esperan 12 minutos |

Todas las condiciones de la fila se exigen conjuntamente y los mínimos fraccionarios se redondean hacia arriba. El nivel objetivo puede ser superior al que se aplica inicialmente; la subida gradual controla el nivel efectivo. Llegar a una cifra absoluta de solicitudes no activa por sí solo una tarifa dinámica.

## Ejemplos con 50, 100 y 200 solicitudes

Suponiendo servicios de 30 minutos, cada conductor disponible aporta aproximadamente dos servicios por hora. Es una estimación de capacidad.

| Solicitudes/h | Habitual B/h | Conductores A | Capacidad C/h | Pendientes P | Espera en el ejemplo | Nivel objetivo posible | Tarifa original $100 |
|---:|---:|---:|---:|---:|---|---:|---:|
| 50 | 30 | 10 | 20 | 10 | 3 personas esperan 5 minutos | 1.05× | $105 |
| 100 | 50 | 20 | 40 | 30 | 8 personas esperan 8 minutos | 1.15× | $115 |
| 200 | 80 | 25 | 50 | 60 | 15 personas esperan 12 minutos | 1.25× | $125 |

No se salta directamente al objetivo: el segundo escenario avanza 1.05 → 1.10 → 1.15 si persiste la presión; el tercero puede recorrer los cinco niveles. En cambio, con 25, 50 o 100 conductores disponibles, respectivamente, la capacidad estimada igualaría esas 50, 100 o 200 solicitudes y no se cumpliría la sobrecarga mínima: se mantendría tarifa normal.

## Causa exacta del botón Agregar tarjeta

Se confirmaron errores HTTP 502 del servicio de Yavoi! al intentar abrir el alta. El proveedor devolvía HTTP 400 `StripeInvalidRequestError`, indicando el parámetro `payment_method_types`.

La API Endive habilitada en Stripe eliminó ese parámetro al crear Checkout Sessions. Debe usarse `allowed_payment_method_types`. La documentación oficial confirma el cambio incompatible:

https://docs.stripe.com/changelog/endive/2026-09-30/remove-payment-method-types-checkout-sessions

La causa estaba en la creación de la sesión en el servidor, antes de que pudiera abrirse el formulario; no era falta de una tarjeta guardada ni un bloqueo de permisos del perfil en la prueba verificada.

## Corrección aplicada

La función `yavoi-stripe` quedó activa en producción en versión 25:

- Migró a `allowed_payment_method_types: ["card"]` tanto el Checkout de registro como el Checkout de pago de viajes.
- Conservó `payment_method_types` en la API separada de PaymentIntents, donde ese uso no era el parámetro obsoleto de Checkout.
- Versionó las claves de idempotencia de Checkout con `checkout-v2`. Esto permite recuperar intentos anteriores rechazados por los parámetros antiguos sin alterar las claves de cobros o repetir cargos.
- Conservó la reutilización de una sesión de registro todavía vigente.
- Corrigió la clasificación de `StripeInvalidRequestError` al cerrar un intento fallido de Checkout.
- Añadió a los registros de error únicamente el nombre validado del parámetro, sin valores de tarjeta ni credenciales.

La clave de idempotencia antigua también produjo un rechazo al probar la corrección con una solicitud previamente fallida. Se corrigió esa segunda causa y se verificó nuevamente con la solicitud pendiente real.

La autenticación del usuario, las firmas de webhooks, los secretos y la configuración de pagos se conservaron. El acceso temporal de diagnóstico protegido se retiró de la versión final; se comprobó que el código desplegado ya no lo contiene.

## Validación real y alcance

Se creó una sesión real en modo registro, no un cobro, para una solicitud de alta que ya había fallado. Stripe respondió correctamente con un enlace seguro de `checkout.stripe.com`. La sesión se guardó en la base de datos con estado pendiente y vencimiento válido.

El enlace se abrió en Chrome y se verificaron los campos de número de tarjeta, vencimiento, código de seguridad, titular y país, además del botón Guardar. Stripe ofreció primero Link; al elegir continuar sin Link mostró la captura de tarjeta. No se introdujeron datos de tarjeta, no se pulsó Guardar ni se efectuó un cobro. Por tanto, se comprobó la creación, persistencia y apertura del formulario; la vinculación final de una tarjeta real requiere que su titular complete y confirme sus datos.

El retorno al perfil conserva la sincronización existente de tarjetas del cliente Stripe. La app guarda referencias y datos resumidos, no el número completo ni CVC. Esta corrección del servidor se aplica al flujo actual de Agregar tarjeta; no requirió sustituir el frontend publicado ni generar una nueva distribución Android.

Pasaron 46 pruebas específicas, incluidas la nueva escala, confirmación gradual, escenarios de capacidad, sesiones reutilizables, parámetros modernos, claves versionadas, preservación de la ruta PaymentIntent y las verificaciones anteriores de Operaciones, cola y avisos. Los procesos programados de demanda y conciliación Stripe también registraron ejecución correcta. Al verificar la nueva escala no había tarifa dinámica activa.

## Archivos y seguimiento

- Migración: `supabase/migrations/20261231045802_surge_steps_five_to_twentyfive.sql`.
- Función final: `supabase/functions/yavoi-stripe/index.ts` y `stripeDomain.mjs`.
- Pruebas: `tests/surge-five-to-twentyfive.test.mjs` y `tests/stripe-setup-checkout.test.mjs`.
- Seguimiento: https://github.com/TheDevLogos/Yavoi-App/pull/7

Se mantiene la publicación web de la etapa anterior y su manifiesto de preservación de Stripe. Este documento sustituye la escala máxima de 15% del informe anterior.
