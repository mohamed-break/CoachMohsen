-- Session messages: player ↔ coach thread per session, private, with notifications and read marks.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if c is not true then raise exception 'FAILED: %', msg; end if; raise notice 'ok: %', msg; end $$;
create or replace function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub', u, false) $$;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000d0001', 'm.coach@example.com'),
  ('00000000-0000-4000-8000-0000000d0002', 'm.player@example.com'),
  ('00000000-0000-4000-8000-0000000d0003', 'm.other@example.com'),
  ('00000000-0000-4000-8000-0000000d0004', 'm.admin@example.com'),
  ('00000000-0000-4000-8000-0000000d0005', 'm.coach2@example.com');
insert into public.orgs (id, name) values ('mclub', 'Msg Club');
insert into public.org_members (org_id, user_id, role) values ('mclub', '00000000-0000-4000-8000-0000000d0001', 'coach'),
  ('mclub', '00000000-0000-4000-8000-0000000d0004', 'club_admin'), ('mclub', '00000000-0000-4000-8000-0000000d0005', 'coach');
insert into public.docs (collection, id, data) values
  ('trainees', 'mp1', '{"id":"mp1","name":"Mona","linkedUserId":"00000000-0000-4000-8000-0000000d0002"}'),
  ('trainees', 'mp2', '{"id":"mp2","name":"Omar","linkedUserId":"00000000-0000-4000-8000-0000000d0003"}'),
  ('sessions', 'ms1', '{"id":"ms1","date":"2030-02-05","time":"18:00","status":"planned","traineeIds":["mp1","mp2"],"clubId":"mclub","coachId":"00000000-0000-4000-8000-0000000d0001"}');

-- the player writes; the coach is notified with a link to the session
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0002');
set role authenticated;
select public.send_session_message('ms1', 'mp1', '  Can we work on the bandeja?  ');
select pg_temp.ok(jsonb_array_length(public.session_thread('ms1', 'mp1')) = 1, 'player sees own thread');
select pg_temp.ok((public.session_thread('ms1', 'mp1') -> 0 ->> 'body') = 'Can we work on the bandeja?', 'message trimmed');
do $$ begin perform public.send_session_message('ms1', 'mp1', '   '); raise exception 'FAILED: empty message';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: empty message refused'; end $$;
-- a player can't use another player's thread
do $$ begin perform public.session_thread('ms1', 'mp2'); raise exception 'FAILED: read other thread';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: other player''s thread hidden'; end $$;
reset role;
select pg_temp.ok(exists(select 1 from public.notifications where user_id = '00000000-0000-4000-8000-0000000d0001' and kind = 'message' and link = 'session-ms1'
  and body_en = 'Can we work on the bandeja?' and title_ar like 'رسالة من Mona%'), 'coach notified');
-- the table can't be read directly
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0002');
set role authenticated;
do $$ begin perform count(*) from public.session_messages; raise exception 'FAILED: table readable';
exception when insufficient_privilege then raise notice 'ok: table not readable directly'; end $$;
reset role;

-- other player, club admin, other coach: no access
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0003');
set role authenticated;
do $$ begin perform public.session_thread('ms1', 'mp1'); raise exception 'FAILED: other player read';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: other player in the session can''t read'; end $$;
select pg_temp.ok(jsonb_array_length(public.my_threads()) = 0, 'other player has no threads');
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0004');
set role authenticated;
do $$ begin perform public.session_thread('ms1', 'mp1'); raise exception 'FAILED: admin read';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: club admin can''t read'; end $$;
reset role;
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0005');
set role authenticated;
do $$ begin perform public.send_session_message('ms1', 'mp1', 'hi'); raise exception 'FAILED: other coach wrote';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: other coach can''t write'; end $$;
reset role;

-- the coach sees it as unread, opens it, replies; the player is notified with a chat link
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0001');
set role authenticated;
select pg_temp.ok((public.my_threads() -> 0 ->> 'unread')::int = 1, 'coach has 1 unread');
select pg_temp.ok(public.mark_thread_read('ms1', 'mp1') = 1, 'coach marked it read');
select pg_temp.ok((public.my_threads() -> 0 ->> 'unread')::int = 0, 'nothing unread after reading');
select public.send_session_message('ms1', 'mp1', 'Sure, come 10 minutes early.');
select pg_temp.ok((public.session_thread('ms1', 'mp1') -> 1 ->> 'mine')::boolean and (public.session_thread('ms1', 'mp1') -> 1 ->> 'from_coach')::boolean, 'reply stored as coach');
reset role;
select pg_temp.ok(exists(select 1 from public.notifications where user_id = '00000000-0000-4000-8000-0000000d0002' and kind = 'message' and link = 'chat-ms1'), 'player notified');
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0002');
set role authenticated;
select pg_temp.ok((public.my_threads() -> 0 ->> 'unread')::int = 1 and (public.my_threads() -> 0 ->> 'total')::int = 2, 'player has 1 unread of 2');
select pg_temp.ok(public.mark_thread_read('ms1', 'mp1') = 1, 'player read the reply');
select pg_temp.ok((public.session_thread('ms1', 'mp1') -> 0 ->> 'read_at') is not null, 'coach''s read mark kept on player message');
reset role;
-- a player removed from the session loses access
update public.docs set data = jsonb_set(data, '{traineeIds}', '["mp2"]') where collection = 'sessions' and id = 'ms1';
select pg_temp.as_user('00000000-0000-4000-8000-0000000d0002');
set role authenticated;
do $$ begin perform public.send_session_message('ms1', 'mp1', 'still there?'); raise exception 'FAILED: removed player wrote';
exception when raise_exception then if sqlerrm like 'FAILED%' then raise; end if; raise notice 'ok: removed player can''t write'; end $$;
reset role;
