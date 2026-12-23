-- Group sessions: when the coach cancels a group session for some players only, those players are told
-- ("Session cancelled for you"). The rest of the request notifications are unchanged.

create or replace function public.notif_requests()
returns trigger language plpgsql security definer set search_path = public as $$
declare n jsonb; o jsonb; coach uuid; pname text; u uuid; sd jsonb; reason text;
begin
  if coalesce(current_setting('app.quiet', true), '') = '1' then return null; end if;  -- permanent delete / restore: no messages
  if TG_OP = 'DELETE' then
    if old.collection <> 'requests' then return null; end if;
  elsif new.collection <> 'requests' then return null; end if;
  n := case when TG_OP <> 'DELETE' then new.data end;
  o := case when TG_OP <> 'INSERT' then old.data end;
  sd := coalesce(n, o);
  coach := case when sd ->> 'coachId' ~* '^[0-9a-f-]{36}$' then (sd ->> 'coachId')::uuid end;
  pname := public.player_name(sd ->> 'playerId');
  reason := nullif(trim(coalesce(sd ->> 'reason', '')), '');
  perform set_config('notif.ctx', (jsonb_build_object('org', coalesce(case when TG_OP <> 'DELETE' then new.club_id end, old.club_id), 'coach', coach, 'players', jsonb_build_array(sd ->> 'playerId'), 'session', sd ->> 'sessionId', 'venue', (select s.data ->> 'location' from public.docs s where s.collection = 'sessions' and s.id = sd ->> 'sessionId')))::text, true);

  if TG_OP = 'DELETE' then
    if o ->> 'status' = 'pending' and coach is not null and coach is distinct from auth.uid() then
      perform public.notify(coach, 'request_withdrawn', 'session-' || (o ->> 'sessionId'),
        pname || ' withdrew their cancellation request', public.notif_when(o, 'en'),
        'سحب ' || pname || ' طلب الإلغاء', public.notif_when(o, 'ar'));
    end if;
    return null;
  end if;

  if n ->> 'status' = 'pending' and coach is not null and coach is distinct from auth.uid() then
    if TG_OP = 'INSERT' or coalesce(o ->> 'status', '') <> 'pending' then
      perform public.notify(coach, 'request', 'session-' || (n ->> 'sessionId'),
        pname || ' asked to cancel a session', concat_ws(' · ', public.notif_when(n, 'en'), reason),
        'طلب ' || pname || ' إلغاء حصة', concat_ws(' · ', public.notif_when(n, 'ar'), reason));
    elsif (n ->> 'reason', n ->> 'at') is distinct from (o ->> 'reason', o ->> 'at') then
      perform public.notify(coach, 'request', 'session-' || (n ->> 'sessionId'),
        pname || ' resent a cancellation request', concat_ws(' · ', public.notif_when(n, 'en'), reason),
        'أعاد ' || pname || ' إرسال طلب الإلغاء', concat_ws(' · ', public.notif_when(n, 'ar'), reason));
    end if;
  elsif n ->> 'status' = 'coachCancelled' and coalesce(n ->> 'partial', 'false') = 'true' and coalesce(n ->> 'notify', 'true') <> 'false'
        and (TG_OP = 'INSERT' or coalesce(o ->> 'status', '') <> 'coachCancelled') then
    -- the coach cancelled a group session for this player only (the others keep it)
    u := case when n ->> 'playerUid' ~* '^[0-9a-f-]{36}$' then (n ->> 'playerUid')::uuid end;
    if u is not null and u is distinct from auth.uid() then
      perform public.notify(u, 'cancelled', '', 'Session cancelled for you',
        concat_ws(' · ', public.notif_person(coach), public.notif_when(n, 'en'), reason),
        'تم إلغاء الحصة لك', concat_ws(' · ', public.notif_person(coach), public.notif_when(n, 'ar'), reason));
    end if;
  elsif TG_OP = 'UPDATE' and n ->> 'status' in ('approved', 'declined') and coalesce(o ->> 'status', '') = 'pending' then
    u := case when n ->> 'playerUid' ~* '^[0-9a-f-]{36}$' then (n ->> 'playerUid')::uuid end;
    if u is not null and u is distinct from auth.uid() then
      if n ->> 'status' = 'approved' then
        perform public.notify(u, 'request_approved', '', 'Cancellation approved', public.notif_when(n, 'en'),
                              'تمت الموافقة على الإلغاء', public.notif_when(n, 'ar'));
      else
        perform public.notify(u, 'request_declined', '', 'Cancellation declined — the session stays booked', public.notif_when(n, 'en'),
                              'تم رفض طلب الإلغاء — الحصة باقية', public.notif_when(n, 'ar'));
      end if;
    end if;
  end if;
  return null;
end;
$$;
