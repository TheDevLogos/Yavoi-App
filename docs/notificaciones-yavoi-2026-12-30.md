# Yavoi! — avisos informativos y alta demanda

Revisión: 30 de diciembre de 2026. Zona horaria: America/Chihuahua.

## Cambios aplicados en producción

- Proyecto Supabase Yavoi!: asjlyureqokifjkpdwgc.
- 25 plantillas activas para pasajeros y 25 para conductores; 20 plantillas anteriores desactivadas.
- Programación activa: 09:00 y 17:00 Chihuahua (15:00 y 23:00 UTC), dos avisos por perfil al día. Rotación de los 25 textos; cada franja publica un mensaje por audiencia en la cola existente.
- El comando usa bloqueo de transacción y comprobación de mensajes del mismo horario para evitar repetir una franja. Los avisos vencen a las cuatro horas.
- Se conserva la preferencia marketing_enabled: no se habilitaron novedades a quien no las aceptó. Al revisar había 9 pasajeros y 2 conductores con novedades activadas.
- Edge Function push-communications desplegada, versión 34: copia de demanda más clara y validación FCM sin entrega disponible para uso autorizado.
- Los mensajes informativos abren la Bandeja de Entrada.

## Alta demanda

- dynamic_enabled=true y dynamic_schedule_enabled=true; límite dynamic_max_bps=15000.
- La política compara solicitudes de la hora actual con el mismo tramo de ayer y de la semana anterior por zona. Requiere al menos tres solicitudes, aumento de al menos 50% sobre la referencia, solicitudes pendientes y relación con conductores disponibles.
- Multiplicadores previstos: 1.15×, 1.25× y 1.50×, sujetos al límite configurado.
- El proceso de demanda corre cada minuto y se observaron ejecuciones correctas. No había periodos de demanda activos durante la revisión. Habilitado no significa incremento vigente en este momento.
- El aviso se genera como mensaje de servicio para conductores y respeta demand_enabled. Los mensajes de demanda no forman parte de los dos avisos informativos diarios.
- Texto publicado: «{nombre}, ¡es momento de conectarte! 📈» / «Hay alta demanda en una zona de servicio y tarifa dinámica de {multiplicador}×. Conéctate para recibir ofertas: pueden tener una tarifa mayor. Revisa tu ganancia antes de aceptar; los ingresos dependen de cada viaje.»
- El multiplicador afecta la tarifa; no equivale a un incremento garantizado del ingreso neto.

## Verificación y límites

- Base de datos: confirmado el catálogo activo de 25 por audiencia y el cron activo.
- Consulta SQL de rotación para 25 días: 50 franjas por audiencia, 25 por la mañana y 25 por la tarde, recorriendo los 25 textos.
- PostgreSQL EXPLAIN aceptó el comando de publicación y encolado.
- Cuatro pruebas automatizadas superadas: catálogo, preferencias, multiplicador en mensaje y eliminación de avisos locales.
- Firebase: prueba HTTP v1 validate_only autorizada y completada con HTTP 200 en el proyecto yavoi-4a7af. De 29 registros se aceptaron 16: 12 de Pasajero y 4 de Drive. Se depuraron los 13 registros UNREGISTERED (5 de Pasajero y 8 de Drive), sin errores de limpieza. Permanecen los 16 registros aceptados; no equivalen a usuarios únicos.
- La validación y depuración concluyeron después de la autorización específica del usuario. Ambas respuestas indicaron validate_only=true y sent=0. La credencial fue aceptada por Firebase, pero no se probó la entrega ni la visualización en un teléfono.
- Ruteo verificado: cero registros asociados a un rol incompatible. Los registros vigentes pertenecen a 11 perfiles de Pasajero y 2 de Drive. Según sus preferencias actuales, son elegibles para novedades 2 registros de Pasajero y 4 de Drive; no se forzó la activación a otros usuarios.
- El cron informativo continúa activo (09:00 y 17:00 Chihuahua), igual que los procesos de demanda y entrega. Aún no había una ejecución de la nueva franja para comprobar entrega programada real.
- La nueva opción de mantenimiento elimina solo registros que FCM reporte como UNREGISTERED y comprueba ID y token para evitar borrar un registro renovado en paralelo.
- Los avisos de la captura provienen de AlarmManager local cada cuatro horas, no de las nuevas plantillas de Supabase. Se corrigieron el código web, el plugin y el receptor de ambas apps para cancelar esas alarmas y utilizar FCM. Esta parte requiere compilar, distribuir e instalar versiones nuevas. Las instalaciones anteriores pueden seguir mostrando los avisos locales.
- No se alteraron tarifas, viajes, pagos ni preferencias de los usuarios.
- El asesor de seguridad devolvió avisos preexistentes sobre funciones de finanzas y protección de contraseñas. No se modificaron esos módulos.

