# Recompensas: reinicio de pruebas, requisitos +30% y tarjetas compactas

Aplicado el 31 de diciembre de 2026 (Chihuahua).

## Datos y reglas activos en producción

Se revisaron 38 perfiles. Se respaldaron y retiraron 1 movimiento de puntos y 3 recompensas de prueba activas. La comprobación posterior dio 0 movimientos, 0 recompensas ganadas y 0 cuentas con puntos disponibles o acumulados distintos de cero. No había viajes completados ni viajes relacionados con esos tickets. Se conservaron viajes, pagos, Wallet financiera, tarjetas y cuentas Stripe.

El respaldo privado quedó en `private.test_reset_batches` / `private.test_reset_archive`, lote `d67c8d47-be3f-4524-a06f-62a760ff0a6d`. Incluye catálogo anterior, movimientos y tickets. La migración rechaza una segunda ejecución para impedir otro reinicio o aumento acumulado accidental. También aborta si aparecen viajes completados o vinculados a recompensas antes de ejecutar el reinicio.

Los requisitos cuantitativos existentes de puntos, viajes e ingresos se multiplicaron por 1.30, redondeando hacia arriba. Se mantienen el valor del premio, las calificaciones mínimas, el inventario y los puntos que genera cada viaje o referencia.

| Nivel Pasajero | Antes | Ahora |
|---|---:|---:|
| Viajero | 150 | 195 |
| Frecuente | 400 | 520 |
| Embajador | 900 | 1170 |

| Nivel Drive | Antes | Ahora |
|---|---:|---:|
| Destacado | 390 | 507 |
| Élite | 1040 | 1352 |
| Referente | 2080 | 2704 |

Ejemplos de canje: refresco 45 → 59 puntos y 2 → 3 viajes; botana 70 → 91 puntos y 3 → 4 viajes; descuento del 15% 200 → 260 puntos y 8 → 11 viajes.

El viaje local gratis por actividad pasó de cada 15 a cada 20 viajes completados. Se modificó tanto el catálogo y la descripción como la función que realmente entrega el ticket; no es solo un cambio de texto. El contador del próximo premio lee la periodicidad configurada en el catálogo. La función de métricas también entrega el inicio del nivel para calcular correctamente el progreso.

**Promoción preservada íntegramente:** tres invitados registrados que completen su primer viaje, con canje de 300 puntos, desbloquean el viaje local Básico gratis. Se comprobó igualdad completa de su registro con el respaldo anterior. Se conservan los puntos por referencia: 30 al completar registro y 70 al primer viaje. No se incrementó a cuatro invitados ni a 390 puntos. Las condiciones de bienvenida sin un requisito cuantitativo positivo no adquieren requisitos artificiales.

## Diseño

Las tarjetas ahora ocupan 76% del ancho del carrusel, con un máximo de 280 px; permiten apreciar parte de la tarjeta siguiente. Se redujeron imagen y tipografía; se preservan botones de al menos 44 px de alto. Se añadió «Desliza para ver más recompensas» con contador que cambia conforme avanza el carrusel.

En los módulos móviles se elimina el padding inferior duplicado entre workspace y main. Se reserva una sola vez la altura medida de la barra fija, más 12 px para que no tape el último control. No se fuerza altura mínima en main. El cambio es común para los módulos y perfiles; se respetan las áreas seguras del dispositivo.

Publicado en el portal compartido https://yavoi-app.vercel.app, despliegue READY `dpl_zPup4nzuCT9WsAfs1NE4Nwdhz8W1`. Se preservaron los módulos vigentes de Stripe y Supabase. No se reemplazó la aplicación desde la fuente antigua del portal. El cambio es reproducible con `deploy/patch-rewards-layout.mjs` sobre el despliegue preservado anterior.

La captura del usuario corresponde a la aplicación Android: los recursos visuales empaquetados requieren incluir estos cambios en los próximos AAB de ambas apps. No se generó ni publicó un AAB durante esta tarea. Las reglas y el reinicio en Supabase ya se aplican a las consultas nuevas de las apps instaladas.

## Comprobaciones y límites

- 23 pruebas aprobadas, incluidas restaurabilidad del respaldo, reinicio, excepción de la promoción, nuevos niveles, ausencia de premio automático al viaje 15 y entrega al 20, además de regresión de Stripe y reportes.
- Compilación web Vite correcta; comprobación sintáctica del portal después de actualizar el texto promocional.
- Verificación SQL de todos los saldos y de la promoción preservada. Sin ampliación de permisos de las funciones existentes.
- Archivos publicados de diseño, portal y Stripe respondieron HTTP 200 y coincidieron con sus bytes locales. El cliente Supabase conservó SHA1 `0434987318ec2e971fc652f9aa5537041a74bded`.
- Revisión visual en Chrome con un contenedor de diseño de 360 px: tarjeta siguiente parcialmente visible y contador 1 de 3 → 2 de 3 al desplazar. Es una vista de prueba estática, sin canjes; no equivale a probar un Android físico.
- El portal real estaba sin sesión de usuario en Chrome. No se accedió a una cuenta de pasajero para hacer un canje real. No se comprobó cada módulo en un dispositivo físico.

Los avisos del asesor de seguridad corresponden a tablas privadas sin políticas de acceso público y advertencias generales existentes; las dos funciones reemplazadas mantuvieron sus permisos. El respaldo permanece en esquema privado.
