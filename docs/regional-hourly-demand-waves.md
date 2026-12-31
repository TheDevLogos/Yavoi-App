# Yavoi! — demanda regional por hora y olas de cercanía

> La escala de multiplicadores fue sustituida por [tarifa gradual y estadísticas de Operaciones](gentle-surge-operations-production.md). Se conservan la ventana regional por hora y las olas de cercanía.

Implementado el 30 de diciembre de 2026, hora de Chihuahua. Política `regional-hourly-v4`, aplicada en Supabase de producción. Este documento sustituye el cálculo por cuadrantes de 15 minutos de las versiones anteriores. Las 500 solicitudes son un escenario futuro de crecimiento, no una afirmación del tráfico actual.

## 1. Una decisión para toda la región

La unidad es toda la operación regional atendida por esta instancia de Yavoi!, con una ventana móvil de los últimos 60 minutos. Se suman las solicitudes válidas de toda la operación, aunque sus orígenes estén en distintos cuadrantes. Los cuadrantes ya no deciden el multiplicador. Las nuevas cotizaciones consultan una misma decisión regional almacenada.

Se cuentan servicios distintos, incluidos varios viajes legítimos completados por una persona durante la hora. La base de datos ya impide duplicar la misma petición por `request_key` y mantiene una sola solicitud activa por pasajero. Se excluyen cancelaciones, pagos sin activar y viajes programados todavía no liberados. El nuevo campo `demand_requested_at` registra cuándo entra realmente una solicitud al despacho; evita tratar como antigua una reservación creada días antes pero liberada hoy. Para los registros anteriores se usa su fecha de creación.

Los pendientes se revisan incluso si su espera supera una hora, para no hacerlos desaparecer artificialmente del cálculo. Por eso, si existiera un rezago muy antiguo, el porcentaje pendientes/solicitudes de la última hora podría superar 100%.

El alcance regional actual comprende la operación de esta instancia, sin agregar nuevas ciudades ni inventar un polígono de cobertura. Si en el futuro se operan regiones independientes dentro de la misma base de datos, se deberá separar su pertenencia antes de combinar sus demandas. Los radios de búsqueda de conductores son otra función y no determinan el área de cálculo de la tarifa.

## 2. Referencia de crecimiento y capacidad por hora

B, solicitudes habituales por hora, es el mayor valor entre:

- Percentil 80 de los intervalos equivalentes con actividad de las ocho semanas previas: mismo día y hora local.
- Solicitudes de la hora anterior a la ventana actual.
- Un piso de 20 solicitudes por hora, que evita porcentajes exagerados cuando la operación apenas comienza.

A es el número de conductores autorizados, conectados y con señal reciente que pueden aceptar un servicio: libres sin asignaciones más conductores con un viaje actual y ninguna reserva. Un viaje actual más una reserva equivale a ocupado y no añade otra plaza disponible.

La capacidad estimada C se calcula como `A × 60 / T`, donde T es la mediana de minutos por servicio, con recogida, observada en los últimos 14 días. Se toma la aceptación del viaje actual o la promoción de su reserva y la conclusión. Si falta ese dato se usa la duración estimada de recogida más recorrido; sin muestras se parte de 30 minutos. La mediana se acota entre 10 y 90 minutos. Es una estimación operativa, no una promesa de atención ni una medición exacta de cuánto puede trabajar cada conductor.

Así, 60 conductores disponibles y servicios de 30 minutos representan aproximadamente 120 servicios por hora. Si el ciclo baja a 20 minutos, representan 180; si sube a 60 minutos, representan 60.

## 3. Reglas conjuntas de tarifa

R = solicitudes válidas de la última hora; P = pendientes sin asignación; A = conductores con capacidad para una nueva asignación; B = volumen habitual por hora; C = capacidad estimada por hora.

| Tarifa | Solicitudes/hora | Carga frente a capacidad | Pendientes mínimos | Espera acumulada |
|---|---|---|---|---|
| 1.15× | R ≥ máximo(15, 150% de B) | R ≥ 115% de C | P ≥ máximo(5, 10% de R, 100% de A) | Al menos máximo(3, 25% de P) esperan 5 min |
| 1.25× | R ≥ máximo(25, 175% de B) | R ≥ 135% de C | P ≥ máximo(8, 15% de R, 150% de A) | Al menos máximo(4, 25% de P) esperan 8 min |
| 1.50× | R ≥ máximo(40, 225% de B) | R ≥ 160% de C | P ≥ máximo(12, 25% de R, 200% de A) | Al menos máximo(5, 25% de P) esperan 12 min |

Deben cumplirse todas las condiciones de una fila. Los mínimos fraccionarios se redondean hacia arriba. 150% de B significa 50% más que el volumen habitual; 175% significa 75% más y 225% significa 125% más. La regla toma la fila más alta que cumpla y respeta los interruptores y el máximo configurado.

La escala de volumen se adapta a cualquier etapa:

| Volumen habitual B / hora | R mínimo para evaluar 1.15× | Para evaluar 1.25× | Para evaluar 1.50× |
|---:|---:|---:|---:|
| 20 | 30 | 35 | 45 |
| 40 | 60 | 70 | 90 |
| 100 | 150 | 175 | 225 |
| 500 | 750 | 875 | 1,125 |
| 2,000 | 3,000 | 3,500 | 4,500 |

