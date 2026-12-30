export function communicationAllowed(message, preference, recipientRole) {
  if (message.is_system === true) return !(message.category === 'service' && preference?.demand_enabled === false);
  if (['service', 'safety', 'payment'].includes(message.category)) return true;
  return preference?.marketing_enabled === true;
}
export function communicationTtl(endsAt, now = Date.now()) {
  return Math.max(1, Math.min(86400, Math.floor((Date.parse(endsAt) - now) / 1000)));
}

export const friendlyPushTemplates=Object.freeze([
 {id:'driver-demand',audience:'driver',category:'news',title:'{nombre}, conoce las tarifas por demanda',body:'Cuando hay más solicitudes que conductores disponibles, la tarifa puede aumentar. Revisa el importe y la ganancia de cada oferta antes de aceptar; tú eliges cuándo conectarte.'},
 {id:'driver-rewards',audience:'driver',category:'promotion',title:'{nombre}, cada viaje suma a tus metas',body:'En Recompensas puedes ver tus puntos, avances y beneficios. Consulta los requisitos y la disponibilidad de cada canje; tu próximo objetivo te espera.'},
 {id:'driver-wallet',audience:'driver',category:'news',title:'{nombre}, organiza tus ganancias',body:'En Mis ingresos encontrarás tu saldo disponible y tus retiros. El corte semanal es el lunes a las 12:00 de Chihuahua. Si decides adelantarlo, revisa y acepta la comisión del 5% antes de confirmar.'},
 {id:'driver-insurance',audience:'driver',category:'news',title:'{nombre}, cuida también de ti',body:'Antes de tu jornada, revisa la vigencia de tu seguro y tus contactos de emergencia. Considera un seguro de vida acorde con tus necesidades y revisa coberturas y exclusiones con tu aseguradora.'},
 {id:'driver-break',audience:'driver',category:'news',title:'{nombre}, una pausa también ayuda',body:'Planea descansos, mantente hidratado y revisa tu unidad antes de conectarte. Si necesitas parar, cambia tu disponibilidad cuando estés estacionado en un lugar seguro.'},
 {id:'driver-profile',audience:'driver',category:'news',title:'{nombre}, tu perfil abre el camino',body:'Mantén tus documentos vigentes y revisa la Bandeja de Entrada. Si Operaciones necesita un ajuste, encontrarás ahí el aviso para completar tu autorización.'},
 {id:'passenger-demand',audience:'passenger',category:'news',title:'{nombre}, elige tu mejor momento para viajar',body:'La tarifa puede subir si hay mucha demanda. Revisa la cotización antes de confirmar; si tu horario es flexible, vuelve a consultar unos minutos después.'},
 {id:'passenger-rewards',audience:'passenger',category:'promotion',title:'{nombre}, tus viajes también suman',body:'Explora Recompensas para conocer tus puntos y los beneficios disponibles. Revisa los requisitos y la vigencia antes de elegir tu próximo canje.'},
 {id:'passenger-card',audience:'passenger',category:'news',title:'{nombre}, prepara un viaje más ágil',body:'Guarda una tarjeta desde Mi perfil y elige pago electrónico antes de solicitar. Tu tarjeta predeterminada pagará el total final al terminar el viaje; puedes cambiarla cuando no tengas un viaje electrónico activo.'},
 {id:'passenger-safety',audience:'passenger',category:'news',title:'{nombre}, viaja con tranquilidad',body:'Antes de subir, compara al conductor y la unidad con los datos de tu viaje. Comparte tu recorrido con alguien de confianza y mantén tu contacto de emergencia actualizado.'},
 {id:'passenger-plan',audience:'passenger',category:'news',title:'{nombre}, un buen punto de encuentro ayuda',body:'Revisa el pin de recogida y las indicaciones antes de pedir tu Yavoi! Elige un lugar seguro donde la unidad pueda detenerse y avisa al conductor desde el chat si necesitas orientarlo.'},
 {id:'passenger-insurance',audience:'passenger',category:'news',title:'{nombre}, protege lo que más importa',body:'Revisar tus contactos de emergencia es un buen hábito. Si estás considerando un seguro de vida, compara coberturas, exclusiones y beneficiarios con una aseguradora; la app no sustituye esa protección.'}
]);
export function notificationFirstName(fullName){
 const clean=String(fullName||'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[{}<>]/g,'').trim().split(/\s+/)[0]||'';
 return [...clean].slice(0,32).join('');
}
export function personalizeCommunication(message,person){
 const name=notificationFirstName(person?.full_name)|| (person?.role==='driver'?'Conductor':'Viajero');
 let title=String(message.title||''),body=String(message.body||'');
 if(message.is_system&&message.category==='service'){
  if(/^Demanda alta/i.test(title)){
    title='{nombre}, ¡es momento de conectarte! 📈';
    const factor=body.match(/(\d+(?:\.\d+)?)×/);
    body='Hay alta demanda en una zona de servicio'+(factor?' y tarifa dinámica de '+factor[1]+'×':'')+'. Conéctate para recibir ofertas: pueden tener una tarifa mayor. Revisa tu ganancia antes de aceptar; los ingresos dependen de cada viaje.';
  }
  else if(/^Demanda normalizada/i.test(title))title='{nombre}, la demanda volvió a su nivel habitual';
 }
 const tag=/\{\{\s*nombre\s*\}\}|\{nombre\}/gi;
 const hasName=tag.test(title);tag.lastIndex=0;
 title=title.replace(tag,name);body=body.replace(tag,name);
 if(!hasName)title=name+', '+title;
 return {...message,title:[...title].slice(0,150).join(''),body};
}
