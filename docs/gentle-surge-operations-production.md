# Yavoi! — tarifa gradual, estadísticas y publicación de Operaciones

> La escala vigente llega a 1.25×. Consulta [escala actual y corrección de alta de tarjetas](surge25-stripe-card-fix.md).

30 de diciembre de 2026, hora de Chihuahua.

## Estado de producción

Aplicada en Supabase la migración `gentle_surge_operations_analytics`. Política de nuevas cotizaciones `regional-hourly-v5-gentle`. La demanda sigue siendo regional, con ventana móvil de 60 minutos, revisión cada cinco minutos, conductores libres más disponibles para una reserva y búsqueda desde 500 metros.

Publicación Vercel confirmada en https://yavoi-app.vercel.app/portal :

- Proyecto: `prj_bbDv2MW3DQQcZzku3SZI1oXn19qT` (`yavoi-app`).
- Equipo: `thedevlogos-projects`.
- Producción: `dpl_pkDMzA54FB75xBTxQan1R1PAGoQQ`, READY, con el dominio habitual asignado.
- Vista previa verificada: `dpl_5t3AmZxuEsB5vkvQjnZDTDt3SeXY`.
- Base preservada y disponible para reversión: `dpl_HCamMP1nNRvp6R21qr2YGXg4E6EH`.
- Los 91 archivos de la vista previa y producción coinciden con el manifiesto de publicación.

La conexión de Vercel de la cuenta propietaria sí permitió completar la publicación. El Chrome disponible no compartía la ventana local del usuario; se utilizó el acceso conectado para publicar y Chrome para comprobar la vista previa y el dominio de producción. No fue necesario solicitar otra autorización.

## Nueva escala, con máximo de 15%

| Multiplicador | Incremento para el pasajero | Viaje de $100 sin incremento |
|---|---:|---:|
| 1.00× | 0% | $100 |
| 1.05× | 5% | $105 |
| 1.08× | 8% | $108 |
| 1.10× | 10% | $110 |
| 1.12× | 12% | $112 |
| 1.15× | 15% | $115 |

La primera activación exige dos evaluaciones consecutivas. Si las condiciones siguen siendo extraordinarias, el multiplicador puede avanzar un solo nivel por bloque de cinco minutos. Varias consultas o refrescos dentro del mismo bloque no adelantan otro nivel. Una subida brusca de demanda no salta directamente de tarifa normal a 15%. Las bajadas y la normalización no esperan a recorrer todos los niveles.

Se redujo el máximo configurado a 1.15×, conservando cualquier máximo previo que hubiera sido menor. No se modifican importes, multiplicadores ni condiciones ya guardados en viajes anteriores. Un viaje histórico con otra escala sigue mostrando su multiplicador original.

## Condiciones conjuntas

R = solicitudes válidas en los últimos 60 minutos de toda la operación regional.
B = mayor entre referencia histórica equivalente de ocho semanas, solicitudes de la hora anterior y piso de 20 por hora.
A = conductores autorizados, conectados y con señal reciente, libres o con viaje actual sin reserva.
C = capacidad estimada por hora: `A × 60 / duración mediana del servicio`.
P = solicitudes pendientes sin asignación.

| Nivel objetivo | R mínimo absoluto y frente a B | R mínimo frente a C | P mínimo | Espera de al menos 25% de P |
|---|---|---|---|---|
| 1.05× | máximo(15, 150% de B) | 115% | máximo(5, 10% de R, 100% de A) | 5 minutos; mínimo 3 personas |
| 1.08× | máximo(20, 170% de B) | 125% | máximo(6, 12% de R, 125% de A) | 5 minutos; mínimo 3 |
| 1.10× | máximo(25, 190% de B) | 135% | máximo(8, 15% de R, 150% de A) | 8 minutos; mínimo 4 |
| 1.12× | máximo(30, 210% de B) | 145% | máximo(10, 20% de R, 175% de A) | 8 minutos; mínimo 4 |
| 1.15× | máximo(40, 230% de B) | 160% | máximo(12, 25% de R, 200% de A) | 12 minutos; mínimo 5 |

