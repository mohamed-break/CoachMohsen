-- Allocating sessions to a package by hand.
-- Sessions without a package (after the package's end date, or with no free slot when they were matched) can be
-- allocated to a package with free slots by those who manage subscriptions. An allocated session counts against
-- that package whatever its date; optionally the package's end date is extended to cover it. Allocations can be released.

create table if not exists public.package_allocations (
  session_id text not null,
  player_id  text not null,
  sub_id     uuid not null references public.subscriptions(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (session_id, player_id)
);
create index if not exists package_allocations_sub_idx on public.package_allocations (sub_id);
alter table public.package_allocations enable row level security;
revoke all on public.package_allocations from anon, authenticated;

create or replace function public.package_usage(p_player text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid(); puid text; pair record; u record; pk jsonb; pks jsonb[]; i int; placed boolean;
  out_pk jsonb := '[]'::jsonb; out_un jsonb := '[]'::jsonb; out_al jsonb := '[]'::jsonb; elig jsonb := '{}'::jsonb; un_n int; un_dates jsonb; today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if me is null then return null; end if;
  select data ->> 'linkedUserId' into puid from public.docs where collection = 'trainees' and id = p_player;
  -- each club + coach the player has sessions or packages with, that this person may see
  for pair in
    select distinct x.org_id, x.coach_id from (
      select s.org_id, s.coach_id from public.subscriptions s where s.player_id = p_player
      union select d.club_id, d.coach_id from public.docs d
       where d.collection = 'sessions' and d.coach_id is not null and d.club_id is not null and d.data -> 'traineeIds' ? p_player) x
    where public.is_sysadmin() or public.can_manage_subs(x.org_id) or x.coach_id = me or puid = me::text
  loop
    pks := array(select jsonb_build_object('id', s.id, 'org_id', s.org_id, 'coach_id', s.coach_id, 'kind', s.kind, 'sessions', s.sessions,
                   'start_date', s.start_date, 'end_date', s.end_date, 'list_price', s.list_price, 'price', s.price, 'price_reason', s.price_reason,
                   'pay_status', s.pay_status, 'paid_amount', s.paid_amount, 'pay_method', s.pay_method, 'notes', s.notes, 'created_at', s.created_at,
                   'created_by_name', public.notif_person(s.created_by), 'coach_name', public.notif_person(s.coach_id), 'org_name', o.name,
                   'used', 0, 'booked', 0, 'charged', 0)
                 from public.subscriptions s left join public.orgs o on o.id = s.org_id
                where s.player_id = p_player and s.org_id = pair.org_id and s.coach_id = pair.coach_id
                order by s.start_date, s.created_at);
    un_n := 0; un_dates := '[]'::jsonb;
    for u in
      select d.id, d.data ->> 'date' as dt, d.data ->> 'time' as tm, d.data ->> 'status' as st,
             public.session_at(d.data) as at, d.data -> 'excused' ? p_player as excused,
             (select r.data from public.docs r where r.collection = 'requests' and r.id = d.id || ':' || coalesce(puid, '-') and r.data ->> 'status' = 'approved') as req,
             (select a.sub_id::text from public.package_allocations a where a.session_id = d.id and a.player_id = p_player) as alloc
        from public.docs d
       where d.collection = 'sessions' and d.club_id = pair.org_id and d.coach_id = pair.coach_id and d.data -> 'traineeIds' ? p_player
         and coalesce(d.data ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$'
       order by (exists (select 1 from public.package_allocations a where a.session_id = d.id and a.player_id = p_player)) desc, d.data ->> 'date', d.data ->> 'time'
    loop
      -- does this session count for the player?
      if u.req is not null then
        continue when not coalesce((u.req ->> 'charged')::boolean, false);
      elsif coalesce(u.st, 'planned') = 'cancelled' or coalesce(u.excused, false) then
        continue;
      end if;
      placed := false;
      if pks is not null then
        for i in 1 .. coalesce(array_length(pks, 1), 0) loop
          pk := pks[i];
          -- a session allocated by hand goes to its package, whatever the dates; others are matched oldest first
          if u.alloc is not null then continue when pk ->> 'id' <> u.alloc;
          else
          continue when (pk ->> 'used')::int + (pk ->> 'booked')::int >= (pk ->> 'sessions')::int;
          continue when pk ->> 'end_date' is not null and u.dt::date > (pk ->> 'end_date')::date;
          end if;
          if u.req is not null or coalesce(u.st, 'planned') = 'done' or (u.at is not null and u.at < now()) then
            pks[i] := pk || jsonb_build_object('used', (pk ->> 'used')::int + 1, 'charged', (pk ->> 'charged')::int + case when u.req is not null then 1 else 0 end);
          else
            pks[i] := pk || jsonb_build_object('booked', (pk ->> 'booked')::int + 1);
          end if;
          placed := true;
          if u.alloc is not null then out_al := out_al || jsonb_build_array(jsonb_build_object('session', u.id, 'package', u.alloc)); end if;
          exit;
        end loop;
      end if;
      if not placed then un_n := un_n + 1; un_dates := un_dates || jsonb_build_array(jsonb_build_object('id', u.id, 'date', u.dt, 'time', u.tm, 'status', coalesce(u.st, 'planned'), 'past', coalesce(u.st, 'planned') = 'done' or (u.at is not null and u.at < now()))); end if;
    end loop;
    if pks is not null then
      for i in 1 .. coalesce(array_length(pks, 1), 0) loop
        pk := pks[i];
        out_pk := out_pk || jsonb_build_array(pk || jsonb_build_object(
          'remaining', (pk ->> 'sessions')::int - (pk ->> 'used')::int,
          'unbooked', (pk ->> 'sessions')::int - (pk ->> 'used')::int - (pk ->> 'booked')::int,
          'state', case when (pk ->> 'used')::int >= (pk ->> 'sessions')::int then 'finished'
                        when pk ->> 'end_date' is not null and (pk ->> 'end_date')::date < today then 'expired'
                        when (pk ->> 'start_date')::date > today then 'upcoming' else 'active' end));
      end loop;
    end if;
    if un_n > 0 then
      out_un := out_un || jsonb_build_array(jsonb_build_object('org_id', pair.org_id, 'coach_id', pair.coach_id, 'coach_name', public.notif_person(pair.coach_id),
                                                               'count', un_n, 'sessions', un_dates));
    end if;
  end loop;
  select coalesce(jsonb_object_agg(cp.org_id, public.makeup_eligible(cp.org_id, p_player)), '{}'::jsonb) into elig
    from public.club_players cp where cp.player_id = p_player;
  return jsonb_build_object('packages', out_pk, 'unpackaged', out_un, 'eligible', elig, 'allocated', out_al);
end;
$$;


create or replace function public.allocate_sessions(p_sub uuid, p_sessions text[], p_extend boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.subscriptions; u jsonb; pk jsonb; free int; un jsonb; ids text[]; sid text; last_day date;
begin
  select * into s from public.subscriptions where id = p_sub;
  if not found then raise exception 'Package not found'; end if;
  if not public.can_manage_subs(s.org_id) then raise exception 'You cannot manage the subscriptions of this club' using errcode = '42501'; end if;
  ids := array(select distinct x from unnest(coalesce(p_sessions, '{}')) x where x is not null and x <> '');
  if coalesce(array_length(ids, 1), 0) = 0 then raise exception 'Choose at least one session'; end if;
  u := public.package_usage(s.player_id);
  select x into pk from jsonb_array_elements(u -> 'packages') x where x ->> 'id' = p_sub::text;
  free := greatest(0, coalesce((pk ->> 'unbooked')::int, 0));
  if array_length(ids, 1) > free then raise exception 'This package has only % free session(s)', free; end if;
  select x into un from jsonb_array_elements(u -> 'unpackaged') x where x ->> 'org_id' = s.org_id and x ->> 'coach_id' = s.coach_id::text;
  foreach sid in array ids loop
    if un is null or not exists (select 1 from jsonb_array_elements(un -> 'sessions') e where e ->> 'id' = sid) then
      raise exception 'A chosen session is not without a package for this coach'; end if;
  end loop;
  insert into public.package_allocations (session_id, player_id, sub_id, created_by)
    select x, s.player_id, p_sub, auth.uid() from unnest(ids) x
    on conflict (session_id, player_id) do update set sub_id = excluded.sub_id, created_by = excluded.created_by, created_at = now();
  if coalesce(p_extend, true) and s.end_date is not null then
    select max((d.data ->> 'date')::date) into last_day from public.docs d where d.collection = 'sessions' and d.id = any(ids);
    if last_day > s.end_date then update public.subscriptions set end_date = last_day, updated_at = now() where id = p_sub; end if;
  end if;
  return public.package_usage(s.player_id);
end;
$$;

create or replace function public.release_session(p_session text, p_player text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.package_allocations; s public.subscriptions;
begin
  select * into a from public.package_allocations where session_id = p_session and player_id = p_player;
  if not found then return public.package_usage(p_player); end if;
  select * into s from public.subscriptions where id = a.sub_id;
  if not public.can_manage_subs(s.org_id) then raise exception 'You cannot manage the subscriptions of this club' using errcode = '42501'; end if;
  delete from public.package_allocations where session_id = p_session and player_id = p_player;
  return public.package_usage(p_player);
end;
$$;

revoke execute on function public.allocate_sessions(uuid, text[], boolean), public.release_session(text, text) from public, anon;
grant execute on function public.allocate_sessions(uuid, text[], boolean), public.release_session(text, text) to authenticated;
