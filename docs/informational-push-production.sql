-- Applied 2026-12-30 to Yavoi! production. No new tables or functions.
begin;
update public.push_notification_templates set active=false;
insert into public.push_notification_templates(id,audience,title,body,target,priority,active) values
('info-passenger-01','passenger','¡Tus planes empiezan aquí! 📍','Para el trabajo, las compras o una visita: abre Yavoi! y consulta las opciones para tu próxima salida.','inbox','normal',true),
('info-passenger-02','passenger','Conoce lo que Yavoi! tiene para ti ✨','Date una vuelta por la app y descubre sus herramientas, consejos y avisos.','inbox','normal',true),
('info-passenger-03','passenger','Tus lugares, a la mano 🏠','Guarda casa, trabajo o tus destinos frecuentes para encontrarlos más fácil al preparar una salida.','inbox','normal',true),
('info-passenger-04','passenger','Muévete con información clara 💡','Consulta cómo se calcula la tarifa y revisa el total antes de confirmar una solicitud.','inbox','normal',true),
('info-passenger-05','passenger','Una cuenta al día ayuda 🙌','Revisa tu nombre, teléfono y datos de perfil para mantener tu cuenta actualizada.','inbox','normal',true),
('info-passenger-06','passenger','Tu seguridad merece un momento 🛡️','Conoce las herramientas y recomendaciones de seguridad disponibles desde tu perfil.','inbox','normal',true),
('info-passenger-07','passenger','Que alguien de confianza esté cerca 💛','Revisa tu contacto de emergencia y mantén sus datos actualizados.','inbox','normal',true),
('info-passenger-08','passenger','Tus puntos también cuentan 🎉','Entra a Recompensas y conoce tus puntos, requisitos y beneficios disponibles.','inbox','normal',true),
('info-passenger-09','passenger','Un beneficio puede estar esperándote 🎁','Explora Recompensas y revisa las condiciones de cada opción antes de elegir.','inbox','normal',true),
('info-passenger-10','passenger','Lo bueno se comparte 🤝','Conoce la sección de invitaciones y revisa cómo funcionan los referidos en Yavoi!.','inbox','normal',true),
('info-passenger-11','passenger','Planea con un poco de tiempo 🗓️','Explora las opciones para organizar tus próximas salidas desde Yavoi!.','inbox','normal',true),
('info-passenger-12','passenger','Tu historial tiene respuestas 📋','En Mis viajes puedes consultar los detalles de tus servicios anteriores.','inbox','normal',true),
('info-passenger-13','passenger','¿Una duda? Empieza por aquí 💬','Consulta la ayuda y las opciones de contacto disponibles en Yavoi!.','inbox','normal',true),
('info-passenger-14','passenger','Enterarte es más fácil 📬','Visita tu Bandeja de Entrada para conocer avisos y novedades de Yavoi!.','inbox','normal',true),
('info-passenger-15','passenger','Tus avisos, a tu gusto 🔔','Revisa tus preferencias de notificaciones y elige si quieres recibir novedades.','inbox','normal',true),
('info-passenger-16','passenger','Cuida el acceso a tu cuenta 🔐','Evita compartir contraseñas o códigos de acceso. Tu cuenta es personal.','inbox','normal',true),
('info-passenger-17','passenger','Un buen punto de encuentro ayuda 📍','Al planear una salida, elige un lugar seguro donde un vehículo pueda detenerse.','inbox','normal',true),
('info-passenger-18','passenger','Conoce tus opciones de pago 💳','Revisa los métodos disponibles en tu perfil y cómo funciona cada uno.','inbox','normal',true),
('info-passenger-19','passenger','Una tarifa que puede cambiar 💡','Cuando aumenta la demanda, la tarifa puede subir. Consulta siempre la cotización vigente.','inbox','normal',true),
('info-passenger-20','passenger','Tu opinión nos ayuda a mejorar 💛','Comparte tus comentarios desde los canales de atención de Yavoi!.','inbox','normal',true),
('info-passenger-21','passenger','Tu privacidad también importa 🔒','Consulta el aviso de privacidad y conoce cómo se utilizan tus datos.','inbox','normal',true),
('info-passenger-22','passenger','Conoce las reglas con calma 📖','Las condiciones del servicio están disponibles para que las consultes cuando lo necesites.','inbox','normal',true),
('info-passenger-23','passenger','Haz espacio para tus planes ☀️','¿Tienes una salida pendiente? Abre Yavoi! y conoce las opciones disponibles.','inbox','normal',true),
('info-passenger-24','passenger','Un detalle que facilita tu salida 📱','Revisa que Yavoi! tenga los permisos necesarios para ubicar tu punto de salida.','inbox','normal',true),
('info-passenger-25','passenger','Sigamos moviéndonos juntos 💛','Gracias por ser parte de Yavoi! Entra a la app y mantente al tanto de sus novedades.','inbox','normal',true),
('info-driver-01','driver','Tu próxima jornada empieza contigo 🚗','Cuando estés listo y estacionado, abre Drive y revisa tu disponibilidad para recibir solicitudes.','inbox','normal',true),
('info-driver-02','driver','Conoce mejor tu Drive ✨','Explora tus herramientas, ingresos y avisos antes de salir. Unos minutos pueden ayudarte a organizarte.','inbox','normal',true),
('info-driver-03','driver','Tus ingresos, más claros 💰','Consulta en Mis ingresos los movimientos y detalles de tus ganancias.','inbox','normal',true),
('info-driver-04','driver','Efectivo y tarjeta, cada uno en su lugar 📊','Revisa por separado los cobros en efectivo y los pagos electrónicos en tu resumen.','inbox','normal',true),
('info-driver-05','driver','Planea tu jornada a tu ritmo 🗓️','Organiza tus horarios y descansos. Tú decides cuándo ponerte disponible.','inbox','normal',true),
('info-driver-06','driver','Tu perfil también da confianza 📸','Mantén actualizados tu foto y los datos de tu vehículo para que puedan reconocerte.','inbox','normal',true),
('info-driver-07','driver','Documentos al día, menos pendientes 📋','Revisa las vigencias de tu licencia, seguro y documentos desde tu perfil.','inbox','normal',true),
('info-driver-08','driver','Tu Bandeja tiene información útil 📬','Consulta los avisos de Operaciones y atiende los pendientes de tu cuenta.','inbox','normal',true),
('info-driver-09','driver','Tu esfuerzo también suma 🎉','Entra a Recompensas para consultar puntos, avances y beneficios disponibles.','inbox','normal',true),
('info-driver-10','driver','Ponle nombre a tu siguiente meta 🎯','Explora las opciones de Recompensas y revisa sus requisitos antes de elegir un beneficio.','inbox','normal',true),
('info-driver-11','driver','Conoce la tarifa por demanda 📈','Si aumentan las solicitudes, algunas zonas pueden tener tarifa dinámica. Revisa siempre la ganancia de cada oferta.','inbox','normal',true),
('info-driver-12','driver','Conectarte ayuda a mover la ciudad 💛','Cuando estés listo, ponte disponible en Drive y participa en las solicitudes que recibas.','inbox','normal',true),
('info-driver-13','driver','Tu ganancia merece una revisión 💡','Consulta el desglose de cada oferta: tarifa, comisión e impuestos. Decide con información clara.','inbox','normal',true),
('info-driver-14','driver','Una pausa también es parte del camino ☕','Planea descansos, toma agua y detente si te sientes cansado. Tu bienestar es primero.','inbox','normal',true),
('info-driver-15','driver','Antes de salir, revisa tu unidad 🔧','Llantas, luces, frenos y combustible: una revisión puede ayudarte a preparar mejor tu jornada.','inbox','normal',true),
('info-driver-16','driver','Primero estaciona, después revisa 🛡️','Para consultar mensajes o cambiar datos en Drive, detente en un lugar seguro.','inbox','normal',true),
('info-driver-17','driver','Un trato amable se recuerda 🙌','El respeto y una comunicación clara ayudan a dar una mejor experiencia.','inbox','normal',true),
('info-driver-18','driver','Que tu unidad dé una buena impresión ✨','Un espacio limpio y cómodo hace la diferencia. Prepáralo antes de conectarte.','inbox','normal',true),
('info-driver-19','driver','Tu ubicación ayuda a encontrarte 📍','Revisa los permisos de ubicación de Drive antes de comenzar tu jornada.','inbox','normal',true),
('info-driver-20','driver','Mantén tus alertas listas 🔔','Revisa los permisos de notificaciones para enterarte de solicitudes y avisos importantes.','inbox','normal',true),
('info-driver-21','driver','Revisa tu resumen con calma 📊','Consulta tus servicios anteriores y sus detalles para llevar mejor el control de tu actividad.','inbox','normal',true),
('info-driver-22','driver','Tu cuenta es personal 🔐','No compartas contraseñas ni códigos. Revisa tus datos y cuida el acceso a Drive.','inbox','normal',true),
('info-driver-23','driver','¿Necesitas orientación? 💬','Consulta la ayuda y los canales de atención de Yavoi! desde la app.','inbox','normal',true),
('info-driver-24','driver','Seguridad que se prepara 🛡️','Conoce las recomendaciones de seguridad y revisa tu contacto de emergencia antes de salir.','inbox','normal',true),
('info-driver-25','driver','Gracias por mover a nuestra comunidad 💛','Tu tiempo y tu trabajo cuentan. Mantente al tanto de los avisos y novedades en Drive.','inbox','normal',true)
on conflict(id) do update set title=excluded.title,body=excluded.body,target=excluded.target,priority=excluded.priority,active=true;
select cron.schedule('yavoi-information-morning-afternoon','0 15,23 * * *',$schedule$with lock as materialized (select pg_advisory_xact_lock(hashtext('yavoi-informational-push'))),
clock as materialized(select now() at time zone 'America/Chihuahua' as local_now from lock),
chosen as (
 select t.*, c.local_now from public.push_notification_templates t cross join clock c
 where t.active and t.id like 'info-%' and t.id = 'info-'||t.audience||'-'||lpad((1+mod((c.local_now::date-date '2026-12-30')*2+case when extract(hour from c.local_now)=17 then 1 else 0 end,25))::text,2,'0')
 and extract(hour from c.local_now) in (9,17)
 and not exists(select 1 from public.communication_messages m join public.push_notification_templates old on old.title=m.title and old.body=m.body and old.id like 'info-%'
 where m.audience=t.audience and m.recipient_id is null and m.category='news' and m.created_at >= date_trunc('hour',c.local_now) at time zone 'America/Chihuahua' and m.created_at < (date_trunc('hour',c.local_now)+interval '1 hour') at time zone 'America/Chihuahua')
), published as (
 insert into public.communication_messages(audience,category,title,body,send_push,ends_at,is_system)
 select audience,'news',title,body,true,now()+interval '4 hours',false from chosen returning id
)
insert into public.communication_push_jobs(message_id) select id from published;$schedule$);
commit;