Se redondean los mínimos fraccionarios hacia arriba. Se calcula el nivel objetivo más alto que cumpla todos los criterios; la progresión gradual limita el nivel aplicado. No hay tarifa dinámica solo por alcanzar 50, 100, 200 o 500 solicitudes. La ampliación por radios decide a quién ofrecer cada viaje y continúa separada de la decisión de tarifa regional.

## Escenarios con 50, 100 y 200 solicitudes por hora

Los siguientes ejemplos suponen ciclos de 30 minutos, por lo que cada conductor disponible aporta aproximadamente dos servicios por hora. Es una estimación, no una garantía de capacidad.

### Con suficientes conductores

| Solicitudes/hora | Conductores disponibles A | Capacidad estimada C | Tarifa por volumen |
|---:|---:|---:|---|
| 50 | 25 | 50/h | Normal |
| 100 | 50 | 100/h | Normal |
| 200 | 100 | 200/h | Normal |

En los tres casos la carga es 100% de la capacidad estimada; no supera el primer requisito de 115%. Llegar a esos volúmenes no basta para generar un aumento, aunque el volumen habitual anterior fuera menor.

### Con presión extraordinaria y espera real

| Solicitudes R/h | Volumen habitual B/h | Conductores A | Capacidad C/h | Pendientes P | Espera acumulada requerida en este ejemplo | Nivel objetivo |
|---:|---:|---:|---:|---:|---|---|
| 50 | 30 | 10 | 20 | 10 | 3 personas esperan al menos 5 min | 1.05× |
| 100 | 50 | 20 | 40 | 30 | 8 personas esperan al menos 8 min | 1.10× |
| 200 | 80 | 25 | 50 | 60 | 15 personas esperan al menos 12 min | 1.15× |

Son escenarios ilustrativos probados con la función de decisión. El nivel objetivo no se aplica de golpe: el caso de 100 pasaría por 1.05× y 1.08× antes de 1.10×; el de 200 recorre todos los niveles si la situación se mantiene. Si llegan conductores o se atienden los pendientes y ya no se cumplen los criterios, el aumento baja o termina en la siguiente revisión. Si la decisión no se actualiza durante más de seis minutos, las nuevas cotizaciones vuelven a normal.

## Cómo se reparte el incremento

Ejemplo únicamente ilustrativo: pago en efectivo, tarifa base $100, comisión registrada de 15%, sin descuentos ni propina.

| Nivel | Adicional pagado | Comisión adicional Yavoi! con IVA incluido | Adicional del conductor antes de sus costos |
|---|---:|---:|---:|
| 1.05× | $5.00 | $0.75 | $4.25 |
| 1.08× | $8.00 | $1.20 | $6.80 |
| 1.10× | $10.00 | $1.50 | $8.50 |
| 1.12× | $12.00 | $1.80 | $10.20 |
| 1.15× | $15.00 | $2.25 | $12.75 |

El reporte utiliza la comisión y condiciones guardadas de cada viaje, no presume 15% para todos ni usa la configuración actual para reescribir el pasado. Con modalidad de cuota semanal y comisión por viaje de 0%, el adicional no genera comisión comercial por viaje; la cuota semanal no aumenta automáticamente.

Para pagos electrónicos, el adicional contractual se compara usando el mismo desglose financiero de la app y el mismo perfil fiscal guardado. Los costos reales del proveedor de pagos no se pueden deducir de una tarifa hipotética sin incremento, por lo que no se presenta esa atribución como saldo final disponible en Wallet. Tampoco se escribe un abono adicional: el incremento ya forma parte de la tarifa y del flujo de cobro existente. El reporte solo lo identifica y atribuye, evitando contabilizarlo dos veces.

La comisión de Yavoi! se separa en importe con IVA y base sin IVA. La contribución adicional resta la aportación estatal de referencia del modelo existente, antes de procesamiento, ISR propio y otros gastos. Por ejemplo, con adicional de $5, el modelo de referencia arroja aproximadamente $0.65 de base de comisión y $0.08 de diferencia estatal: $0.57 antes de los demás costos. No equivale a utilidad final ni acredita que Operaciones ya haya cobrado esa comisión en una liquidación semanal.

