# Yavoi! — capacidad, una reserva y demanda escalable

> Política histórica. El cálculo vigente fue sustituido por [demanda regional por hora y olas de cercanía](regional-hourly-demand-waves.md).

Actualización: 30 de diciembre de 2026, hora de Chihuahua.

## Estado comprobado

La migración `scalable_demand_single_reservation` está aplicada en el proyecto Supabase Yavoi! de producción. La regla del servidor limita las asignaciones activas a dos por conductor: un servicio actual y una reserva. La revisión automática está habilitada cada cinco minutos. Al verificar no había periodos con tarifa dinámica ni viajes asignados activos; los dos conductores autorizados estaban sin conexión reciente y los otros dos continuaban pendientes de autorización. No se crearon solicitudes falsas ni se aplicaron aumentos para probar en producción.

El código de interfaz está preparado para mostrar los estados y los botones en Flotilla y Mapa de Operaciones. Su publicación en producción sigue pendiente: el conector de Vercel devuelve 403 para el equipo de yavoi-app y el navegador disponible solicita inicio de sesión. También debe verificarse que el código base publicado conserve las integraciones recientes de Stripe antes de sustituirlo. Compilar o guardar el código en GitHub no equivale a publicar la interfaz.

## Capacidad de cada conductor

| Estado | Asignaciones activas | Capacidad para una nueva solicitud |
|---|---:|---|
| Libre | 0 | Puede recibir su siguiente servicio |
| Disponible para reserva | 1 servicio actual, sin reserva | Puede aceptar una única reserva |
| Ocupado | Servicio actual + una reserva | No puede aceptar otra |
| Desconectado / señal vencida | Cualquiera | No se cuenta como disponible |
| Fuera de horario o sin autorización | Cualquiera | No se cuenta como disponible |

La oferta disponible suma libres y disponibles para reserva, una plaza por persona. No confunde una reserva posible con recogida inmediata. Se exige autorización vigente, cuenta activa, turno habilitado, señal de ubicación de menos de un minuto y cercanía de hasta 2.5 km a la zona evaluada. Se conserva la compatibilidad de categoría, género/accesibilidad y la habilitación Stripe donde corresponda. No se impone un límite por fase o distancia restante del servicio actual para aceptar la reserva.

La aceptación bloquea la fila del conductor para evitar que dos ofertas simultáneas excedan el límite. La reserva apunta al viaje anterior; no puede iniciarse antes de su conclusión o cancelación. Después se convierte en el siguiente servicio activo. No se cancelan reservas históricas existentes para imponer el nuevo límite.

## Botón de Operaciones

La acción preparada permite habilitar a todos los conductores elegibles o a uno individualmente durante 30, 60 o 120 minutos fuera de su horario. Requiere cuenta administrativa con segundo factor, registra el motivo y conserva una auditoría. Envía Inbox y encola push personal para que abran Drive.

Solo marca conectado a un conductor si tiene señal reciente del dispositivo. Un teléfono apagado o sin señal no aparece artificialmente libre. No elimina bloqueos por documentación, permisos, cuenta o liquidación, no aprueba expedientes pendientes y no crea horarios inexistentes o desactivados. Al vencer la habilitación vuelve a regir el horario habitual, salvo que otro periodo vigente autorice conexión extraordinaria. El botón está implementado, pero todavía no publicado en la interfaz de producción.

## Cálculo escalable de demanda

Se evalúa por zona con ventana móvil de 15 minutos, contando pasajeros distintos con solicitudes válidas. Repetir solicitudes desde una cuenta no incrementa el contador. Cancelaciones, pagos no activados y viajes programados aún no vencidos quedan fuera.

La referencia B es el mayor de: percentil 80 de los intervalos equivalentes con actividad de las ocho semanas anteriores, volumen de pasajeros distintos de la hora anterior dividido entre cuatro y piso de ocho. La referencia se adapta al crecimiento de cada zona. Una hora pico habitual con 500 solicitudes por hora equivale aproximadamente a 125 por intervalo de 15 minutos y no produce por sí sola un aumento.

