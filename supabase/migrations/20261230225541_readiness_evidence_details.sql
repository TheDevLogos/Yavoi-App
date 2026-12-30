create or replace function private.driver_readiness_v2(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d public.drivers; p public.profiles; f public.driver_fiscal_profiles; mode boolean; prerequisites jsonb; evidence jsonb;
begin
 if auth.uid() is null or (auth.uid() is distinct from target and not (private.is_admin() and coalesce(auth.jwt()->>'aal','')='aal2')) then raise exception 'No autorizado' using errcode='42501'; end if;
 select * into d from public.drivers where id=target;select * into p from public.profiles where id=target;
 if d.id is null then return '{}'::jsonb;end if;
 select * into f from public.driver_fiscal_profiles where driver_id=target; select livemode into mode from private.stripe_settings where id=true;
 prerequisites:=private.driver_permit_prerequisites_v1(target);
 select jsonb_agg(jsonb_build_object('label',label,'ready',coalesce(ok,false)) order by position) into evidence from (values
 (1,'Fotografía guardada',exists(select 1 from storage.objects where bucket_id='yavoi-avatars' and name=p.avatar_path and (storage.foldername(name))[1]=target::text)),
 (2,'INE guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.government_id_path and (storage.foldername(name))[1]=target::text)),
 (3,'Licencia guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.license_path and (storage.foldername(name))[1]=target::text)),
 (4,'Circulación guardada',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.vehicle_registration_path and (storage.foldername(name))[1]=target::text)),
 (5,'Seguro guardado',exists(select 1 from storage.objects where bucket_id='yavoi-documents' and name=d.insurance_path and (storage.foldername(name))[1]=target::text)),
 (6,'Privacidad vigente aceptada',p.privacy_policy_accepted_at is not null and p.privacy_policy_version='2026-09-11'),
 (7,'Términos vigentes aceptados',p.terms_accepted_at is not null and p.terms_version='2026-09-11')
 ) checks(position,label,ok);

 return jsonb_build_object('driver_id',target,'documents_approved',d.approved,'dossier_complete',private.driver_dossier_complete(target),
 'evidence_checks',evidence,'legal_missing',to_jsonb(private.driver_legal_missing_v1(target))||coalesce((select jsonb_agg(x->>'label') from jsonb_array_elements(evidence) x where not (x->>'ready')::boolean),'[]'::jsonb),'permission',private.driver_permission_status_v1(target),'prerequisites',prerequisites,
 'can_authorize',coalesce((prerequisites->>'allowed')::boolean,false) and not exists(select 1 from public.driver_commission_settlements s where s.driver_id=target and s.status in ('overdue','submitted')),
 'fiscal_verified',f.verified_by is not null and f.verified_at is not null,'fiscal_entity',f.entity,'rfc',coalesce(f.rfc,''),'rfc_provided',coalesce(f.rfc_provided,false),
 'liquidation_terms',private.driver_liquidation_policy_status_v1(target),'stripe_ready',coalesce(private.stripe_driver_ready(target,mode),false),
 'account_active',d.account_active,'online',d.online,'shift',d.service_shift_code,
 'cash_and_electronic_separate',true);
end $$;
revoke all on function private.driver_readiness_v2(uuid) from public,anon;
grant execute on function private.driver_readiness_v2(uuid) to authenticated;

