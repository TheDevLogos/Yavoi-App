-- Regional criteria remain; only smaller five-percentage-point steps through 25%.
delete from private.regional_demand_rules_v4;
insert into private.regional_demand_rules_v4 values
 (10500,15,15000,11500,1000,10000,5,5,2500,3),
 (11000,20,17000,12500,1200,12500,6,5,2500,3),
 (11500,25,19000,13500,1500,15000,8,8,2500,4),
 (12000,30,21000,14500,2000,17500,10,8,2500,4),
 (12500,40,23000,16000,2500,20000,12,12,2500,5);
update public.finance_settings set dynamic_max_bps=12500,updated_at=now() where id=true;
-- The existing confirmation function advances by one configured tier per five-minute bucket.
select private.refresh_demand_periods_v1();
