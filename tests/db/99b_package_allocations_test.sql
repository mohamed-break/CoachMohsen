-- Allocating sessions without a package to a package with free slots.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c is not true then raise exception 'FAILED: %', msg; end if; raise notice 'ok: %', msg; end $$;
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
create or replace function pg_temp.pkg(u jsonb) returns jsonb language sql as $$ select u -> 'packages' -> 0 $$;
create or replace function pg_temp.unp(u jsonb) returns int language sql as $$ select coalesce((select sum((x ->> 'count')::int) from jsonb_array_elements(u -> 'unpackaged') x), 0)::int $$;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000e0001', 'al.admin@example.com'),
  ('00000000-0000-4000-8000-0000000e0002', 'al.coach@example.com');
insert into public.orgs (id, name) values ('aclub', 'Alloc Club');
insert into public.org_members (org_id, user_id, role) values ('aclub', '00000000-0000-4000-8000-0000000e0001', 'club_admin'), ('aclub', '00000000-0000-4000-8000-0000000e0002', 'coach');
insert into public.docs (collection, id, data) values ('trainees', 'ap1', '{"id":"ap1","name":"Rami"}');
insert into public.club_players (org_id, player_id) values ('aclub', 'ap1');
-- five future sessions with the coach: two inside the package dates, three after its end
insert into public.docs (collection, id, data)
select 'sessions', 'as' || g, jsonb_build_object('id', 'as' || g, 'date', to_char(current_date + (g * 3), 'YYYY-MM-DD'), 'time', '18:00', 'status', 'planned',
  'traineeIds', jsonb_build_array('ap1'), 'clubId', 'aclub', 'coachId', '00000000-0000-4000-8000-0000000e0002') from generate_series(1, 5) g;

select pg_temp.as_user('00000000-0000-4000-8000-0000000e0001');
set role authenticated;
select public.save_subscription(jsonb_build_object('org', 'aclub', 'coach', '00000000-0000-4000-8000-0000000e0002', 'player', 'ap1', 'kind', 'single', 'sessions', 4,
  'start', to_char(current_date, 'YYYY-MM-DD'), 'end', to_char(current_date + 7, 'YYYY-MM-DD'), 'price', 800, 'payStatus', 'paid')) as sub \gset
select set_config('t.sub', :'sub', false);
select pg_temp.ok((pg_temp.pkg(public.package_usage('ap1')) ->> 'unbooked')::int = 2, '2 free slots');
select pg_temp.ok(pg_temp.unp(public.package_usage('ap1')) = 3, '3 sessions without a package');
-- more than the free slots: refused
do $$ begin perform public.allocate_sessions(current_setting('t.sub')::uuid, array['as3','as4','as5'], true); raise exception 'FAILED: over-allocated';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: cannot allocate more than free slots'; end $$;
-- a session already in the package can't be allocated
do $$ begin perform public.allocate_sessions(current_setting('t.sub')::uuid, array['as1'], true); raise exception 'FAILED: packaged session allocated';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: only sessions without a package'; end $$;
reset role;
-- a plain coach can't allocate
select pg_temp.as_user('00000000-0000-4000-8000-0000000e0002');
set role authenticated;
do $$ begin perform public.allocate_sessions(current_setting('t.sub')::uuid, array['as3'], true); raise exception 'FAILED: coach allocated';
exception when insufficient_privilege then raise notice 'ok: coach without permission refused'; end $$;
reset role;
-- allocate two, extending the end date
select pg_temp.as_user('00000000-0000-4000-8000-0000000e0001');
set role authenticated;
select pg_temp.ok((pg_temp.pkg(public.allocate_sessions(:'sub'::uuid, array['as3','as4'], true)) ->> 'unbooked')::int = 0, 'allocated: no free slots left');
select pg_temp.ok(pg_temp.unp(public.package_usage('ap1')) = 1, 'one session still without a package');
select pg_temp.ok(jsonb_array_length(public.package_usage('ap1') -> 'allocated') = 2, 'allocations listed');
select pg_temp.ok((pg_temp.pkg(public.package_usage('ap1')) ->> 'end_date')::date = current_date + 12, 'end date extended to the last allocated session');
-- release one
-- release one: it is matched automatically again, now that the package covers its date
select pg_temp.ok(jsonb_array_length(public.release_session('as4', 'ap1') -> 'allocated') = 1, 'allocation released');
select pg_temp.ok(pg_temp.unp(public.package_usage('ap1')) = 1, 'released session matched by date');
reset role;
-- a cancelled session frees a slot; allocate the last session without extending
update public.docs set data = jsonb_set(data, '{status}', '"cancelled"') where collection = 'sessions' and id = 'as2';
set role authenticated;
select pg_temp.ok((pg_temp.pkg(public.allocate_sessions(:'sub'::uuid, array['as5'], false)) ->> 'end_date')::date = current_date + 12, 'end date kept when not extending');
select pg_temp.ok(pg_temp.unp(public.package_usage('ap1')) = 0, 'allocated session counted even after the end date');
-- deleting the package removes its allocations
select public.delete_subscription(:'sub'::uuid);
reset role;
select pg_temp.ok(not exists (select 1 from public.package_allocations where player_id = 'ap1'), 'allocations removed with the package');
