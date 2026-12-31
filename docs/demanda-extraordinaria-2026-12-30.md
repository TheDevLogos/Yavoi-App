# Alta demanda extraordinaria y avisos — Yavoi!

Implementación: 30 de diciembre de 2026. Proyecto Supabase Yavoi! asjlyureqokifjkpdwgc.

## Estado

Aplicadas en producción las migraciones extraordinary_demand_five_minute_notices y refine_demand_notice_lifecycle. Función push-communications activa en versión 36. Cron confirmado en */5 * * * *, con ejecución correcta observada a las 13:20 Chihuahua. No había demanda extraordinaria activa al verificar.

## Nuevas condiciones

La ventana es móvil de 15 minutos por zona geográfica existente. Se cuentan pasajeros distintos con solicitudes válidas; se excluyen cancelaciones, solicitudes de pago aún no activadas y programaciones que todavía no corresponden. Repetir solicitudes desde una cuenta no aumenta el contador de pasajeros.

El promedio histórico toma cuatro intervalos equivalentes: mismo día de la semana, horario y duración de las cuatro semanas anteriores, con referencia mínima de 4 pasajeros. Se consideran conductores aprobados, con cuenta y perfil activos, permiso vigente, conectados, con ubicación de menos de dos minutos, dentro de 2.5 km y sin viaje aceptado, llegado o en progreso. Los conductores ocupados no cuentan como oferta libre.

| Tarifa | Pasajeros distintos en 15 minutos | Frente a la referencia histórica | Pendientes mínimos | Relación pendientes/conductores libres |
|---|---:|---:|---:|---:|
| 1.15× | 8 | al menos 2 veces | 4 | al menos 2 por conductor |
| 1.25× | 12 | al menos 3 veces | 6 | al menos 3 por conductor |
| 1.50× | 20 | al menos 4 veces | 10 | al menos 4 por conductor |

Todas las condiciones de una fila deben cumplirse. Sin conductores se usa 1 como denominador protector, conservando los pendientes mínimos. Se respeta el máximo de multiplicador y los interruptores de activación existentes.

## Evaluación, cobro y terminación

La decisión se actualiza cada cinco minutos y la cotización consulta esa decisión vigente. En la primera revisión que deja de cumplir los requisitos se desactiva la zona, sin la espera anterior de diez minutos. Cuando termina el periodo global se publica un mensaje de terminación para conductores y se devuelve el acceso por turno al horario habitual. Si cambian las zonas o multiplicadores, se informa la situación vigente.

Las condiciones aceptadas de los viajes anteriores no cambian. Si el proceso de revisión se detiene, las decisiones de más de seis minutos dejan de incrementar las cotizaciones y de ampliar los turnos.

Los avisos vinculados a un periodo vencido se retiran de vigencia; el emisor vuelve a validar la demanda antes de despachar. Un aviso de terminación también se descarta si ya empezó otro periodo. Los push de alta demanda tienen TTL máximo de cinco minutos.

## Conductores y turnos

Durante una demanda vigente se amplía temporalmente el acceso de los turnos existentes y habilitados, incluidos matutinos y vespertinos, para poder conectarse fuera de su horario. No se cambia permanentemente la asignación de Operaciones, no se marca a nadie en línea y no se habilitan turnos desactivados por Operaciones. Continúan los controles de aprobación, cuenta, expediente, políticas y liquidación; no se elimina una suspensión ni una deuda para permitir conexión. El conductor decide si se conecta. La normalización no altera la tarifa de un viaje ya aceptado.

## Yavoi! Pasajero

El backend comprueba la demanda cuando la app consulta bootstrap al abrir o actualizar su sesión. Durante un periodo activo crea un mensaje personal en Inbox y encola su push; respeta la preferencia de avisos de demanda del usuario y el permiso del dispositivo.

Título: Alta demanda: revisa tu cotización 📍

Texto: Hay alta demanda de servicio en algunas zonas. Las cotizaciones pueden ajustarse temporalmente para favorecer una atención rápida mientras dura este periodo. Revisa el precio antes de confirmar tu viaje.

El texto dice algunas zonas porque el incremento se decide por zona, no para toda la ciudad. No promete un tiempo de recogida. Se conserva un único mensaje por persona y periodo: al volver a entrar se renueva su vigencia en Inbox sin repetir el push. La verificación adicional al volver del segundo plano está incluida en el código frontend de la rama del PR 7; esa parte requiere integrar y distribuir el frontend actualizado.

## Validación

12 pruebas superadas en PostgreSQL aislado y política de mensajes:

- Tres solicitudes no activan incremento.
- Repeticiones de una sola cuenta no activan incremento.
- Umbrales 8/12/20 y 1.15/1.25/1.50 correctos.
- Mayor promedio histórico evita activación fácil.
- Suficiente oferta disponible evita incremento.
- Conductores ocupados se excluyen.
- Cotización usa sólo decisiones revisadas y vigentes.
- Conexión fuera del turno es temporal.
- Un mensaje personal por periodo, sin repetir push al refrescar.
- Control de acceso del servicio de validación.
- Retorno a tarifa normal y mensaje de terminación.
- Decisiones vencidas y avisos contradictorios se descartan.

También se repitieron los controles existentes de 25 plantillas por perfil, preferencias y eliminación de recordatorios locales. Se verificaron los permisos de las funciones y el asesor de seguridad. No se fabricaron viajes ni demanda en producción ni se enviaron alertas falsas para probar las nuevas reglas.
