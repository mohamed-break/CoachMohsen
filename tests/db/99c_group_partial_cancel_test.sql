-- Coach cancels a group session for one player only: that player is notified; a whole-session cancel doesn't double-notify.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c is not true then raise exception 'FAILED: %', msg; end if; raise notice 'ok: %', msg; end $$;
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000f0001', 'g.coach@example.com'), ('00000000-0000-4000-8000-0000000f0002', 'g.p1@example.com'), ('00000000-0000-4000-8000-0000000f0003', 'g.p2@example.com');
insert into public.orgs (id, name) values ('gclub', 'Group Club');
insert into public.org_members (org_id, user_id, role) values ('gclub', '00000000-0000-4000-8000-0000000f0001', 'coach');
insert into public.docs (collection, id, data) values
  ('trainees', 'gp1', '{"id":"gp1","name":"Lina","linkedUserId":"00000000-0000-4000-8000-0000000f0002"}'),
  ('trainees', 'gp2', '{"id":"gp2","name":"Tariq","linkedUserId":"00000000-0000-4000-8000-0000000f0003"}'),
  ('sessions', 'gs1', jsonb_build_object('id','gs1','date',to_char(current_date + 5,'YYYY-MM-DD'),'time','18:00','status','planned','traineeIds',jsonb_build_array('gp1','gp2'),'clubId','gclub','coachId','00000000-0000-4000-8000-0000000f0001'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000f0001', false);
-- excuse gp1 and record the coach's partial cancellation
update public.docs set data = jsonb_set(data, '{excused}', '["gp1"]') where collection = 'sessions' and id = 'gs1';
insert into public.docs (collection, id, data) values ('requests', 'gs1:00000000-0000-4000-8000-0000000f0002',
  jsonb_build_object('sessionId','gs1','playerUid','00000000-0000-4000-8000-0000000f0002','playerId','gp1','coachId','00000000-0000-4000-8000-0000000f0001','clubId','gclub',
    'status','coachCancelled','partial',true,'notify',true,'reason','Injury','date',to_char(current_date + 5,'YYYY-MM-DD'),'time','18:00'));
select pg_temp.ok((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000f0002' and title_en = 'Session cancelled for you') = 1, 'excused player notified');
select pg_temp.ok((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000f0003' and kind = 'cancelled') = 0, 'other player not notified');
-- quiet partial cancel: no message
insert into public.docs (collection, id, data) values ('requests', 'gs1:00000000-0000-4000-8000-0000000f0003',
  jsonb_build_object('sessionId','gs1','playerUid','00000000-0000-4000-8000-0000000f0003','playerId','gp2','coachId','00000000-0000-4000-8000-0000000f0001','clubId','gclub',
    'status','coachCancelled','partial',true,'notify',false,'date',to_char(current_date + 5,'YYYY-MM-DD'),'time','18:00'));
select pg_temp.ok((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000f0003' and kind = 'cancelled') = 0, 'quiet partial cancel sends nothing');
-- the excused player's session isn't counted against a package
insert into public.club_players (org_id, player_id) values ('gclub', 'gp1');
select pg_temp.ok(coalesce((select sum((x ->> 'count')::int) from jsonb_array_elements(public.package_usage('gp1') -> 'unpackaged') x), 0) = 0, 'excused session not counted');
-- the coach counts a cancelled session from the package (short notice)
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000f0001', false);
insert into public.subscriptions (org_id, coach_id, player_id, kind, sessions, start_date, end_date, price, pay_status)
  values ('gclub', '00000000-0000-4000-8000-0000000f0001', 'gp1', 'single', 4, current_date, current_date + 30, 400, 'paid');
select pg_temp.ok((public.package_usage('gp1') -> 'packages' -> 0 ->> 'used')::int = 0, 'excused session not used');
update public.docs set data = data || '{"chargedFor":["gp1"]}' where collection = 'sessions' and id = 'gs1';
select pg_temp.ok((public.package_usage('gp1') -> 'packages' -> 0 ->> 'used')::int = 1 and (public.package_usage('gp1') -> 'packages' -> 0 ->> 'charged')::int = 1, 'charged cancellation counted');
