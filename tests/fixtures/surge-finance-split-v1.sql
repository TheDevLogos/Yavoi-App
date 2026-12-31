CREATE OR REPLACE FUNCTION private.finance_split(gross bigint, tip bigint, commission bigint, electronic boolean, terms jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare base bigint:=round(gross/1.16); vat bigint:=gross-base; cb bigint:=round(commission/1.16);
 isr_rate integer:=case when coalesce((terms->>'rfc_provided')::boolean,false) then case when terms->>'entity'='company' then 250 else 210 end else 2000 end;
 isr bigint:=case when electronic then round((base+tip)*isr_rate/10000.0) else 0 end;
 withheld bigint:=case when not electronic then 0 when coalesce((terms->>'rfc_provided')::boolean,false) then round(vat/2.0) else vat end;
begin
 return jsonb_build_object('taxable_base_cents',base,'fare_vat_cents',vat,'isr_bps',isr_rate,
 'isr_withheld_cents',isr,'vat_withheld_cents',withheld,'commission_cents',commission,
 'commission_base_cents',cb,'commission_vat_cents',commission-cb,'tip_cents',tip,
 'net_cents',gross+tip-commission-isr-withheld,'cash_tax_responsibility',not electronic);
end $function$;
