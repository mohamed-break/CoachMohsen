// In-memory stand-in for supabase-js, used only by tests/smoke.js.
// It mimics the multi-club database: documents are filtered by the same read rules as the
// real row-level security, and the club actions (RPCs) behave like supabase/migrations/0005.
(function(){
  const T = window.__STUB__ || {user:null, docs:[], profiles:[]};
  const rows = T.docs = T.docs || [];
  T.orgs = T.orgs || [{id:'freelance', name:'Freelance coaches', is_freelance:true}];
  T.profiles = T.profiles || []; T.members = T.members || []; T.players = T.players || []; T.enroll = T.enroll || []; T.users = T.users || [];
  const uid = () => T.user ? T.user.id : null;
  const sys = () => T.role === 'sysadmin';
  const isMember = o => T.members.some(m => m.org_id === o && m.user_id === uid());
  const isAdmin = o => sys() || T.members.some(m => m.org_id === o && m.user_id === uid() && m.role === 'club_admin');
  const isCoach = o => T.members.some(m => m.org_id === o && m.user_id === uid() && m.role === 'coach');
  const canSee = p => sys() || T.enroll.some(e => e.player_id === p && e.coach_id === uid()) ||
    T.players.some(c => c.player_id === p && T.members.some(m => m.org_id === c.org_id && m.user_id === uid() && m.role === 'club_admin'));
  const own = r => ({club: r.data?.clubId || null, coach: r.data?.coachId || null, owner: r.data?.playerUid || null});
  function canRead(r){ const c = r.collection, o = own(r);
    if (sys()) return true;
    if (c === 'trainees') return canSee(r.id);
    if (c === 'sessions' || c === 'blocks') return o.coach === uid() || isAdmin(o.club);
    if (['coachplayer','coachnotes','sessremarks'].includes(c)) return o.coach === uid();
    if (c === 'skills' || c === 'venues') return isMember(o.club);
    if (c === 'requests') return o.owner === uid() || o.coach === uid() || isAdmin(o.club);
    return false; }
  const name = u => { const p = T.users.find(x => x.id === u); return p ? (p.name || String(p.email).split('@')[0]) : ''; };
  const deep = (a,b)=> (a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b))
    ? Object.keys({...a,...b}).reduce((o,k)=>(o[k]= k in b ? (k in a ? deep(a[k],b[k]) : b[k]) : a[k], o),{}) : b;
  const hex = () => Math.random().toString(16).slice(2, 14);
  const thRole = (sid, pid) => { const d = rows.find(r => r.collection==='sessions' && r.id===sid); if (!d || !(d.data.traineeIds||[]).includes(pid)) return null;
    if (d.data.coachId===uid()) return 'coach'; const tr = rows.find(r => r.collection==='trainees' && r.id===pid); return tr && tr.data.linkedUserId===uid() ? 'player' : null; };
  const subsMgr = o => { if (sys() || isAdmin(o)) return true; const st = (T.orgs.find(x => x.id===o)||{}).settings || {}; return st.defaultCoach===uid() && st.defaultCoachManagesSubs===true; };
  function usage(pid){ const today = new Date().toISOString().slice(0,10), subs = (T.subs||[]).filter(x => x.player===pid).sort((x,y) => (x.start>y.start?1:-1));
    const pk = subs.map(x => ({ id:x.id, org_id:x.org, coach_id:x.coach, coach_name:name(x.coach), org_name:(T.orgs.find(o => o.id===x.org)||{}).name, kind:x.kind, sessions:+x.sessions, start_date:x.start, end_date:x.end||null,
      list_price:x.listPrice===''?null:+x.listPrice, price:+x.price, price_reason:x.reason||'', pay_status:x.payStatus, paid_amount:x.paid===''?null:+x.paid, pay_method:x.method, notes:x.notes||'',
      created_at:x.created_at||new Date().toISOString(), created_by_name:name(x.created_by), used:0, booked:0, charged:0 }));
    const un = {}, allocated = [];
    rows.filter(r => r.collection==='sessions' && (r.data.traineeIds||[]).includes(pid) && ((r.data.chargedFor||[]).includes(pid) || (r.data.status!=='cancelled' && !(r.data.excused||[]).includes(pid))))
      .sort((x,y) => { const ax = !!(T.alloc||{})[x.id+'|'+pid], ay = !!(T.alloc||{})[y.id+'|'+pid]; if (ax !== ay) return ax ? -1 : 1; return (x.data.date+x.data.time) > (y.data.date+y.data.time) ? 1 : -1; }).forEach(r => { const d = r.data, chg = (d.chargedFor||[]).includes(pid), past = chg || d.status==='done' || d.date < today;
        const al = (T.alloc||{})[r.id+'|'+pid];
        const p = al ? pk.find(p => p.id===al) : pk.find(p => p.coach_id===d.coachId && p.org_id===d.clubId && p.used+p.booked < p.sessions && (!p.end_date || d.date <= p.end_date));
        if (p && al) allocated.push({ session:r.id, package:al });
        if (p) { if (past) p.used++; else p.booked++; if (chg) p.charged++; }
        else { const k = d.clubId+'|'+d.coachId; un[k] = un[k] || { org_id:d.clubId, coach_id:d.coachId, coach_name:name(d.coachId), count:0, sessions:[] }; un[k].count++; un[k].sessions.push({ status:d.status||'planned', past, id:r.id, date:d.date, time:d.time }); } });
    pk.forEach(p => { p.remaining = p.sessions - p.used; p.unbooked = p.sessions - p.used - p.booked;
      p.state = p.used >= p.sessions ? 'finished' : p.end_date && p.end_date < today ? 'expired' : p.start_date > today ? 'upcoming' : 'active'; });
    const el = {}; (T.players||[]).filter(c => c.player_id===pid).forEach(c => { const k = c.org_id+'|'+pid; el[c.org_id] = T.elig && k in T.elig ? T.elig[k] : true; });
    return { packages:pk, unpackaged:Object.values(un), eligible:el, allocated }; }
  function q(table){
    let filters=[], op='select', payload=null, single=false, rng=null;
    const src = table==='docs' ? rows.filter(canRead)
      : table==='app_public_settings' ? (T.settings||(T.settings=[{key:'theme',value:'protour'}]))
      : table==='club_players' ? T.players.filter(c => isAdmin(c.org_id) || T.enroll.some(e => e.org_id===c.org_id && e.player_id===c.player_id && e.coach_id===uid()))
      : table==='notifications' ? (T.notifs=T.notifs||[]).filter(n => n.user_id===uid()).sort((a,b)=>b.id-a.id)
      : table==='enrollments' ? T.enroll.filter(e => e.coach_id===uid() || isAdmin(e.org_id))
      : T.profiles;
    const api = {
      select(){return api}, order(){return api}, limit(){return api},
      eq(c,v){filters.push(r=>r[c]===v);return api},
      in(c,a){filters.push(r=>a.includes(r[c]));return api},
      range(a,b){rng=[a,b];return api},
      maybeSingle(){single=true;return api},
      upsert(row){op='upsert';payload=row;return api},
      delete(){op='delete';return api},
      then(res){
        if(op==='upsert'){const cc=courtClash(payload);if(cc)return res({error:{message:cc}});const i=rows.findIndex(r=>r.collection===payload.collection&&r.id===payload.id);if(i>=0)rows[i]=payload;else rows.push(payload);return res({error:null})}
        if(op==='delete'){for(let i=rows.length-1;i>=0;i--)if(canRead(rows[i])&&filters.every(f=>f(rows[i])))rows.splice(i,1);return res({error:null})}
        let out=src.filter(r=>filters.every(f=>f(r)));
        if(rng)out=out.slice(rng[0],rng[1]+1);
        return res({data: single?(out[0]||null):out, error:null});
      }
    };
    return api;
  }
  const ok = data => Promise.resolve({data, error:null});
  const fail = message => Promise.resolve({data:null, error:{message}});
  const doc = (c,id) => rows.find(r => r.collection===c && r.id===id);
  // like the database trigger: a court holds one active session at a time
  const mins = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  function courtClash(row){ const d = row.data || {}; if (row.collection !== 'sessions' || !d.courtId || d.status === 'cancelled') return null;
    const st = mins(d.time); if (st == null) return 'COURT_NEEDS_TIME: a session on a court needs a start time'; const en = st + (+d.duration || 60);
    const c = rows.find(r => r.collection === 'sessions' && r.id !== row.id && r.data.courtId === d.courtId && r.data.date === d.date && r.data.status !== 'cancelled' && mins(r.data.time) != null && mins(r.data.time) < en && mins(r.data.time) + (+r.data.duration || 60) > st);
    return c ? `COURT_BUSY: ${d.courtName || d.courtId} is booked from ${c.data.time} for ${+c.data.duration || 60} min` : null; }
  const RPC = {
    is_staff: () => ok(sys() || T.members.some(m => m.user_id===uid())),
    my_role: () => ok(sys() ? 'sysadmin' : T.members.some(m => m.user_id===uid()) ? 'coach' : 'player'),
    my_context: () => ok({uid:uid(), sysadmin:sys(),
      memberships: T.members.filter(m => m.user_id===uid()).map(m => { const o = T.orgs.find(x => x.id===m.org_id)||{}; return {org:m.org_id, name:o.name, freelance:!!o.is_freelance, role:m.role}; }),
      orgs: sys() ? T.orgs.map(o => ({org:o.id, name:o.name, freelance:!!o.is_freelance})) : []}),
    club_people: a => ok(T.members.filter(m => m.org_id===a.p_org && (isAdmin(a.p_org) || m.role==='coach'))
      .map(m => ({user_id:m.user_id, email:(T.users.find(u => u.id===m.user_id)||{}).email||'', name:name(m.user_id), role:m.role, avatar_path:(T.profiles.find(p => p.id===m.user_id)||{}).avatar_path||null}))),
    save_org: a => { if(!sys()) return fail('only a sys admin can manage clubs'); const id = a.p_id || ('c'+hex().slice(0,10));
      const o = T.orgs.find(x => x.id===id); if(o) o.name=a.p_name; else { T.orgs.push({id, name:a.p_name, is_freelance:!!a.p_freelance});
        rows.filter(r => r.collection==='skills' && r.data.clubId==='freelance').forEach(r => rows.push({collection:'skills', id:id+'-'+r.id, data:{...r.data, id:id+'-'+r.id, clubId:id}})); }
      return ok(id); },
    delete_org: a => { if(!sys()) return fail('no'); T.orgs = T.orgs.filter(o => o.id!==a.p_org); return ok(null); },
    add_member: a => { if(!(sys() || (a.p_role==='coach' && isAdmin(a.p_org)))) return fail('not allowed');
      const u = T.users.find(x => String(x.email).toLowerCase()===String(a.p_email).trim().toLowerCase()); if(!u) return fail('No account uses this email yet.');
      if(!T.members.some(m => m.org_id===a.p_org && m.user_id===u.id && m.role===a.p_role)) T.members.push({org_id:a.p_org, user_id:u.id, role:a.p_role}); return ok(u.id); },
    remove_member: a => { T.members = T.members.filter(m => !(m.org_id===a.p_org && m.user_id===a.p_user && m.role===a.p_role)); if(a.p_role==='coach') T.enroll = T.enroll.filter(e => !(e.org_id===a.p_org && e.coach_id===a.p_user)); return ok(null); },
    create_player: a => { if(!(isAdmin(a.p_org) || isCoach(a.p_org))) return fail('not a coach of this club'); const id = 'p'+hex();
      rows.push({collection:'trainees', id, data:{...a.p_data, id, linkedUserId:a.p_data.linkedUserId||''}}); T.players.push({org_id:a.p_org, player_id:id});
      if(isCoach(a.p_org)) T.enroll.push({org_id:a.p_org, player_id:id, coach_id:uid()}); return ok(id); },
    add_player_by_email: a => { const u = T.users.find(x => String(x.email).toLowerCase()===String(a.p_email).trim().toLowerCase()); if(!u) return fail('No account uses this email yet.');
      let tr = rows.find(r => r.collection==='trainees' && r.data.linkedUserId===u.id); if(!tr){ const id='p'+hex(); tr={collection:'trainees', id, data:{id, name:name(u.id), linkedUserId:u.id}}; rows.push(tr); }
      if(!T.players.some(c => c.org_id===a.p_org && c.player_id===tr.id)) T.players.push({org_id:a.p_org, player_id:tr.id});
      if(isCoach(a.p_org) && !T.enroll.some(e => e.org_id===a.p_org && e.player_id===tr.id && e.coach_id===uid())) T.enroll.push({org_id:a.p_org, player_id:tr.id, coach_id:uid()});
      return ok(tr.id); },
    set_player_coaches: a => { if(!isAdmin(a.p_org)) return fail('only a club admin can assign coaches');
      T.enroll = T.enroll.filter(e => !(e.org_id===a.p_org && e.player_id===a.p_player)).concat((a.p_coaches||[]).map(c => ({org_id:a.p_org, player_id:a.p_player, coach_id:c}))); return ok(null); },
    remove_player: a => { if(isAdmin(a.p_org)){ T.enroll = T.enroll.filter(e => !(e.org_id===a.p_org && e.player_id===a.p_player)); T.players = T.players.filter(c => !(c.org_id===a.p_org && c.player_id===a.p_player)); }
      else T.enroll = T.enroll.filter(e => !(e.org_id===a.p_org && e.player_id===a.p_player && e.coach_id===uid())); return ok(null); },
    hand_over: a => { if(!isAdmin(a.p_org)) return fail('only a club admin can hand over'); let n=0;
      rows.forEach(r => { if(['sessions','blocks','coachnotes','sessremarks','requests'].includes(r.collection) && r.data.clubId===a.p_org && r.data.coachId===a.p_from){ r.data.coachId=a.p_to; n++; } });
      rows.forEach(r => { if(r.collection==='coachplayer' && r.data.coachId===a.p_from){ r.data.coachId=a.p_to; r.id=r.data.playerId+'@'+a.p_to; r.data.id=r.id; } });
      T.enroll.forEach(e => { if(e.org_id===a.p_org && e.coach_id===a.p_from) e.coach_id=a.p_to; }); return ok(n); },
    request_cancel: a => { const tr = rows.find(r => r.collection==='trainees' && r.data.linkedUserId===uid()); const s = doc('sessions', a.p_session);
      if(!tr || !s) return fail('this is not one of your sessions'); const id = a.p_session+':'+uid();
      const d = {sessionId:a.p_session, playerUid:uid(), playerId:tr.id, coachId:s.data.coachId, clubId:s.data.clubId, status:'pending', reason:a.p_reason||'', date:s.data.date, time:s.data.time, seen:true};
      const ex = doc('requests', id); if(ex) ex.data=d; else rows.push({collection:'requests', id, data:d}); return ok(null); },
    ack_request: a => { const r = doc('requests', a.p_id); if(r && r.data.playerUid===uid()) r.data.seen=true; return ok(null); },
    player_360: () => { const tr = rows.find(r => r.collection==='trainees' && r.data.linkedUserId===uid()); if(!tr) return ok(null); const pid = tr.id;
      const cps = rows.filter(r => r.collection==='coachplayer' && r.data.playerId===pid);
      const show = c => !!(cps.find(r => r.data.coachId===c)||{data:{}}).data.showFeedback;
      const sk = id => (doc('skills', id)||{data:{}}).data;
      const history = rows.filter(r => r.collection==='sessions' && (r.data.traineeIds||[]).includes(pid)).map(r => { const s=r.data, sh=show(s.coachId), fb=(s.feedback||{})[pid]||{};
        return {id:r.id, date:s.date, time:s.time||'', duration:s.duration, location:s.location||'', status:(s.excused||[]).includes(pid)?'cancelled':(s.status||'planned'), focus:s.focus||'',
          size:Math.max(1,(s.traineeIds||[]).length), coachName:name(s.coachId), clubName:(T.orgs.find(o => o.id===s.clubId)||{}).name||'', showFeedback:sh, cancelReason:s.status==='cancelled'?(s.cancelReason||''):'',
          activities:(s.activities||[]).map(x => ({title:x.title||'', minutes:x.minutes, skillId:x.skillId||'', name_en:sk(x.skillId).name_en||'', name_ar:sk(x.skillId).name_ar||''})),
          items:Object.entries(fb.skills||{}).filter(([k,v]) => v.rating || (sh && v.comment)).map(([k,v]) => ({skillId:k, name_en:sk(k).name_en||'', name_ar:sk(k).name_ar||'', rating:v.rating||0, comment:sh?(v.comment||''):''})),
          general:sh?(fb.general||''):'', overall:sh?(fb.overall||0):0}; }).sort((a,b) => (b.date+b.time).localeCompare(a.date+a.time));
      return ok({traineeName:tr.data.name, level:tr.data.level, playerId:pid, fixedSlots:cps.flatMap(r => (r.data.fixedSlots||[]).map(x => ({...x, coachName:name(r.data.coachId)}))), history}); },
    update_my_profile: a => { if(a.p_phone && !/^\+?[0-9 ()-]{6,20}$/.test(a.p_phone)) return fail('phone number');
      const p = T.profiles.find(x => x.id===uid()); if(p){ p.full_name=a.p_full_name||null; p.display_name=a.p_display_name||null; p.phone=a.p_phone||null; }
      rows.forEach(r => { if(r.collection==='trainees' && r.data.linkedUserId===uid()){ if(a.p_display_name||a.p_full_name) r.data.name=a.p_display_name||a.p_full_name; if(a.p_phone) r.data.phone=a.p_phone; } }); return ok(null); },
    set_my_avatar: a => { if(a.p_path && a.p_path.split('/')[0]!==uid()) return fail('not your photo'); const p = T.profiles.find(x => x.id===uid()); if(p) p.avatar_path=a.p_path||null; return ok(null); },
    admin_create_player: a => { if(!isAdmin(a.p_org)) return fail('only a club admin or sys admin can add players');
      const em=String(a.p_email||'').trim().toLowerCase(); let u=null, fresh=false;
      if(em){ u=T.users.find(x=>String(x.email).toLowerCase()===em); if(!u){ u={id:'u'+hex(), email:em, name:a.p_name, role:'player', created_at:new Date().toISOString()}; T.users.push(u); T.profiles.push({id:u.id,email:em,full_name:a.p_name,phone:a.p_phone||null}); fresh=true; } }
      let tr=u&&rows.find(r=>r.collection==='trainees'&&r.data.linkedUserId===u.id);
      if(!tr){ const id='p'+hex(); tr={collection:'trainees', id, data:{id, name:a.p_name, phone:a.p_phone||'', level:a.p_level, linkedUserId:u?u.id:''}}; rows.push(tr); }
      if(!T.players.some(c=>c.org_id===a.p_org&&c.player_id===tr.id)) T.players.push({org_id:a.p_org, player_id:tr.id});
      (a.p_coaches||[]).forEach(c=>{ if(!T.enroll.some(e=>e.org_id===a.p_org&&e.player_id===tr.id&&e.coach_id===c)) T.enroll.push({org_id:a.p_org, player_id:tr.id, coach_id:c}); });
      return ok({playerId:tr.id, userId:u?u.id:null, newAccount:fresh}); },
    my_join_code: a => { if(!(isCoach(a.p_org)||isAdmin(a.p_org))) return fail('only coaches and club admins have invite links'); T.codes=T.codes||[];
      const coach=isCoach(a.p_org)?uid():null; let c=T.codes.find(x=>x.org===a.p_org&&x.coach===coach); if(c&&a.p_renew){T.codes=T.codes.filter(x=>x!==c);c=null}
      if(!c){c={code:'c'+hex().slice(0,9),org:a.p_org,coach};T.codes.push(c)} return ok(c.code); },
    join_info: a => { const c=(T.codes||[]).find(x=>x.code===String(a.p_code).toLowerCase()); if(!c) return ok(null); return ok({club:(T.orgs.find(o=>o.id===c.org)||{}).name, coach:c.coach?name(c.coach):null}); },
    join_with_code: a => { const c=(T.codes||[]).find(x=>x.code===String(a.p_code).toLowerCase()); if(!c) return fail('JOIN_INVALID: this invite link is no longer valid');
      let tr=rows.find(r=>r.collection==='trainees'&&r.data.linkedUserId===uid()), fresh=false;
      if(!tr){ const id='p'+hex(); const pr=T.profiles.find(x=>x.id===uid())||{}; tr={collection:'trainees',id,data:{id,name:pr.full_name||(T.user.user_metadata||{}).full_name||String(T.user.email).split('@')[0],linkedUserId:uid()}}; rows.push(tr); fresh=true; }
      if(!T.players.some(x=>x.org_id===c.org&&x.player_id===tr.id)) T.players.push({org_id:c.org,player_id:tr.id});
      if(c.coach&&!T.enroll.some(e=>e.org_id===c.org&&e.player_id===tr.id&&e.coach_id===c.coach)) T.enroll.push({org_id:c.org,player_id:tr.id,coach_id:c.coach});
      return ok({playerId:tr.id,newPlayer:fresh,club:(T.orgs.find(o=>o.id===c.org)||{}).name,coach:c.coach?name(c.coach):null}); },
    linked_players: () => ok(sys() ? rows.filter(r=>r.collection==='trainees'&&r.data.linkedUserId).map(r=>({user_id:r.data.linkedUserId, player_id:r.id, player_name:r.data.name})) : []),
    register_user_as_player: a => { if(!sys()) return fail('only a sys admin can register players here');
      let tr=rows.find(r=>r.collection==='trainees'&&r.data.linkedUserId===a.p_user);
      if(!tr){ const id='p'+hex(); const pr=T.profiles.find(x=>x.id===a.p_user)||{}; tr={collection:'trainees',id,data:{id,name:pr.display_name||pr.full_name||name(a.p_user),linkedUserId:a.p_user}}; rows.push(tr); }
      if(!T.players.some(x=>x.org_id===a.p_org&&x.player_id===tr.id)) T.players.push({org_id:a.p_org,player_id:tr.id}); return ok(tr.id); },
    account_meta: () => ok(T.users.filter(u => sys() || rows.some(r => r.collection==='trainees' && r.data.linkedUserId===u.id && canSee(r.id))).map(u => {
      const tr = rows.find(r => r.collection==='trainees' && r.data.linkedUserId===u.id); const p = T.profiles.find(x => x.id===u.id) || {};
      return {user_id:u.id, player_id:tr?tr.id:null, avatar_path:p.avatar_path||null, name:p.display_name||p.full_name||name(u.id), last_sign_in_at:u.last_sign_in_at||null}; })),
    withdraw_request: a => { const id=a.p_session+':'+uid(); const i=rows.findIndex(r=>r.collection==='requests'&&r.id===id&&r.data.playerUid===uid()&&r.data.status==='pending'); if(i<0) return ok(false); rows.splice(i,1); return ok(true); },
    mark_notifications_read: a => { let n=0; (T.notifs||[]).forEach(x=>{ if(x.user_id===uid()&&!x.read_at&&(!a.p_ids||a.p_ids.includes(x.id))){x.read_at=new Date().toISOString();n++} }); return ok(n); },
    my_venues: () => { const mine = new Set((T.members||[]).filter(m => m.user_id===uid()).map(m => m.org_id));
      rows.filter(r => r.collection==='trainees' && r.data.linkedUserId===uid()).forEach(tr => (T.players||[]).filter(p => p.player_id===tr.id).forEach(p => mine.add(p.org_id)));
      return ok(rows.filter(r => r.collection==='venues' && mine.has(r.data.clubId)).map(r => ({ id:r.id, clubId:r.data.clubId, name:r.data.name, address:r.data.address||'', mapsUrl:r.data.mapsUrl||'', phone:r.data.phone||'', courts:r.data.courts||[] }))); },
    club_settings: () => ok(Object.fromEntries(T.orgs.map(o => [o.id, o.settings||{}]))),
    set_club_settings: a => { const adm = sys() || T.members.some(m => m.user_id===uid() && m.org_id===a.p_org && m.role==='club_admin');
      if (!adm) return { data:null, error:{ message:'Only club admins can change club settings' } };
      const o = T.orgs.find(x => x.id===a.p_org); o.settings = { ...(o.settings||{}), ...a.p_settings }; return ok(o.settings); },
    admin_notifications: a => { if (!sys()) return { data:null, error:{ message:'Only sys admins' } }; T.lastNlFilter = a.p_filters;
      const f = a.p_filters||{}; return ok((T.notifs||[]).filter(n => (!f.org||n.org_id===f.org) && (!f.player||n.player_id===f.player) && (!f.status||(f.status==='read')===!!n.read_at))
        .map(n => ({ ...n, user_name: name(n.user_id), user_email: ((T.profiles||[]).find(p => p.id===n.user_id)||{}).email, org_name: (T.orgs.find(o => o.id===n.org_id)||{}).name, player_name: n.player_id ? (doc('trainees', n.player_id)||{data:{}}).data.name : null }))); },
    admin_notif_filters: () => ok({ orgs: T.orgs.map(o => ({ id:o.id, name:o.name })), venues: rows.filter(r => r.collection==='venues').map(r => ({ name:r.data.name, org:r.data.clubId })),
      coaches: T.members.map(m => ({ id:m.user_id, name:name(m.user_id), orgs:[m.org_id] })), players: rows.filter(r => r.collection==='trainees').map(r => ({ id:r.id, name:r.data.name, orgs:(T.players||[]).filter(p => p.player_id===r.id).map(p => p.org_id) })) }),
    system_settings: () => sys() ? ok({ defaultClub: T.defaultClub||null }) : { data:null, error:{ message:'Only sys admins' } },
    set_system_settings: a => { if (!sys()) return { data:null, error:{ message:'Only sys admins' } }; if ('defaultClub' in a.p_settings) T.defaultClub = a.p_settings.defaultClub || null; return ok({ defaultClub: T.defaultClub||null }); },
    delete_permissions: a => ok((T.members||[]).filter(m => m.org_id===a.p_org && m.role==='coach' && m.can_delete).map(m => m.user_id)),
    set_delete_permission: a => { const adm = sys() || T.members.some(m => m.user_id===uid() && m.org_id===a.p_org && m.role==='club_admin'); if (!adm) return { data:null, error:{ message:'Only club admins' } };
      const m = T.members.find(x => x.org_id===a.p_org && x.user_id===a.p_user && x.role==='coach'); if (!m) return { data:null, error:{ message:'Not a coach' } }; m.can_delete = !!a.p_allow; return ok(null); },
    purge_session: a => { const i = rows.findIndex(r => r.collection==='sessions' && r.id===a.p_id); if (i<0) return { data:null, error:{ message:'Session not found' } };
      const sd = rows[i]; const allowed = sys() || T.members.some(m => m.user_id===uid() && m.org_id===sd.data.clubId && (m.role==='club_admin' || (m.role==='coach' && m.can_delete && sd.data.coachId===uid())));
      if (!allowed) return { data:null, error:{ message:'You are not allowed to delete sessions permanently' } };
      (T.deletedLog = T.deletedLog||[]).unshift({ id: T.deletedLog.length+1, session_id: sd.id, club_id: sd.data.clubId, data: sd.data, deleted_at: new Date().toISOString(), deleted_by_name: name(uid()) });
      rows.splice(i,1); for (let k=rows.length-1;k>=0;k--) if (rows[k].collection==='requests' && rows[k].data.sessionId===a.p_id) rows.splice(k,1); return ok(T.deletedLog.length); },
    deleted_sessions_list: () => sys() ? ok((T.deletedLog||[]).map(l => ({ id:l.id, session_id:l.session_id, club_id:l.club_id, date:l.data.date, time:l.data.time, status:l.data.status, location:l.data.location,
      players:(l.data.traineeIds||[]).map(x => (doc('trainees',x)||{data:{}}).data.name), deleted_at:l.deleted_at, deleted_by_name:l.deleted_by_name, restored_at:l.restored_at||null, requests:0, notifications:0 }))) : { data:null, error:{ message:'Only sys admins' } },
    restore_session: a => { if (!sys()) return { data:null, error:{ message:'Only sys admins' } }; const l = (T.deletedLog||[]).find(x => x.id===a.p_log); if (!l || l.restored_at) return { data:null, error:{ message:'Not found' } };
      rows.push({ collection:'sessions', id:l.session_id, data:l.data }); l.restored_at = new Date().toISOString(); return ok(l.session_id); },
    bulk_session_notice: a => { (T.bulkNotices=T.bulkNotices||[]).push(a); return ok(1); },
    // subscriptions (simplified version of migration 0025)
    price_list: a => ok((T.prices||[]).filter(r => r.org===a.p_org).map(r => ({ coach:r.coach||null, sessions:r.sessions, single:r.single, group:r.group, validity:r.validity }))),
    set_price_list: a => { if (!subsMgr(a.p_org)) return { data:null, error:{ message:'Not allowed to manage subscriptions' } };
      T.prices = (T.prices||[]).filter(r => !(r.org===a.p_org && (r.coach||'')===(a.p_coach||''))).concat((a.p_rows||[]).map(r => ({ ...r, org:a.p_org, coach:a.p_coach||'' })));
      return ok((T.prices||[]).filter(r => r.org===a.p_org).map(r => ({ coach:r.coach||null, sessions:r.sessions, single:r.single, group:r.group, validity:r.validity }))); },
    save_subscription: a => { const p = a.p; if (!subsMgr(p.org)) return { data:null, error:{ message:'Not allowed to manage subscriptions' } }; T.subs = T.subs||[];
      const id = p.id || ('sub-' + hex()); const old = T.subs.find(x => x.id===id); const rec = { ...(old||{}), ...p, id, created_by: old ? old.created_by : uid() };
      if (old) Object.assign(old, rec); else T.subs.push(rec); T.lastSub = rec; return ok(id); },
    delete_subscription: a => { T.subs = (T.subs||[]).filter(x => x.id!==a.p_id); return ok(null); },
    set_makeup_eligible: a => { if (!subsMgr(a.p_org)) return { data:null, error:{ message:'Not allowed' } }; (T.elig = T.elig||{})[a.p_org+'|'+a.p_player] = !!a.p_value; return ok(null); },
    package_usage: a => ok(usage(a.p_player)),
    subs_overview: a => { if (!subsMgr(a.p_org)) return { data:null, error:{ message:'Not allowed' } };
      const pids = [...new Set([...(T.subs||[]).filter(x => x.org===a.p_org).map(x => x.player), ...rows.filter(r => r.collection==='trainees').map(r => r.id)])];
      const pk = [], un = []; pids.forEach(pid => { const u = usage(pid), nm = (doc('trainees', pid)||{data:{}}).data.name;
        u.packages.filter(p => p.org_id===a.p_org).forEach(p => pk.push({ ...p, player_id:pid, player_name:nm })); u.unpackaged.filter(x => x.org_id===a.p_org).forEach(x => un.push({ ...x, player_id:pid, player_name:nm })); });
      const m = new Date().toISOString().slice(0,7), mine = pk.filter(p => (p.created_at||'').startsWith(m)); const by = {};
      mine.forEach(p => { by[p.coach_id] = by[p.coach_id] || { coach_id:p.coach_id, coach_name:p.coach_name, total:0 }; by[p.coach_id].total += +p.price || 0; });
      return ok({ packages:pk, unpackaged:un, revenue:{ month:m, total:mine.reduce((t,p) => t + (+p.price||0), 0), byCoach:Object.values(by) } }); },
    // session messages (simplified version of migration 0026)
    session_thread: a => { const r = thRole(a.p_session, a.p_player); if (!r) return { data:null, error:{ message:"You can't see this conversation" } };
      return ok((T.msgs||[]).filter(m => m.session_id===a.p_session && m.player_id===a.p_player).map(m => ({ ...m, mine: m.sender===uid(), sender_name: name(m.sender) }))); },
    send_session_message: a => { const r = thRole(a.p_session, a.p_player); if (!r) return { data:null, error:{ message:"You can't write in this conversation" } };
      const b = String(a.p_body||'').trim(); if (!b) return { data:null, error:{ message:'Write a message first' } }; T.msgs = T.msgs||[];
      const m = { id: T.msgs.length+1, session_id:a.p_session, player_id:a.p_player, sender:uid(), from_coach: r==='coach', body:b, created_at:new Date().toISOString(), read_at:null }; T.msgs.push(m); return ok(m.id); },
    mark_thread_read: a => { const r = thRole(a.p_session, a.p_player); let n = 0; (T.msgs||[]).forEach(m => { if (r && m.session_id===a.p_session && m.player_id===a.p_player && !m.read_at && m.from_coach===(r==='player')) { m.read_at = new Date().toISOString(); n++; } }); return ok(n); },
    my_threads: () => { const g = {}; (T.msgs||[]).forEach(m => { const r = thRole(m.session_id, m.player_id); if (!r) return; const k = m.session_id+'|'+m.player_id;
        g[k] = g[k] || { session:m.session_id, player:m.player_id, total:0, unread:0 }; g[k].total++; if (!m.read_at && m.from_coach===(r==='player')) g[k].unread++; }); return ok(Object.values(g)); },
    allocate_sessions: a => { const sub = (T.subs||[]).find(x => x.id===a.p_sub); if (!sub) return { data:null, error:{ message:'Package not found' } };
      if (!subsMgr(sub.org)) return { data:null, error:{ message:'Not allowed' } }; const u = usage(sub.player), p = u.packages.find(x => x.id===sub.id);
      if ((a.p_sessions||[]).length > Math.max(0, p.unbooked)) return { data:null, error:{ message:'This package has only ' + p.unbooked + ' free session(s)' } };
      T.alloc = T.alloc||{}; a.p_sessions.forEach(id => { T.alloc[id+'|'+sub.player] = sub.id; });
      if (a.p_extend && sub.end) { const last = rows.filter(r => r.collection==='sessions' && a.p_sessions.includes(r.id)).map(r => r.data.date).sort().pop(); if (last > sub.end) sub.end = last; }
      T.lastAlloc = { sub:sub.id, sessions:a.p_sessions, extend:a.p_extend }; return ok(usage(sub.player)); },
    release_session: a => { delete (T.alloc||{})[a.p_session+'|'+a.p_player]; return ok(usage(a.p_player)); },
    my_player_order: () => ok(T.playerOrder||{}),
    set_player_order: a => { T.playerOrder = { ...(T.playerOrder||{}) }; if ((a.p_ids||[]).length) T.playerOrder[a.p_org] = a.p_ids; else delete T.playerOrder[a.p_org]; return ok(null); },
    touch_last_seen: () => { T.touched = (T.touched || 0) + 1; return ok(null); },
    my_notif_prefs: () => ok({...(T.notifPrefs||{}), vapid: T.vapid||null}),
    set_notif_prefs: a => { T.notifPrefs={...(T.notifPrefs||{}), ...a.p_prefs}; return ok(T.notifPrefs); },
    set_my_lang: a => { T.myLang=a.p_lang; return ok(null); },
    save_push_subscription: a => { (T.subs=T.subs||[]).push(a); return ok(null); },
    delete_push_subscription: a => { T.subs=(T.subs||[]).filter(x=>x.p_endpoint!==a.p_endpoint); return ok(null); },
    set_theme: a => { if(!sys()) return fail('only a sys admin can change the theme'); const st=(T.settings||(T.settings=[{key:'theme',value:'protour'}])).find(x=>x.key==='theme'); st.value=a.p_theme; return ok(null); },
    find_user_by_email: a => { const u=T.users.find(x=>(x.email||'').toLowerCase()===String(a.p_email).trim().toLowerCase()); return ok(u?u.id:null); },
    delete_user: a => { T.users=T.users.filter(x=>x.id!==a.p_user); rows.forEach(r=>{if(r.collection==='trainees'&&r.data.linkedUserId===a.p_user)r.data.linkedUserId=''}); return ok(1); },
    list_users: () => ok(T.users),
    set_user_role: a => { const u=T.users.find(x=>x.id===a.p_user); if(u) u.role=a.p_role; return ok(null); },
    doc_merge: a => { const r=doc(a.p_collection, a.p_id); if(!r || !canRead(r)) return fail('missing'); const nd=deep(r.data, a.p_patch); const cc=courtClash({collection:r.collection,id:r.id,data:nd}); if(cc) return fail(cc); r.data=nd; return ok(null); },
    court_busy: a => ok(T.hideBusy ? [] : rows.filter(r => r.collection==='sessions' && r.data.date===a.p_date && r.data.courtId && r.data.status!=='cancelled').map(r => ({session_id:r.id, court_id:r.data.courtId, start_time:r.data.time, duration:+r.data.duration||60, mine:r.data.coachId===uid()}))),
  };
  const realFetch = window.fetch;
  window.fetch = (u, o) => String(u).includes('/auth/v1/settings')
    ? Promise.resolve(new Response(JSON.stringify({ external: T.providers || {} }), { headers: { 'content-type': 'application/json' } }))
    : realFetch(u, o);
  window.supabase = {createClient(){return {
    from:q,
    storage:{from(bucket){return{
      upload:async(path,blob)=>{ if(path.split('/')[0]!==uid()) return {error:{message:'denied'}}; (T.uploads=T.uploads||[]).push({path,size:blob.size,type:blob.type}); return {data:{path},error:null}; },
      remove:async(paths)=>{ (T.removed=T.removed||[]).push(...paths); return {error:null}; },
      getPublicUrl:path=>({data:{publicUrl:'data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#3BB07A"/></svg>')+'#'+path}})}}},
    rpc(n,a){ return RPC[n] ? RPC[n](a||{}) : fail('unknown rpc '+n); },
    auth:{getSession:async()=>({data:{session:T.user?{user:T.user}:null}}),onAuthStateChange(cb){ /* like supabase-js: report the current session right after subscribing */ queueMicrotask(()=>cb('INITIAL_SESSION', T.user?{user:T.user}:null)); return{data:{subscription:{unsubscribe(){}}}}},
      signOut:async()=>({}),signInWithOAuth:async()=>({error:null}),signInWithPassword:async()=>({error:null}),signUp:async()=>({data:{session:null},error:null}),resetPasswordForEmail:async()=>({error:null}),updateUser:async(v)=>{(T.authUpdates=T.authUpdates||[]).push(v);return{data:{user:{...T.user,new_email:v.email||T.user.new_email}},error:null}}},
    channel(){const c={on(){return c},subscribe(){return c}};return c}, removeChannel(){}
  }}};
})();
