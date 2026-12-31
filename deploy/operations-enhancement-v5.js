// Compatibility layer for the verified production build. Keep Stripe/payment code unchanged.
import {t as db, o as rpc, n as e} from '/assets/client-CjOFT06E.js';
import {tripDynamicBadge,dynamicReportMarkup,dynamicReportSections} from '/assets/operations-v5-report.js';
let profile=null,dashboard=null,report=null,trip=null,scheduled=false,reportVersion=0;
const labels={free:'Libre',available_for_reservation:'Disponible para reserva',occupied:'Ocupado · 1 reserva',offline:'Desconectado o sin señal reciente',outside_shift:'Fuera de horario',not_authorized:'Permiso pendiente'};
const rawRpc=db.rpc.bind(db);
db.rpc=async function(name,args,...rest){
 const result=await rawRpc(name,args,...rest);
 if(!result.error && name==='yavoi'){
  if(args?.command==='bootstrap'){profile=result.data?.profile || null;if(profile?.role!=='admin'){dashboard=null;report=null;}}
  if(args?.command==='dashboard')dashboard=result.data;
  if(args?.command==='operations_report'){report=result.data;reportVersion++;}
  if(args?.command==='trip')trip=result.data?.trip;
  schedule();
 }
 return result;
};
db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){profile=null;dashboard=null;report=null;trip=null;schedule();}});
function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;try{enhance();}catch(error){console.warn('Yavoi! Operations display could not refresh',error?.name || 'Error');}});}
function node(tag,html){const el=document.createElement(tag);el.innerHTML=html;return el;}
function openForm(title,fields,action){
 let dialog=document.getElementById('operations-v5-dialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='operations-v5-dialog';document.body.append(dialog);}
 dialog.innerHTML=`<form><div class="row between"><h2>${e(title)}</h2><button class="btn secondary" type="button" data-close>Cerrar</button></div>${fields}<p role="status" data-result></p><button class="btn wide" type="submit">Guardar y actualizar</button></form>`;
 dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget;const submit=form.querySelector('[type=submit]');submit.disabled=true;
  try{await action(Object.fromEntries(new FormData(form)));dialog.querySelector('[data-result]').textContent='Guardado. Actualizando…';location.reload();}
  catch(error){dialog.querySelector('[data-result]').textContent=error.message || 'No se pudo guardar.';submit.disabled=false;}
 };
 dialog.showModal();
}
const noteField='<label>Motivo<textarea name="note" minlength="5" maxlength="500" required>Refuerzo de servicio por demanda</textarea></label>';
function availability(id=''){
 openForm('Conexión extraordinaria',`<p>Habilita ${id?'este conductor autorizado':'todos los conductores autorizados'} fuera de horario. Se les enviará Inbox y push. Solo aparecerán disponibles con señal reciente y sin una reserva ocupada.</p><label>Duración<select name="minutes"><option value="30">30 minutos</option><option value="60" selected>1 hora</option><option value="120">2 horas</option></select></label>${noteField}`,values=>rpc('operations_availability',{driver_id:id||null,minutes:Number(values.minutes),note:values.note}));
}
function csvDownload(){
 if(!report)return;
 const cell=v=>'"'+String(v??'').replace(/^[\s]*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
 const text=dynamicReportSections(report).map(s=>[[s.title],s.head,...s.body].map(r=>r.map(cell).join(',')).join('\r\n')).join('\r\n\r\n');
 const url=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='Yavoi_Tarifa_Dinamica.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function enhance(){
 const host=document.getElementById('page-content');if(!host)return;
 if(profile?.role==='admin'){
  if(document.getElementById('operations-report-filter') && report?.dynamic_pricing){
   let block=document.getElementById('operations-v5-dynamic-report');
   if(!block){block=document.createElement('div');block.id='operations-v5-dynamic-report';document.querySelector('.report-period-label')?.after(block);if(!block.isConnected)host.append(block);}
   if(block.dataset.version!==String(reportVersion)){
    block.innerHTML=dynamicReportMarkup(report)+'<button class="btn secondary" type="button" data-export-dynamic>Exportar detalle de tarifa dinámica (CSV)</button>';
    block.dataset.version=String(reportVersion);block.querySelector('[data-export-dynamic]').onclick=csvDownload;
   }
  }
  const view=location.hash.replace(/^#\/?/,'').split('/')[0];
  if(['fleet','opsmap'].includes(view) && dashboard){
   if(!document.getElementById('operations-v5-availability')){
    const section=node('section','<h2>Refuerzo de conductores</h2><p>Conexión temporal fuera de horario para cuentas autorizadas. Se conserva una sola reserva.</p><button class="btn" type="button">Habilitar conductores fuera de horario</button>');section.id='operations-v5-availability';section.className='panel section-gap';section.querySelector('button').onclick=()=>availability();host.prepend(section);
   }
   for(const driver of dashboard.drivers || []){
    const card=host.querySelector(`[data-driver-card="${CSS.escape(driver.id)}"]`);const r=driver.readiness;
    if(!card || !r || card.querySelector('[data-v5-readiness]'))continue;
    const section=node('section',`<h3>Permiso y disponibilidad</h3><p><strong>${e(labels[r.capacity?.status] || 'Estado pendiente')}</strong> · ${Number(r.capacity?.assigned || 0)} viajes asignados · ${Number(r.capacity?.reserved || 0)} reserva(s)</p><p>${e(r.permission?.label || 'Permiso pendiente')}: ${e(r.permission?.message || '')}</p><ul>${(r.evidence_checks || []).map(c=>`<li>${e(c.label)}: ${c.ready?'Listo':'Pendiente'}</li>`).join('')}</ul><p>Fiscal: ${r.fiscal_verified?'Revisado':'Pendiente'} · Stripe: ${r.stripe_ready?'Habilitado':'Pendiente'}</p>${(r.legal_missing || []).length?`<p>Falta: ${e([...new Set(r.legal_missing)].join(', '))}</p>`:''}<div class="row wrap"><button class="btn secondary" data-availability ${r.account_active && r.permission?.allowed?'':'disabled'}>Habilitar fuera de horario</button><button class="btn secondary" data-permit ${r.account_active || r.can_authorize?'':'disabled'}>${r.account_active?'Suspender permiso':'Autorizar permiso'}</button><button class="btn secondary" data-fiscal>Revisar datos fiscales</button></div>`);
    section.dataset.v5Readiness='true';section.className='panel section-gap';(card.querySelector('.driver-admin-body') || card).append(section);
    section.querySelector('[data-availability]').onclick=()=>availability(driver.id);
    section.querySelector('[data-permit]').onclick=()=>openForm(r.account_active?'Suspender permiso':'Autorizar permiso',noteField,values=>rpc('set_driver_access',{driver_id:driver.id,active:!r.account_active,note:values.note}));
    section.querySelector('[data-fiscal]').onclick=()=>openForm('Revisión fiscal',`<label>Tipo fiscal<select name="entity"><option value="individual">Persona física</option><option value="company" ${r.fiscal_entity==='company'?'selected':''}>Persona moral</option></select></label><label>RFC proporcionado<input name="rfc" maxlength="13" value="${e(r.rfc || '')}"></label><label class="check"><input type="checkbox" required>Confirmé el tipo fiscal y si se proporcionó RFC. No sustituye la revisión Stripe.</label>${noteField}`,values=>rpc('finance_verify_profile',{driver_id:driver.id,...values}));
   }
   for(const unit of dashboard.operations_units || []){
    const card=document.querySelector(`[data-unit-id="${CSS.escape(unit.driver_id)}"]`);if(!card || !unit.capacity)continue;
    let label=card.querySelector('[data-v5-capacity]');if(!label){label=document.createElement('small');label.dataset.v5Capacity='true';card.append(label);}
    const text=labels[unit.capacity.status] || 'Estado pendiente';if(label.textContent!==text)label.textContent=text;
   }
   const count=document.getElementById('ops-available');const total=(dashboard.operations_units || []).filter(x=>x.capacity?.available).length;
   if(count && count.textContent!==String(total))count.textContent=String(total);
  }
 }
 for(const t of dashboard?.trips || []){
  if(!t.dynamic_impact?.has_dynamic && Number(t.financial_terms?.dynamic_bps || 10000)<=10000)continue;
  for(const link of host.querySelectorAll(`a[href="#trip/${CSS.escape(t.id)}"]`)){
   const card=link.closest('.trip-history-card,tr');if(card && !card.querySelector('[data-v5-dynamic]')){
    const badge=node('div',tripDynamicBadge(t,profile?.role==='admin'));badge.dataset.v5Dynamic='true';(card.matches('tr')?card.querySelector('td'):card.querySelector('.trip-history-meta') || card).append(badge);
   }
  }
 }
 if(trip?.queued_after_trip_id && location.hash.includes(trip.id)){
  for(const action of ['arrive','start','finish','external-navigation'])for(const b of host.querySelectorAll(`[data-action="${action}"]`))b.hidden=true;
  if(!host.querySelector('[data-v5-queue]')){const hint=node('p','Este viaje está en reserva. Se activará al terminar tu servicio actual.');hint.dataset.v5Queue='true';hint.className='hint';host.querySelector('.trip-panel')?.prepend(hint);}
 }
}
function start(){new MutationObserver(schedule).observe(document.getElementById('app') || document.body,{childList:true,subtree:true});window.addEventListener('hashchange',schedule);schedule();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