## Historial y estadísticas en Operaciones

El servidor añade `dynamic_impact` a los viajes del dashboard administrativo y `dynamic_pricing` a los reportes de Operaciones, con autorización administrativa y segundo factor conservados.

La interfaz publicada agrega:

- Identificación de tarifa dinámica y multiplicador original en las filas y tarjetas del historial.
- Adicional de tarifa, comisión adicional y adicional contractual del conductor, cuando hay datos suficientes y corresponde a un viaje completado.
- Sección de tarifa dinámica en Informes y auditoría: cantidad y proporción de viajes, importes adicionales y contribución atribuida.
- Agrupación por conductor, día y multiplicador.
- Detalle de hasta 500 viajes, con totales calculados sobre todo el periodo.
- Exportación CSV específica del detalle de tarifa dinámica.
- Estado de disponibilidad y permiso por conductor, evidencia documental, revisión fiscal y Stripe separados.
- Botón global e individual de conexión extraordinaria fuera de horario, con motivo, duración, auditoría y requisitos existentes.
- Identificación de reserva y bloqueo visual de acciones de inicio anticipado; la restricción del servidor sigue siendo la garantía principal.

Los viajes cancelados y reembolsados permanecen identificados pero no se suman como ingresos adicionales. Los completados pendientes de cobro se muestran como devengado, no como efectivo recibido. Los registros sin condiciones suficientes quedan marcados para revisión de atribución; no se inventa una comisión o un neto histórico.

## Publicación sin retroceder Stripe

La producción disponible se había subido como archivos compilados y no correspondía al frontend antiguo de la rama Git. Se preservaron sus 88 archivos originales: solo se modificaron el documento de entrada y la versión del caché del service worker; se añadieron tres módulos de presentación. Los archivos de la aplicación principal, cliente, Stripe Connect, estilos, documentos y recursos conservaron sus huellas originales.

La compatibilidad está en `deploy/operations-enhancement-v5.js` y el manifiesto completo en `deploy/production-preservation-manifest.json`. El código fuente normal también incluye la integración de historial y reporte para futuras compilaciones. La versión publicada añade CSV dedicado; la integración de estas nuevas secciones en el PDF general está preparada en el código fuente, pero no se sustituyó el generador compilado existente.

Antes de volver a compilar todo el proyecto desde Git debe sincronizarse la fuente de las integraciones recientes de Stripe. No se debe reemplazar esta producción con el frontend antiguo solo porque una rama compile. El manifiesto y los identificadores de Vercel permiten revisar y reproducir la publicación, así como volver a la base preservada.

## Verificaciones y límites

43 pruebas específicas superadas entre SQL, reglas, atribución, interfaz, reportes y compatibilidad. Incluyen los escenarios 50/100/200, avances graduales, imposibilidad de adelantar niveles por refrescos, conservación de la tarifa, reparto en efectivo/electrónico/cuota semanal, exclusión de cancelaciones y reembolsos, controles administrativos/MFA y paso sin alteraciones de argumentos/resultados/errores de las llamadas de pago. Compilación Vite correcta.

Supabase confirmó máximo 1.15×, cinco reglas instaladas, funciones de reporte operativas, acceso anónimo rechazado y procesos automáticos con ejecución correcta. No se generaron viajes o cobros falsos en producción para probar los ingresos.

Vercel confirmó READY y los alias de producción. Los 91 archivos coinciden con el manifiesto y la vista previa. Chrome mostró el acceso normal de la app y el botón de Google en el dominio habitual. No se completó un inicio de sesión administrativo ni una prueba real de cobro dentro de ese navegador; las pantallas interiores se validaron por sus componentes y funciones de servidor. Los logs de ejecución consultados no devolvieron errores, con el alcance limitado de una aplicación estática.

Estos cambios de servidor y web no generan por sí mismos una nueva distribución Android en Play Console.

Repositorio y seguimiento: https://github.com/TheDevLogos/Yavoi-App/pull/7
