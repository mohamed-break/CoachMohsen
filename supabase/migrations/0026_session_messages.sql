-- Session messages: a private conversation between a player and the coach of a session, kept with the session.
-- Each player in a session has their own thread with the coach; other players and club admins don't see it.
-- Text only; messages can't be edited or deleted. The other side gets a notification (in-app and on the phone).

create table if not exists public.session_messages (
  id          bigserial primary key,
  session_id  text not null,
  player_id   text not null,
  sender      uuid not null references auth.users(id) on delete cascade,
  from_coach  boolean not null,
  body        text not null check (length(trim(body)) between 1 and 2000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists session_messages_thread_idx on public.session_messages (session_id, player_id, id);
alter table public.session_messages enable row level security;
revoke all on public.session_messages from anon, authenticated;
-- all access goes through the functions below

-- The caller's side in a thread: 'coach' (the session's coach), 'player' (the linked player, who is in the session), or null.
create or replace function public.thread_role(p_session text, p_player text)
returns text language plpgsql stable security definer set search_path = public as $$
declare d public.docs;
begin
  if auth.uid() is null then return null; end if;
  select * into d from public.docs where collection = 'sessions' and id = p_session;
  if not found then return null; end if;
  if not coalesce(d.data -> 'traineeIds', '[]'::jsonb) ? p_player then return null; end if;
  if d.coach_id = auth.uid() then return 'coach'; end if;
  if public.player_uid(p_player) = auth.uid() then return 'player'; end if;
  return null;
end;
$$;

create or replace function public.session_thread(p_session text, p_player text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r text := public.thread_role(p_session, p_player);
begin
  if r is null then raise exception 'You can''t see this conversation'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'from_coach', m.from_coach, 'mine', m.sender = auth.uid(),
      'sender_name', public.notif_person(m.sender), 'created_at', m.created_at, 'read_at', m.read_at) order by m.id)
    from public.session_messages m where m.session_id = p_session and m.player_id = p_player), '[]'::jsonb);
end;
$$;

create or replace function public.send_session_message(p_session text, p_player text, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare r text := public.thread_role(p_session, p_player); d public.docs; mid bigint; b text := trim(coalesce(p_body, ''));
  who text; short text; target uuid;
begin
  if r is null then raise exception 'You can''t write in this conversation'; end if;
  if b = '' then raise exception 'Write a message first'; end if;
  if length(b) > 2000 then raise exception 'The message is too long'; end if;
  select * into d from public.docs where collection = 'sessions' and id = p_session;
  insert into public.session_messages (session_id, player_id, sender, from_coach, body)
    values (p_session, p_player, auth.uid(), r = 'coach', b) returning id into mid;
  short := case when length(b) > 90 then left(b, 90) || '…' else b end;
  perform set_config('notif.ctx', (jsonb_build_object('org', d.club_id, 'venue', d.data ->> 'location', 'coach', d.coach_id, 'players', jsonb_build_array(p_player)))::text, true);
  if r = 'player' then
    target := d.coach_id; who := public.player_name(p_player);
    perform public.notify(target, 'message', 'session-' || p_session,
      who || ' sent a message · ' || public.notif_when(d.data, 'en'), short,
      'رسالة من ' || who || ' · ' || public.notif_when(d.data, 'ar'), short);
  else
    target := public.player_uid(p_player); who := public.notif_person(auth.uid());
    perform public.notify(target, 'message', 'chat-' || p_session,
      who || ' replied · ' || public.notif_when(d.data, 'en'), short,
      'رد ' || who || ' · ' || public.notif_when(d.data, 'ar'), short);
  end if;
  return mid;
end;
$$;

-- marks the other side's messages as read
create or replace function public.mark_thread_read(p_session text, p_player text)
returns int language plpgsql security definer set search_path = public as $$
declare r text := public.thread_role(p_session, p_player); n int;
begin
  if r is null then return 0; end if;
  update public.session_messages set read_at = now()
    where session_id = p_session and player_id = p_player and read_at is null and from_coach = (r = 'player');
  get diagnostics n = row_count; return n;
end;
$$;

-- every thread the caller takes part in: [{session, player, total, unread}]
create or replace function public.my_threads()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('session', t.session_id, 'player', t.player_id, 'total', t.total, 'unread', t.unread)), '[]'::jsonb)
  from (
    select m.session_id, m.player_id, count(*) total,
           count(*) filter (where m.read_at is null and m.from_coach = (d.coach_id is distinct from auth.uid())) unread
      from public.session_messages m
      join public.docs d on d.collection = 'sessions' and d.id = m.session_id
     where auth.uid() is not null and (d.coach_id = auth.uid() or public.player_uid(m.player_id) = auth.uid())
     group by m.session_id, m.player_id
  ) t;
$$;

revoke execute on function public.thread_role(text, text), public.session_thread(text, text), public.send_session_message(text, text, text),
  public.mark_thread_read(text, text), public.my_threads() from public, anon;
grant execute on function public.session_thread(text, text), public.send_session_message(text, text, text),
  public.mark_thread_read(text, text), public.my_threads() to authenticated;
