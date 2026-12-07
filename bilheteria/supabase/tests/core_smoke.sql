-- Execute after migration in an isolated test database. No payment API is called.
begin;
do $$
declare ev uuid; lot uuid; req uuid:=gen_random_uuid(); ord uuid; total integer; ord2 uuid; cnt integer; rejected boolean:=false;
begin
 insert into ticketing.events(title,starts_at,sales_open) values('TEST ONLY',now()+interval '1 day',true) returning id into ev;
 insert into ticketing.lots(event_id,title,price_cents,capacity,active) values(ev,'test',2000,2,true) returning id into lot;
 select order_id,total_cents into ord,total from public.duke_reserve(lot,req,2,'Teste','test@example.invalid');
 if total<>4000 then raise exception 'wrong total'; end if;
 select order_id into ord2 from public.duke_reserve(lot,req,2,'Teste','test@example.invalid');
 if ord2<>ord then raise exception 'request not idempotent'; end if;
 begin
  perform public.duke_reserve(lot,gen_random_uuid(),1,'Teste','test@example.invalid');
 exception when others then
  if sqlerrm='unavailable' then rejected:=true; else raise; end if;
 end;
 if not rejected then raise exception 'oversold'; end if;
 select count(*) into cnt from ticketing.tickets where order_id=ord;
 if cnt<>0 then raise exception 'premature tickets'; end if;
 rejected:=false;
 begin
  perform public.duke_approve(ord,'test-payment-'||ord::text,3999);
 exception when others then
  if sqlerrm='payment mismatch' then rejected:=true; else raise; end if;
 end;
 if not rejected then raise exception 'wrong amount accepted'; end if;
 perform public.duke_approve(ord,'test-payment-'||ord::text,4000);
 perform public.duke_approve(ord,'test-payment-'||ord::text,4000);
 select count(*) into cnt from ticketing.tickets where order_id=ord;
 if cnt<>2 then raise exception 'duplicate or missing tickets'; end if;
 if public.duke_checkin(ev,(select token from ticketing.tickets where order_id=ord limit 1),gen_random_uuid())<>'unauthorized' then raise exception 'unauthorized scan accepted'; end if;
 if not exists(select 1 from ticketing.lots where id=lot and sold=2 and reserved=0) then raise exception 'inventory mismatch'; end if;
end $$;
rollback;
