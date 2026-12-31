import {escapeHtml as e, money} from './domain.js';
const amount = value => value == null ? 'Por revisar' : money(value);
const multiplier = value => (Number(value || 10000)/10000).toFixed(2)+'×';
export function tripDynamicBadge(trip, admin = false) {
  const impact = trip.dynamic_impact || {};
  const bps = impact.multiplier_bps ?? trip.financial_terms?.dynamic_bps ?? 10000;
  if (!impact.has_dynamic && Number(bps)<=10000) return '';
  const extra = impact.extra_fare_cents ?? trip.financial_terms?.dynamic_cents;
  const settled = trip.status==='completed' && !impact.refunded;
  return `<div class="hint"><span class="badge pending">Tarifa dinámica ${e(multiplier(bps))}</span>${extra == null ? '' : `<small>Adicional de tarifa: ${amount(extra)}</small>`}${admin && settled ? `<small>Comisión adicional Yavoi!: ${amount(impact.commission_extra_cents)} · Adicional contractual conductor: ${amount(impact.driver_contractual_extra_cents)}</small>` : ''}</div>`;
}
export function dynamicReportSections(report = {}) {
  const d = report.dynamic_pricing;
  if (!d) return [];
  const s = d.summary || {};
  return [{title:'Tarifa dinámica · atribución del incremento',head:['Concepto','Resultado'],body:[
    ['Viajes identificados',s.dynamic_trips || 0],['Completados sin reembolso',s.completed_dynamic_trips || 0],
    ['Proporción de viajes',`${s.dynamic_share_percent || 0}%`],['Adicional de tarifa',amount(s.extra_fare_cents)],
    ['Comisión adicional generada Yavoi! (IVA incluido)',amount(s.commission_extra_cents)],
    ['Adicional contractual conductor antes de costos del proveedor',amount(s.driver_contractual_extra_cents)],
    ['Contribución adicional Yavoi! antes de procesamiento e ISR propio',amount(s.platform_contribution_extra_cents)],
    ['Viajes sin atribución verificable',s.unknown_attribution_trips || 0],
    ['Base','Completados sin reembolso; devengado. No acredita cobro de comisión ni saldo final disponible.'],
  ]},{title:'Incremento por conductor',head:['Conductor','Viajes con demanda','Adicional tarifa','Comisión Yavoi!','Adicional conductor'],body:(d.drivers || []).map(x=>[x.driver_name || 'Sin asignar',x.trips,amount(x.extra_fare_cents),amount(x.commission_extra_cents),amount(x.driver_contractual_extra_cents)])},
  {title:'Viajes con tarifa dinámica',head:['Folio','Estado','Multiplicador','Adicional tarifa','Comisión Yavoi!','Adicional conductor'],body:(d.trips || []).map(x=>[x.id,x.status,multiplier(x.impact?.multiplier_bps),amount(x.impact?.extra_fare_cents),x.included ? amount(x.impact?.commission_extra_cents) : 'No acumulado',x.included ? amount(x.impact?.driver_contractual_extra_cents) : 'No acumulado'])}];
}
export function dynamicReportMarkup(report = {}) {
  const d = report.dynamic_pricing;
  if (!d) return '';
  const s = d.summary || {};
  const tables = dynamicReportSections(report);
  const table = section => `<h3>${e(section.title)}</h3><div class="table-wrap"><table><thead><tr>${section.head.map(x=>`<th>${e(x)}</th>`).join('')}</tr></thead><tbody>${section.body.map(row=>`<tr>${row.map(x=>`<td>${e(x)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${section.head.length}">Sin viajes con tarifa dinámica en este periodo.</td></tr>`}</tbody></table></div>`;
  return `<section class="panel section-gap"><h2>Tarifa dinámica e ingresos adicionales</h2><p>${Number(s.dynamic_trips || 0)} viajes identificados · ${Number(s.dynamic_share_percent || 0)}% del periodo. Conserva el multiplicador y los importes del viaje original.</p><p class="hint">Los adicionales son una comparación con el mismo viaje sin incremento. La comisión está generada; su cobro se concilia por separado. El adicional del conductor es contractual, antes de costos del proveedor. Las cancelaciones y reembolsos no se acumulan como ingresos.</p>${tables.map(table).join('')}<p class="hint">Detalle de hasta ${Number(d.detail_limit || 500)} viajes; los totales consideran todo el periodo. ${Number(s.unknown_attribution_trips || 0)} viajes requieren revisión de atribución.</p><div class="row wrap">${(d.multipliers || []).map(x=>`<span class="badge neutral">${e(multiplier(x.multiplier_bps))}: ${Number(x.trips)} viajes</span>`).join('')}</div><h3>Actividad por día</h3>${(d.days || []).map(x=>`<p>${e(x.day)} · ${Number(x.trips)} viajes · ${amount(x.extra_fare_cents)} adicionales</p>`).join('') || '<p>Sin actividad.</p>'}</section>`;
}