## Catálogo Yavoi! Pasajero

| # | Título | Mensaje |
|---|---|---|
| 1 | ¡Tus planes empiezan aquí! 📍 | Para el trabajo, las compras o una visita: abre Yavoi! y consulta las opciones para tu próxima salida. |
| 2 | Conoce lo que Yavoi! tiene para ti ✨ | Date una vuelta por la app y descubre sus herramientas, consejos y avisos. |
| 3 | Tus lugares, a la mano 🏠 | Guarda casa, trabajo o tus destinos frecuentes para encontrarlos más fácil al preparar una salida. |
| 4 | Muévete con información clara 💡 | Consulta cómo se calcula la tarifa y revisa el total antes de confirmar una solicitud. |
| 5 | Una cuenta al día ayuda 🙌 | Revisa tu nombre, teléfono y datos de perfil para mantener tu cuenta actualizada. |
| 6 | Tu seguridad merece un momento 🛡️ | Conoce las herramientas y recomendaciones de seguridad disponibles desde tu perfil. |
| 7 | Que alguien de confianza esté cerca 💛 | Revisa tu contacto de emergencia y mantén sus datos actualizados. |
| 8 | Tus puntos también cuentan 🎉 | Entra a Recompensas y conoce tus puntos, requisitos y beneficios disponibles. |
| 9 | Un beneficio puede estar esperándote 🎁 | Explora Recompensas y revisa las condiciones de cada opción antes de elegir. |
| 10 | Lo bueno se comparte 🤝 | Conoce la sección de invitaciones y revisa cómo funcionan los referidos en Yavoi!. |
| 11 | Planea con un poco de tiempo 🗓️ | Explora las opciones para organizar tus próximas salidas desde Yavoi!. |
| 12 | Tu historial tiene respuestas 📋 | En Mis viajes puedes consultar los detalles de tus servicios anteriores. |
| 13 | ¿Una duda? Empieza por aquí 💬 | Consulta la ayuda y las opciones de contacto disponibles en Yavoi!. |
| 14 | Enterarte es más fácil 📬 | Visita tu Bandeja de Entrada para conocer avisos y novedades de Yavoi!. |
| 15 | Tus avisos, a tu gusto 🔔 | Revisa tus preferencias de notificaciones y elige si quieres recibir novedades. |
| 16 | Cuida el acceso a tu cuenta 🔐 | Evita compartir contraseñas o códigos de acceso. Tu cuenta es personal. |
| 17 | Un buen punto de encuentro ayuda 📍 | Al planear una salida, elige un lugar seguro donde un vehículo pueda detenerse. |
| 18 | Conoce tus opciones de pago 💳 | Revisa los métodos disponibles en tu perfil y cómo funciona cada uno. |
| 19 | Una tarifa que puede cambiar 💡 | Cuando aumenta la demanda, la tarifa puede subir. Consulta siempre la cotización vigente. |
| 20 | Tu opinión nos ayuda a mejorar 💛 | Comparte tus comentarios desde los canales de atención de Yavoi!. |
| 21 | Tu privacidad también importa 🔒 | Consulta el aviso de privacidad y conoce cómo se utilizan tus datos. |
| 22 | Conoce las reglas con calma 📖 | Las condiciones del servicio están disponibles para que las consultes cuando lo necesites. |
| 23 | Haz espacio para tus planes ☀️ | ¿Tienes una salida pendiente? Abre Yavoi! y conoce las opciones disponibles. |
| 24 | Un detalle que facilita tu salida 📱 | Revisa que Yavoi! tenga los permisos necesarios para ubicar tu punto de salida. |
| 25 | Sigamos moviéndonos juntos 💛 | Gracias por ser parte de Yavoi! Entra a la app y mantente al tanto de sus novedades. |