Además se revisan P: pasajeros pendientes sin asignar de los últimos 30 minutos, A: conductores libres o con una reserva disponible y W: pasajeros pendientes con una espera mínima. Las siguientes condiciones son conjuntas; se toma la mayor fila que cumpla todas.

| Multiplicador | Solicitudes distintas R / 15 min | Pendientes P mínimos | Espera mínima de una parte de los pendientes |
|---|---|---|---|
| 1.15× | R ≥ máximo(12, 1.5 × B) | P ≥ máximo(5, 20% de R, 1.5 × A) | Al menos máximo(3, 25% de P) esperan 5 minutos |
| 1.25× | R ≥ máximo(18, 2 × B) | P ≥ máximo(8, 30% de R, 2 × A) | Al menos máximo(4, 25% de P) esperan 8 minutos |
| 1.50× | R ≥ máximo(25, 2.5 × B) | P ≥ máximo(12, 40% de R, 3 × A) | Al menos máximo(5, 25% de P) esperan 12 minutos |

Los mínimos fraccionarios se redondean hacia arriba. También se respetan los interruptores de activación y el máximo configurado, actualmente 1.50×.

Activar o subir requiere dos evaluaciones consecutivas separadas por cinco minutos. Refrescar varias veces dentro del mismo bloque no cuenta como una segunda evaluación. Si deja de cumplir, el aumento baja o termina en la siguiente revisión, sin exigir otras dos confirmaciones. Si falla el programador, una decisión de más de seis minutos pierde efecto sobre las nuevas cotizaciones. Las tarifas de viajes ya aceptados se conservan.

Las comunicaciones automáticas de inicio y terminación existentes siguen vinculadas a esta decisión del servidor. Los avisos de pasajeros al entrar a la app siguen sujetos a un periodo realmente vigente. No se emitió un aviso falso de alta demanda en esta actualización.

## Ejemplos

- 500 solicitudes por hora habituales, B=125 y R=125 en 15 minutos: tarifa normal aunque sea hora pico. No se supera el incremento relativo requerido.
- R=120, B=60 y A=60. Si solo quedan 60 pendientes, tarifa normal: hay capacidad para distribuirlos y no se cumplen los mínimos de desequilibrio.
- Con R=120, B=60, A=60, P=120 y al menos 30 pendientes esperando ocho minutos, la propuesta sería 1.25×. Aún debe repetirse en la siguiente revisión. El 1.50× no cumple porque requeriría R≥150 y P≥180.
- R=500 en 15 minutos, B=125, A=60, P=250 y al menos 63 esperando doce minutos: podría llegar a 1.50× tras confirmación. Si las solicitudes se atienden rápido y no hay espera acumulada, permanece en tarifa normal.

## Pruebas y límites

25 pruebas específicas superadas: 7 de la política nueva, incluidas sus subpruebas, y 18 de migraciones/políticas anteriores. Se probaron fases aceptado/llegada/en curso, rechazo de segunda reserva, promoción de cola, oferta libre y reservable, historial de ocho semanas, referencia reciente con 500 solicitudes, repeticiones desde una cuenta, confirmación en dos bloques, normalización, permisos MFA, vencimiento y dispositivos sin señal. Compilación Vite correcta.

Son pruebas funcionales con PostgreSQL aislado y verificación de configuración real. No equivalen a una prueba de carga con 500 dispositivos simultáneos. El cálculo usa índice por zona y fecha y una decisión almacenada cada cinco minutos para que cada cotización no repita todo el análisis histórico. Al crecer conviene medir tiempos reales, distribución de solicitudes y espera, y ajustar con esa evidencia.

Migración: `supabase/migrations/20261230235604_scalable_demand_single_reservation.sql`.
Prueba nueva: `tests/scalable-demand.test.mjs`.
Interfaz preparada: `src/portal.js`.
Repositorio: https://github.com/TheDevLogos/Yavoi-App/pull/7
