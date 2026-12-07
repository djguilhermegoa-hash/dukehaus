-- Duke Haus | fase 1: núcleo transacional. Aplicar somente em projeto de teste.
begin;
create schema if not exists ticketing;
revoke all on schema ticketing from public, anon, authenticated;
grant usage on schema ticketing to service_role;
create table ticketing.events (
 id uuid primary key default gen_random_uuid(),
 title text not null check (length(title) between 1 and 160),
 starts_at timestamptz not null,
 sales_open boolean not null default false
);
create table ticketing.lots (
 id uuid primary key default gen_random_uuid(),
 event_id uuid not null references ticketing.events(id),
 title text not null,
 price_cents integer not null check (price_cents > 0),
 capacity integer not null check (capacity > 0),
 reserved integer not null default 0 check (reserved >= 0),
 sold integer not null default 0 check (sold >= 0),
 active boolean not null default false,
 check (reserved + sold <= capacity)
);
create table ticketing.orders (
 id uuid primary key default gen_random_uuid(),
 lot_id uuid not null references ticketing.lots(id),
 request_id uuid unique not null,
 quantity integer not null check (quantity between 1 and 10),
 total_cents integer not null check (total_cents > 0),
 buyer_name text not null,
 buyer_email text not null,
 status text not null default 'reserved' check (status in ('reserved','paid','cancelled','refunded')),
 payment_id text unique,
 created_at timestamptz not null default now()
);
create table ticketing.tickets (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references ticketing.orders(id),
 event_id uuid not null references ticketing.events(id),
 token uuid not null unique default gen_random_uuid(),
 used_at timestamptz,
 used_by uuid,
 revoked boolean not null default false
);
create table ticketing.staff (
 user_id uuid not null references auth.users(id) on delete cascade,
 event_id uuid not null references ticketing.events(id),
 primary key (user_id,event_id)
);
alter table ticketing.events enable row level security;
alter table ticketing.lots enable row level security;
alter table ticketing.orders enable row level security;
alter table ticketing.tickets enable row level security;
alter table ticketing.staff enable row level security;
grant select, insert, update, delete on all tables in schema ticketing to service_role;

-- The trusted backend supplies request_id, and derives the price from the database.
create function public.duke_reserve(p_lot uuid,p_request uuid,p_qty integer,p_name text,p_email text)
returns table(order_id uuid,total_cents integer)
language plpgsql security invoker set search_path = '' as $$
declare l ticketing.lots%rowtype; o ticketing.orders%rowtype;
begin
 if p_request is null or p_qty is null or p_qty not between 1 and 10
 or p_name is null or length(trim(p_name)) not between 1 and 120
 or p_email is null or length(trim(p_email)) not between 3 and 254
 or position('@' in p_email)=0 then raise exception 'invalid order'; end if;
 select * into l from ticketing.lots where id=p_lot for update;
 if not found then raise exception 'invalid lot'; end if;
 select * into o from ticketing.orders where request_id=p_request;
 if found then
  if o.lot_id<>p_lot or o.quantity<>p_qty or o.buyer_email<>lower(trim(p_email))
  or o.buyer_name<>trim(p_name) then raise exception 'request mismatch'; end if;
  return query select o.id,o.total_cents; return;
 end if;
 if not l.active or not exists(select 1 from ticketing.events e where e.id=l.event_id and e.sales_open and e.starts_at>now())
 or l.reserved+l.sold+p_qty>l.capacity then raise exception 'unavailable'; end if;
 insert into ticketing.orders(lot_id,request_id,quantity,total_cents,buyer_name,buyer_email)
 values(p_lot,p_request,p_qty,l.price_cents*p_qty,trim(p_name),lower(trim(p_email))) returning * into o;
 update ticketing.lots set reserved=reserved+p_qty where id=p_lot;
 return query select o.id,o.total_cents;
end $$;

-- Call only after verified server-to-server Mercado Pago lookup:
-- approved, Pix, BRL, correct merchant and external_reference=order UUID.
create function public.duke_approve(p_order uuid,p_payment text,p_amount integer)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare o ticketing.orders%rowtype; l ticketing.lots%rowtype;
begin
 select * into o from ticketing.orders where id=p_order for update;
 if not found or p_payment is null or length(p_payment)=0 or p_amount is distinct from o.total_cents
 then raise exception 'payment mismatch'; end if;
 if o.status='paid' and o.payment_id=p_payment then return o.id; end if;
 if o.status<>'reserved' then raise exception 'order requires manual review'; end if;
 select * into l from ticketing.lots where id=o.lot_id for update;
 update ticketing.orders set status='paid',payment_id=p_payment where id=o.id;
 update ticketing.lots set reserved=reserved-o.quantity,sold=sold+o.quantity where id=l.id;
 insert into ticketing.tickets(order_id,event_id)
 select o.id,l.event_id from generate_series(1,o.quantity);
 return o.id;
end $$;

-- Call only after verifying the payment is terminal and cannot be approved later,
-- or that no payment was ever created. Timeout alone is not sufficient.
create function public.duke_cancel(p_order uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare o ticketing.orders%rowtype;
begin
 select * into o from ticketing.orders where id=p_order for update;
 if not found or o.status<>'reserved' then return false; end if;
 update ticketing.lots set reserved=reserved-o.quantity where id=o.lot_id;
 update ticketing.orders set status='cancelled' where id=o.id;
 return true;
end $$;

-- Scanner backend must verify the user's session, derive actor UUID from it,
-- and never trust an actor identifier sent by the browser.
create function public.duke_checkin(p_event uuid,p_token uuid,p_actor uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare t ticketing.tickets%rowtype; s text;
begin
 if not exists(select 1 from ticketing.staff where user_id=p_actor and event_id=p_event)
 then return 'unauthorized'; end if;
 select * into t from ticketing.tickets where event_id=p_event and token=p_token for update;
 if not found then return 'invalid'; end if;
 select status into s from ticketing.orders where id=t.order_id;
 if t.revoked or s is distinct from 'paid' then return 'invalid'; end if;
 if t.used_at is not null then return 'already_used'; end if;
 update ticketing.tickets set used_at=now(),used_by=p_actor where id=t.id;
 return 'accepted';
end $$;
revoke execute on function public.duke_reserve(uuid,uuid,integer,text,text) from public,anon,authenticated;
revoke execute on function public.duke_approve(uuid,text,integer) from public,anon,authenticated;
revoke execute on function public.duke_cancel(uuid) from public,anon,authenticated;
revoke execute on function public.duke_checkin(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.duke_reserve(uuid,uuid,integer,text,text) to service_role;
grant execute on function public.duke_approve(uuid,text,integer) to service_role;
grant execute on function public.duke_cancel(uuid) to service_role;
grant execute on function public.duke_checkin(uuid,uuid,uuid) to service_role;
commit;