## Catálogo Yavoi! Drive

| # | Título | Mensaje |
|---|---|---|
| 1 | Tu próxima jornada empieza contigo 🚗 | Cuando estés listo y estacionado, abre Drive y revisa tu disponibilidad para recibir solicitudes. |
| 2 | Conoce mejor tu Drive ✨ | Explora tus herramientas, ingresos y avisos antes de salir. Unos minutos pueden ayudarte a organizarte. |
| 3 | Tus ingresos, más claros 💰 | Consulta en Mis ingresos los movimientos y detalles de tus ganancias. |
| 4 | Efectivo y tarjeta, cada uno en su lugar 📊 | Revisa por separado los cobros en efectivo y los pagos electrónicos en tu resumen. |
| 5 | Planea tu jornada a tu ritmo 🗓️ | Organiza tus horarios y descansos. Tú decides cuándo ponerte disponible. |
| 6 | Tu perfil también da confianza 📸 | Mantén actualizados tu foto y los datos de tu vehículo para que puedan reconocerte. |
| 7 | Documentos al día, menos pendientes 📋 | Revisa las vigencias de tu licencia, seguro y documentos desde tu perfil. |
| 8 | Tu Bandeja tiene información útil 📬 | Consulta los avisos de Operaciones y atiende los pendientes de tu cuenta. |
| 9 | Tu esfuerzo también suma 🎉 | Entra a Recompensas para consultar puntos, avances y beneficios disponibles. |
| 10 | Ponle nombre a tu siguiente meta 🎯 | Explora las opciones de Recompensas y revisa sus requisitos antes de elegir un beneficio. |
| 11 | Conoce la tarifa por demanda 📈 | Si aumentan las solicitudes, algunas zonas pueden tener tarifa dinámica. Revisa siempre la ganancia de cada oferta. |
| 12 | Conectarte ayuda a mover la ciudad 💛 | Cuando estés listo, ponte disponible en Drive y participa en las solicitudes que recibas. |
| 13 | Tu ganancia merece una revisión 💡 | Consulta el desglose de cada oferta: tarifa, comisión e impuestos. Decide con información clara. |
| 14 | Una pausa también es parte del camino ☕ | Planea descansos, toma agua y detente si te sientes cansado. Tu bienestar es primero. |
| 15 | Antes de salir, revisa tu unidad 🔧 | Llantas, luces, frenos y combustible: una revisión puede ayudarte a preparar mejor tu jornada. |
| 16 | Primero estaciona, después revisa 🛡️ | Para consultar mensajes o cambiar datos en Drive, detente en un lugar seguro. |
| 17 | Un trato amable se recuerda 🙌 | El respeto y una comunicación clara ayudan a dar una mejor experiencia. |
| 18 | Que tu unidad dé una buena impresión ✨ | Un espacio limpio y cómodo hace la diferencia. Prepáralo antes de conectarte. |
| 19 | Tu ubicación ayuda a encontrarte 📍 | Revisa los permisos de ubicación de Drive antes de comenzar tu jornada. |
| 20 | Mantén tus alertas listas 🔔 | Revisa los permisos de notificaciones para enterarte de solicitudes y avisos importantes. |
| 21 | Revisa tu resumen con calma 📊 | Consulta tus servicios anteriores y sus detalles para llevar mejor el control de tu actividad. |
| 22 | Tu cuenta es personal 🔐 | No compartas contraseñas ni códigos. Revisa tus datos y cuida el acceso a Drive. |
| 23 | ¿Necesitas orientación? 💬 | Consulta la ayuda y los canales de atención de Yavoi! desde la app. |
| 24 | Seguridad que se prepara 🛡️ | Conoce las recomendaciones de seguridad y revisa tu contacto de emergencia antes de salir. |
| 25 | Gracias por mover a nuestra comunidad 💛 | Tu tiempo y tu trabajo cuentan. Mantente al tanto de los avisos y novedades en Drive. |