Esta tabla solo muestra el requisito de volumen; todavía deben cumplirse capacidad, pendientes, espera y confirmación. No se activan tarifas por llegar a una cifra absoluta, ni por ser hora pico. Se evalúa cada cinco minutos y se exigen dos revisiones consecutivas para activar o subir. Si deja de cumplir, baja o termina en la siguiente revisión. Una decisión sin actualización durante más de seis minutos pierde efecto. Los precios de viajes aceptados se conservan.

## 4. Ejemplos

- R=120/h, B=60/h, A=60 y T=30 minutos: C=120/h. No activa tarifa dinámica, porque la carga es 100% de C; no alcanza ni el mínimo de 115%, aunque el volumen haya duplicado su referencia.
- R=120/h, B=60/h, A=30 y T=30: C=60/h. Si P=45 y al menos 12 esperan ocho minutos, la propuesta es 1.25×. Requiere confirmación en la siguiente evaluación. No alcanza 1.50× porque 120 es menor que 225% de 60 (=135).
- R=500/h y B=500/h: tarifa normal por volumen habitual. Esta cifra es un escenario de crecimiento futuro; no describe la demanda actual.
- R=500/h, B=200/h, A=50 y C=200/h: con P=125 y al menos 32 esperando doce minutos, podría aplicar 1.50× después de dos evaluaciones. Si no hay espera o se atienden las solicitudes, no cumple la regla.

## 5. Olas desde el origen del pasajero

Se conserva el modelo de una oferta activa por solicitud; las oportunidades avanzan entre conductores elegibles, priorizando la menor distancia real por línea recta al origen del pasajero. No se difunden simultáneamente a toda la flotilla. La preferencia de conductor solo desempata cercanía y el tipo de conductor no adelanta a uno más lejano.

| Antigüedad de búsqueda | Radio máximo |
|---|---:|
| 0–6 segundos | 500 m |
| 7–13 | 1 km |
| 14–20 | 1.5 km |
| 21–27 | 2 km |
| 28–34 | 3 km |
| 35–41 | 5 km |
| 42–48 | 10 km |
| 49–55 | 20 km |
| 56–62 | 40 km |
| Desde 63 | Búsqueda ampliada, manteniendo cercanía como prioridad |

Cada oferta mantiene los siete segundos existentes de respuesta. Se conservan permiso, cuenta activa, señal reciente, condiciones de género/accesibilidad, requisitos Stripe y límite de una reserva. Una misma pareja solicitud/conductor no se repite antes de 90 segundos. La ampliación depende de la antigüedad de búsqueda y se aplica cuando el despachador vuelve a revisar la solicitud; el respaldo del servidor trabaja cada diez segundos y las consultas/actualizaciones de presencia también impulsan la búsqueda. Por tanto, los intervalos de la tabla son criterios de radio, no una garantía de entrega exacta al segundo.

Todas las versiones de entrada del despachador delegan a la misma política, para que un rechazo o una reconexión no utilicen la búsqueda antigua sin radios.

## 6. Cola de despacho y corrección de reserva

Se agregó una cola privada con próxima revisión e intentos por solicitud. Se procesan lotes de 100 pendientes vencidos, con orden de revisión y bloqueo coordinado. Las solicitudes recién revisadas esperan su próximo turno; así no se evalúan siempre las primeras 50 mientras las demás quedan sin oportunidad. El respaldo automático está activo cada diez segundos; las señales de conductores y consultas de ofertas también procesan lotes.

La revisión encontró un índice heredado `one_active_trip_per_driver` que impedía guardar cualquier segundo viaje, aunque la función ya permitía reservarlo. Fue reemplazado por dos restricciones: un único servicio actual y una única reserva por conductor. Se probó el caso con el índice heredado presente y la migración nueva aplicada. Se conserva la promoción de la reserva al terminar o cancelar el viaje anterior. La aceptación y el rechazo toman primero el bloqueo del viaje, para mantener un orden consistente con el despacho.

## 7. Mensajes y verificación

Los avisos de alta demanda a conductores y pasajeros ahora describen una demanda regional. Se mantiene su validación de vigencia y la comunicación de normalización. No se envió una alerta falsa para probar esta actualización.

33 pruebas específicas superadas, incluidas las migraciones anteriores y 8 pruebas de la política nueva con sus subpruebas. Cubren porcentajes en distintas etapas, suma regional entre cuadrantes, viajes legítimos repetidos, capacidad horaria, índices de reserva reales, 500 m y 1 km con distancia haversine, cercanía frente a preferencia/tipo, recorrido de 500 pendientes sin repetir el primer lote y cotizaciones regionales consistentes.

En producción se verificaron las funciones instaladas, índices, permisos privados, política regional y proceso de búsqueda con ejecución exitosa. La revisión de demanda sigue programada cada cinco minutos; la búsqueda tiene respaldo cada diez segundos. Al verificar no había incremento activo. La revisión de seguridad no añadió advertencias públicas: las dos tablas nuevas son privadas, con RLS y sin acceso de clientes.

No se hizo una prueba de carga con 500 dispositivos simultáneos ni una prueba de carretera. Los escenarios de crecimiento se verificaron en PostgreSQL aislado; no se fabricaron solicitudes en producción. Esta actualización del servidor no depende de Vercel; el botón visual de habilitación extraordinaria preparado en la etapa anterior sigue pendiente de publicar.

Migración: `supabase/migrations/20261231001518_regional_hourly_demand_proximity_waves.sql`.
Pruebas: `tests/regional-demand-waves.test.mjs`.
Repositorio: https://github.com/TheDevLogos/Yavoi-App/pull/7
