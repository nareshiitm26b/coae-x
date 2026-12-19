/* CoAE X: every page talks to Supabase only through this file. */
(function () {
  var C = window.COAE_CONFIG || {};
  var ok = !!(window.supabase && C.url && C.anon && !/YOUR/.test(C.url + C.anon));
  var sb = ok ? window.supabase.createClient(C.url, C.anon, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'coae-auth' } }) : null;
  var A = { sb: sb, cfg: C, ok: ok, meId: null };
  function need() { if (!sb) throw new Error('The app is not set up yet. Fill in coae-config.js'); }
  function chk(r) { if (r && r.error) throw r.error; return r; }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function safe(q) { return q.then(function (r) { return r; }, function () { return { data: null }; }); }
  var never = function () { return new Promise(function () {}); };

  A.rid = function () { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2); };
  A.url = function (p) { return p ? C.url + '/storage/v1/object/public/coae/' + p : null; };
  A.msg = function (e) {
    var m = String((e && e.message) || e || '').toLowerCase();
    if (m.indexOf('invalid code') > -1 || m.indexOf('already a member') > -1) return 'That code is not valid, or it was already used.';
    if (m.indexOf('username taken') > -1) return 'That name is taken. Try another one.';
    if (m.indexOf('posts are full') > -1) return "Today's posts are full. Try again tomorrow.";
    if (m.indexOf('locked') > -1) return 'The admin post is locked for 24 hours.';
    if (m.indexOf('birthday') > -1) return 'Birthday today, so posting is paused.';
    if (m.indexOf('failed to fetch') > -1 || m.indexOf('network') > -1) return 'No internet. Please try again.';
    return (e && e.message) || 'Something went wrong.';
  };

  /* ---- who am I ---- */
  A.me = function () {
    need();
    return sb.auth.getSession().then(function (r) {
      if (!r.data.session) return null;
      return sb.rpc('my_profile').then(chk).then(function (x) {
        var p = x.data && x.data[0];
        if (!p) return null;
        p.photo = A.url(p.photo_path); A.meId = p.id;
        save('coae_state', p.username ? 'home' : 'profile');
        save('coae_me', JSON.stringify(p));
        return p;
      });
    });
  };
  /* resolves with the member, or sends the person to the right page */
  A.guard = function (o) {
    return A.me().catch(function (e) {
      var c = null; try { c = JSON.parse(localStorage.getItem('coae_me') || 'null'); } catch (x) {}
      if (c && /fetch|network/i.test(String(e && e.message))) { A.meId = c.id; return c; }   /* offline: use the saved copy */
      return null;
    }).then(function (p) {
      if (!p) { save('coae_state', 'open'); location.replace('coae-open.html'); return never(); }
      if (!p.username && !(o && o.allowNoName)) { location.replace('coae-profile.html'); return never(); }
      return p;
    });
  };
  A.claim = function (code) {
    need();
    return sb.auth.getSession().then(function (r) {
      return r.data.session || sb.auth.signInAnonymously().then(chk);
    }).then(function () { return sb.rpc('claim_code', { p_code: code }); }).then(chk).then(A.me);
  };

  /* ---- photos ---- */
  A.upload = function (folder, blob) {
    need();
    var path = folder + '/' + A.rid() + '.webp';
    return sb.storage.from('coae').upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000' }).then(chk).then(function () { return path; });
  };
  A.saveProfile = function (o) {
    need();
    var up = o.blob ? A.upload('profiles', o.blob) : Promise.resolve(null);
    return up.then(function (path) { return sb.rpc('save_profile', { p_username: o.username, p_dob: o.dob, p_photo: path }); }).then(chk).then(function () { save('coae_state', 'home'); });
  };

  /* ---- home ---- */
  A.homeData = function () {
    return A.guard().then(function (me) {
      return Promise.all([
        safe(sb.from('defaults').select('slot,image_path').order('slot')),
        safe(sb.from('special_posts').select('image_path,message,expires_at').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1)),
        safe(sb.rpc('birthdays_today'))
      ]).then(function (a) {
        var s = a[1].data && a[1].data[0];
        return {
          me: me,
          defaults: (a[0].data || []).map(function (r) { return A.url(r.image_path); }),
          special: s ? { img: A.url(s.image_path), msg: s.message || '', exp: Date.parse(s.expires_at) } : null,
          birthdays: (a[2].data || []).map(function (b) { return { name: b.username, photo: A.url(b.photo_path) }; })
        };
      });
    });
  };

  /* ---- posts ---- */
  function tally(rows, meId) {
    var r = {}, m = null;
    (rows || []).forEach(function (x) { r[x.sticker] = (r[x.sticker] || 0) + 1; if (x.member_id === meId) m = x.sticker; });
    return { r: r, m: m };
  }
  A.feed = function () {
    need();
    var meId = A.meId;
    return Promise.all([
      sb.from('public_members').select('id,username,photo_path'),
      sb.from('posts').select('id,member_id,image_path,created_at').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(80)
    ]).then(function (a) {
      chk(a[0]); chk(a[1]);
      var mem = {}; (a[0].data || []).forEach(function (m) { mem[m.id] = m; });
      var posts = a[1].data || [];
      if (!posts.length) return [];
      var ids = posts.map(function (p) { return p.id; });
      return Promise.all([
        sb.from('post_reactions').select('post_id,member_id,sticker').in('post_id', ids),
        sb.from('comments').select('id,post_id,member_id,body,sticker,created_at').in('post_id', ids).order('created_at')
      ]).then(function (b) {
        chk(b[0]); chk(b[1]);
        var cm = b[1].data || [], cids = cm.map(function (c) { return c.id; });
        return (cids.length ? sb.from('comment_reactions').select('comment_id,member_id,sticker').in('comment_id', cids) : Promise.resolve({ data: [] })).then(function (cr) {
          chk(cr);
          var pr = {}, cx = {};
          (b[0].data || []).forEach(function (x) { (pr[x.post_id] = pr[x.post_id] || []).push(x); });
          (cr.data || []).forEach(function (x) { (cx[x.comment_id] = cx[x.comment_id] || []).push(x); });
          return posts.map(function (p) {
            var u = mem[p.member_id] || {}, t = tally(pr[p.id], meId);
            return {
              id: p.id, kind: 'post', u: u.username || 'Member', photo: A.url(u.photo_path), src: A.url(p.image_path),
              t: Date.parse(p.created_at), r: t.r, m: t.m,
              cm: cm.filter(function (c) { return c.post_id === p.id; }).map(function (c) {
                var cu = mem[c.member_id] || {}, ct = tally(cx[c.id], meId);
                return { id: c.id, kind: 'comment', u: cu.username || 'Member', photo: A.url(cu.photo_path), t: c.body, s: c.sticker, r: ct.r, m: ct.m };
              })
            };
          });
        });
      });
    });
  };
  var RT = { post: ['post_reactions', 'post_id'], comment: ['comment_reactions', 'comment_id'], msg: ['chat_reactions', 'message_id'] };
  A.setReaction = function (kind, id, sticker) {
    need();
    if (!id || !RT[kind]) return Promise.resolve();
    var t = RT[kind], q = sb.from(t[0]);
    if (!sticker) return q.delete().eq(t[1], id).eq('member_id', A.meId).then(chk);
    var row = { member_id: A.meId, sticker: sticker }; row[t[1]] = id;
    return q.upsert(row, { onConflict: t[1] + ',member_id' }).then(chk);
  };
  A.addComment = function (postId, o) {
    need();
    return sb.from('comments').insert({ post_id: postId, member_id: A.meId, body: o.body || null, sticker: o.sticker || null }).select('id').single().then(chk).then(function (r) { return r.data; });
  };
  A.addPost = function (blob) {
    need();
    return A.canPost().then(function (o) {
      if (!o.open) throw new Error("Today's posts are full");
      return A.upload('posts', blob);
    }).then(function (path) { return sb.from('posts').insert({ member_id: A.meId, image_path: path }).then(chk); });
  };
  A.canPost = function () { need(); return sb.rpc('can_post').then(chk).then(function (r) { return r.data || { open: true }; }); };

  /* ---- Atti chat ---- */
  A.memberCount = function () { need(); return sb.rpc('member_count').then(chk).then(function (r) { return r.data || 0; }); };
  A.chat = function () {
    need();
    var meId = A.meId;
    return Promise.all([
      sb.from('public_members').select('id,username'),
      sb.from('chat_messages').select('id,member_id,body,photo_path,sticker,created_at').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(150)
    ]).then(function (a) {
      chk(a[0]); chk(a[1]);
      var mem = {}; (a[0].data || []).forEach(function (m) { mem[m.id] = m.username; });
      var rows = (a[1].data || []).reverse();
      if (!rows.length) return [];
      return sb.from('chat_reactions').select('message_id,member_id,sticker').in('message_id', rows.map(function (r) { return r.id; })).then(function (rx) {
        chk(rx);
        var by = {}; (rx.data || []).forEach(function (x) { (by[x.message_id] = by[x.message_id] || []).push(x); });
        return rows.map(function (m) {
          var t = tally(by[m.id], meId);
          return { id: m.id, kind: 'msg', u: mem[m.member_id] || 'Member', me: m.member_id === meId, text: m.body, photo: A.url(m.photo_path), s: m.sticker, t: Date.parse(m.created_at), r: t.r, m: t.m };
        });
      });
    });
  };
  A.sendChat = function (o) {
    need();
    var up = o.blob ? A.upload('chat', o.blob) : Promise.resolve(null);
    return up.then(function (path) {
      return sb.from('chat_messages').insert({ member_id: A.meId, body: o.body || null, sticker: o.sticker || null, photo_path: path }).select('id').single();
    }).then(chk).then(function (r) { return r.data; });
  };
  A.onChat = function (cb) {
    need();
    return sb.channel('coae-chat')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages' }, cb)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reactions' }, cb)
      .subscribe();
  };

  /* ---- notifications ---- */
  function b64u(s) { var p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) o[i] = r.charCodeAt(i); return o; }
  A.subscribePush = function () {
    need();
    if (!C.vapid || !('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve();
    return navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(C.vapid) }); });
    }).then(function (s) {
      var j = s.toJSON();
      return sb.rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    }).then(chk);
  };

  /* ---- admin ---- */
  A.adminLogin = function (email, pass) { need(); return sb.auth.signInWithPassword({ email: email, password: pass }).then(chk); };
  A.adminLogout = function () { return sb.auth.signOut(); };
  A.adminMembers = function () { return sb.rpc('admin_members').then(chk).then(function (r) { return r.data || []; }); };
  A.adminCreate = function (name) { return sb.rpc('admin_create_member', { p_name: name }).then(chk).then(function (r) { return r.data; }); };
  A.adminNewCode = function (id) { return sb.rpc('admin_new_code', { p_id: id }).then(chk).then(function (r) { return r.data; }); };
  A.defaults = function () { return sb.from('defaults').select('slot,image_path').order('slot').then(chk).then(function (r) { return r.data || []; }); };
  A.setDefault = function (slot, blob, oldPath) {
    return A.upload('admin', blob).then(function (path) {
      return sb.from('defaults').upsert({ slot: slot, image_path: path }).then(chk).then(function () { if (oldPath) sb.storage.from('coae').remove([oldPath]); });
    });
  };
  A.removeDefault = function (slot, path) {
    return sb.from('defaults').delete().eq('slot', slot).then(chk).then(function () { if (path) sb.storage.from('coae').remove([path]); });
  };
  A.activeSpecial = function () {
    return sb.from('special_posts').select('image_path,message,expires_at').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1).then(chk).then(function (r) {
      var s = r.data && r.data[0];
      return s ? { img: A.url(s.image_path), msg: s.message || '', exp: Date.parse(s.expires_at) } : null;
    });
  };
  A.postSpecial = function (blob, msg) { return A.upload('admin', blob).then(function (p) { return sb.from('special_posts').insert({ image_path: p, message: msg || null }); }).then(chk); };
  A.birthdays = function () { return sb.rpc('birthdays_today').then(chk).then(function (r) { return r.data || []; }); };
  A.setCap = function (n) { return sb.rpc('admin_set_cap', { p_cap: n }).then(chk); };

  window.COAE = A;
})();
