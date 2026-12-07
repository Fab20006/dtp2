(() => {
  'use strict';
  const C = window.CONFIG;
  const L = window.Tournoi;
  const key = L.key;

  const sbReady = !!(C.SUPABASE_URL && C.SUPABASE_ANON_KEY && window.supabase);
  const sheetReady = !!C.SHEET_ID;
  const sb = sbReady ? window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY) : null;

  const state = {
    teams: [], players: [], matches: [], maps: new Map(),
    user: null, me: null,
    sheetError: null, dbError: null,
    rules: null, rulesError: null,
    updatedAt: null, loaded: false,
  };

  /* =============================== Helpers =============================== */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    const add = (k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) k.forEach(add);
      else el.append(k.nodeType ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  }
  const $ = (s) => document.querySelector(s);
  const teamByTag = (tag) => state.teams.find((t) => key(t.tag) === key(tag));
  const playersOf = (teamId) => state.players.filter((p) => p.team_id === teamId);
  const signed = (n) => (n > 0 ? '+' + n : String(n));

  function hue(s) {
    let x = 0;
    for (const ch of String(s)) x = (x * 31 + ch.codePointAt(0)) >>> 0;
    return x % 360;
  }

  function toast(msg, type) {
    const t = h('div', { class: 'toast ' + (type === 'err' ? 'err' : 'ok') }, msg);
    $('#toasts').append(t);
    setTimeout(() => t.remove(), type === 'err' ? 6000 : 3000);
  }

  function friendly(e) {
    const m = (e && e.message) || String(e);
    if ((e && e.code === '23505') || /duplicate key|already registered/i.test(m)) return 'Ce nom ou ce tag est déjà pris.';
    if (/row-level security|permission denied/i.test(m)) return 'Action non autorisée.';
    return m;
  }

  /* =============================== Images =============================== */
  function avatar(p, size) {
    size = size || 48;
    const st = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`;
    if (p.avatar_url) return h('img', { class: 'avatar', src: p.avatar_url, alt: p.pseudo, loading: 'lazy', style: st });
    return h('div', { class: 'avatar avatar-ph', style: `${st};background:hsl(${hue(p.pseudo)} 55% 40%)`, 'aria-label': p.pseudo }, [...p.pseudo][0].toUpperCase());
  }

  function banner(t, cls) {
    if (t.banner_url) return h('img', { class: cls, src: t.banner_url, alt: '', loading: 'lazy' });
    const a = hue(t.name);
    return h('div', { class: cls + ' banner-ph', style: `background:linear-gradient(135deg,hsl(${a} 60% 40%),hsl(${(a + 55) % 360} 62% 28%))` }, h('span', {}, t.tag));
  }

  function loadImg(file) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file);
      const i = new Image();
      i.onload = () => { URL.revokeObjectURL(u); res(i); };
      i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Image illisible. Essaie un JPG, PNG ou WebP.")); };
      i.src = u;
    });
  }

  // Redimensionne avant l'envoi : photo de profil carrée (256 px) ou bannière (1400 px max de large).
  async function resizeImage(file, opt) {
    const img = await loadImg(file);
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    if (opt.size) {
      const s = Math.min(img.width, img.height);
      cv.width = cv.height = opt.size;
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, opt.size, opt.size);
    } else {
      const k = Math.min(1, opt.maxW / img.width);
      cv.width = Math.round(img.width * k);
      cv.height = Math.round(img.height * k);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
    }
    const blob = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.9));
    if (!blob) throw new Error("Impossible de traiter l'image.");
    return blob;
  }
  const extOf = (blob) => ({ 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[blob.type] || 'png');

  async function removeByUrl(bucket, url) {
    if (!url) return;
    const i = url.indexOf(`/${bucket}/`);
    if (i < 0) return;
    const path = decodeURIComponent(url.slice(i + bucket.length + 2).split('?')[0]);
    await sb.storage.from(bucket).remove([path]);
  }

  async function uploadImage(bucket, folder, file, opt) {
    const blob = await resizeImage(file, opt);
    const path = `${folder}/${Date.now()}.${extOf(blob)}`;
    const up = await sb.storage.from(bucket).upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
    if (up.error) throw up.error;
    return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }

  async function setAvatar(file) {
    const old = state.me.avatar_url;
    const url = await uploadImage('avatars', state.me.id, file, { size: 256 });
    const r = await sb.from('profiles').update({ avatar_url: url }).eq('id', state.me.id);
    if (r.error) throw r.error;
    await removeByUrl('avatars', old);
  }

  async function setBanner(team, file) {
    const old = team.banner_url;
    const url = await uploadImage('banners', team.id, file, { maxW: 1400 });
    const r = await sb.from('teams').update({ banner_url: url }).eq('id', team.id);
    if (r.error) throw r.error;
    await removeByUrl('banners', old);
  }

  /* =============================== Données =============================== */
  async function refreshDb() {
    if (!sb) return;
    const [t, p] = await Promise.all([
      sb.from('teams').select('*').order('created_at'),
      sb.from('profiles').select('id,pseudo,avatar_url,team_id,is_admin').order('pseudo'),
    ]);
    if (t.error || p.error) { state.dbError = (t.error || p.error).message; return; }
    state.dbError = null;
    state.teams = t.data;
    state.players = p.data;
    state.me = state.user ? p.data.find((x) => x.id === state.user.id) || null : null;
  }

  const sheetUrl = (tab) =>
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(C.SHEET_ID)}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(tab)}`;

  async function fetchTab(tab) {
    const r = await fetch(sheetUrl(tab), { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    if (/^\s*</.test(txt)) throw new Error('Le Sheet a renvoyé une page web au lieu de données');
    return L.toObjects(L.parseCSV(txt));
  }

  async function refreshSheet() {
    if (!sheetReady) return;
    try {
      const [m, r] = await Promise.all([fetchTab(C.SHEET_MATCHS), fetchTab(C.SHEET_RONDES)]);
      state.matches = L.buildMatches(m);
      state.maps = L.buildRondes(r);
      state.sheetError = null;
    } catch (e) {
      state.sheetError =
        "Impossible de lire le Google Sheet. Vérifie qu'il est partagé en « Tous les utilisateurs disposant du lien : lecteur » " +
        `et que les onglets s'appellent « ${C.SHEET_MATCHS} » et « ${C.SHEET_RONDES} ». (${e.message})`;
    }
  }

  async function loadRules() {
    try {
      const r = await fetch('regle.txt', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      state.rules = await r.text();
      state.rulesError = null;
    } catch (e) {
      state.rulesError = "Le fichier regle.txt est introuvable (" + e.message + ").";
    }
  }

  async function refreshAll() {
    await Promise.all([refreshDb(), refreshSheet()]);
    state.updatedAt = new Date();
    state.loaded = true;
  }

  /* =============================== Vues communes =============================== */
  const notice = (title, text) => h('div', { class: 'card notice' }, h('h2', {}, title), text ? h('p', {}, text) : null);

  function teamTag(t) { return h('span', { class: 'tag' }, t.tag); }

  function matchCard(m) {
    const side = (tag) => {
      const t = teamByTag(tag);
      const win = m.winner && key(m.winner) === key(tag);
      const lose = m.status === 'done' && !win;
      return h('div', { class: 'side' + (win ? ' win' : '') + (lose ? ' lose' : '') },
        t ? banner(t, 'side-banner') : h('div', { class: 'side-banner banner-ph', style: 'background:#2a2766' }, h('span', {}, tag)),
        h('div', { class: 'side-name' }, t ? t.name : tag),
        h('div', { class: 'side-tag' }, t ? teamTag(t) : h('span', { class: 'tag tag-unknown' }, tag)),
        t ? h('div', { class: 'stack' }, playersOf(t.id).map((p) => avatar(p, 30))) : null,
        win ? h('div', { class: 'badge-win' }, '🏆 Victoire') : null);
    };

    let mid;
    if (m.status === 'pending') {
      mid = h('div', { class: 'score' }, h('div', { class: 'vs' }, 'VS'), h('div', { class: 'muted' }, 'À jouer'));
    } else if (m.status === 'tie') {
      mid = h('div', { class: 'score' },
        h('div', { class: 'pts' }, `⭐ ${m.s1} - ${m.s2}`),
        h('div', { class: 'muted' }, 'Égalité parfaite'),
        h('div', { class: 'muted small' }, 'départage à renseigner'));
    } else if (!m.hasScore) {
      mid = h('div', { class: 'score' }, h('div', { class: 'vs' }, 'VS'), h('div', { class: 'muted' }, 'Victoire sur décision'));
    } else {
      mid = h('div', { class: 'score' },
        h('div', { class: 'pts' }, `⭐ ${m.s1} - ${m.s2}`),
        m.c1 != null && m.c2 != null ? h('div', { class: 'coins' }, `🪙 ${m.c1} - ${m.c2}`) : null);
    }
    if (m.time && m.status !== 'done') mid.prepend(h('div', { class: 'when' }, '🕒 ' + m.time));
    return h('article', { class: 'match' }, side(m.t1), mid, side(m.t2));
  }

  /* =============================== Vue : ronde en cours =============================== */
  function viewRonde() {
    if (state.sheetError) return notice('Google Sheet inaccessible', state.sheetError);
    const cur = L.currentRound(state.matches);
    if (cur == null) return notice('Pas encore de ronde', 'Les confrontations apparaîtront ici dès qu’elles seront renseignées dans le Google Sheet.');
    const map = state.maps.get(cur);
    const list = state.matches.filter((m) => m.round === cur);
    return h('section', {},
      h('h1', { class: 'round-title' }, `${L.roundLabel(cur, C.FINAL_ROUND)} - `, h('span', { class: map ? 'map' : 'map muted' }, map || 'map à annoncer')),
      h('div', { class: 'matches' }, list.map(matchCard)));
  }

  /* =============================== Vue : historique =============================== */
  function matchRow(m) {
    const cell = (tag, cls) => {
      const t = teamByTag(tag);
      const win = m.winner && key(m.winner) === key(tag);
      return h('div', { class: 'hrow-team ' + cls + (win ? ' win' : '') },
        t ? banner(t, 'mini-banner') : null,
        h('span', { class: 'hn' }, t ? t.name : tag), t ? teamTag(t) : null, win ? h('span', {}, '🏆') : null);
    };
    const score = m.hasScore
      ? h('div', { class: 'hrow-score' }, h('div', { class: 'pts' }, `⭐ ${m.s1} - ${m.s2}`),
        m.c1 != null && m.c2 != null ? h('div', { class: 'muted small' }, `🪙 ${m.c1} - ${m.c2}`) : null)
      : h('div', { class: 'hrow-score muted small' }, 'décision');
    return h('div', { class: 'hrow' }, cell(m.t1, 'l'), score, cell(m.t2, 'r'));
  }

  function viewHistorique() {
    if (state.sheetError) return notice('Google Sheet inaccessible', state.sheetError);
    const past = L.pastRounds(state.matches);
    if (!past.length) return notice('Pas encore de ronde terminée', 'Les résultats des rondes passées apparaîtront ici.');
    return h('section', {}, h('h1', {}, 'Historique des rondes'),
      past.map(({ round, matches }) => h('div', { class: 'card hround' },
        h('h2', {}, `${L.roundLabel(round, C.FINAL_ROUND)} - `, h('span', { class: 'map' }, state.maps.get(round) || 'map non renseignée')),
        matches.map(matchRow))));
  }

  /* =============================== Vue : classement =============================== */
  function viewClassement() {
    if (state.sheetError) return notice('Google Sheet inaccessible', state.sheetError);
    if (!state.teams.length) return notice('Aucune équipe pour le moment', 'Le classement apparaîtra quand les équipes seront créées.');
    const poule = state.matches.filter((m) => m.round !== C.FINAL_ROUND);
    const rows = L.standings(state.teams, poule);
    const started = rows.some((r) => r.played > 0);

    const table = h('div', { class: 'card table-wrap' },
      h('table', { class: 'rank' },
        h('thead', {}, h('tr', {},
          h('th', {}, '#'), h('th', { class: 'left' }, 'Équipe'), h('th', {}, 'J'), h('th', {}, 'V'), h('th', {}, 'D'),
          h('th', { title: 'Écart de stars' }, '⭐ ±'), h('th', { title: 'Écart de coins' }, '🪙 ±'))),
        h('tbody', {}, rows.map((r) =>
          h('tr', { class: started && r.rank <= 2 ? 'qualified' : '' },
            h('td', { class: 'pos' }, r.rank),
            h('td', { class: 'left' }, h('div', { class: 'team-cell' }, banner(r.team, 'mini-banner'), h('div', {}, h('div', { class: 'tn' }, r.team.name), teamTag(r.team)))),
            h('td', {}, r.played), h('td', { class: r.w ? 'w' : '' }, r.w), h('td', {}, r.l),
            h('td', {}, signed(r.stars)), h('td', {}, signed(r.coins)))))));

    const finals = state.matches.filter((m) => m.round === C.FINAL_ROUND);
    let finale = null;
    if (finals.length) {
      const champ = finals.find((m) => m.status === 'done');
      const ct = champ && teamByTag(champ.winner);
      finale = h('section', { class: 'finale' },
        h('h2', {}, 'Finale'),
        ct ? h('div', { class: 'champion' }, '🏆 Champions : ', h('strong', {}, ct.name)) : null,
        h('div', { class: 'matches' }, finals.map(matchCard)));
    }

    return h('section', {},
      h('h1', {}, 'Classement'),
      table,
      h('p', { class: 'muted small legend' }, 'Tri : victoires, puis écart de stars, puis écart de coins. Les 2 premières équipes jouent la finale.'),
      finale);
  }

  /* =============================== Vue : équipes =============================== */
  function viewEquipes() {
    if (state.dbError) return notice('Base de données inaccessible', state.dbError);
    if (!state.teams.length) return notice('Aucune équipe pour le moment', 'Les équipes seront présentées ici dès leur création.');
    return h('section', {},
      h('h1', {}, 'Les équipes'),
      h('div', { class: 'teams' }, state.teams.map((t) => {
        const pl = playersOf(t.id);
        return h('article', { class: 'team card' },
          banner(t, 'team-banner'),
          h('div', { class: 'team-head' }, h('h2', {}, t.name), teamTag(t)),
          pl.length
            ? h('ul', { class: 'roster' }, pl.map((p) => h('li', {}, avatar(p, 56), h('span', {}, p.pseudo))))
            : h('p', { class: 'muted' }, 'Aucun joueur pour le moment.'));
      })));
  }

  /* =============================== Vue : règlement =============================== */
  function inline(text) {
    return text.split(/(\*\*[^*]+\*\*)/g).map((part) =>
      /^\*\*[^*]+\*\*$/.test(part) ? h('strong', {}, part.slice(2, -2)) : part);
  }

  function renderRules(txt) {
    const out = [];
    let para = [], list = null;
    const flushPara = () => { if (para.length) { out.push(h('p', {}, para.flatMap((l, i) => (i ? [h('br'), inline(l)] : [inline(l)])))); para = []; } };
    const flushList = () => { if (list) { out.push(h('ul', {}, list.map((li) => h('li', {}, inline(li))))); list = null; } };
    for (const raw of txt.replace(/\r/g, '').split('\n')) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { flushPara(); flushList(); }
      else if ((m = line.match(/^##\s+(.*)/))) { flushPara(); flushList(); out.push(h('h3', {}, inline(m[1]))); }
      else if ((m = line.match(/^#\s+(.*)/))) { flushPara(); flushList(); out.push(h('h2', {}, inline(m[1]))); }
      else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { flushPara(); (list = list || []).push(m[1]); }
      else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
    return out;
  }

  function viewReglement() {
    if (state.rulesError) return notice('Règlement indisponible', state.rulesError);
    if (state.rules == null) return h('p', { class: 'muted center' }, 'Chargement…');
    return h('section', {}, h('h1', {}, 'Règlement'), h('div', { class: 'card rules' }, renderRules(state.rules)));
  }

  /* =============================== Comptes =============================== */
  async function emailFor(pseudo) {
    const data = new TextEncoder().encode(pseudo.trim().toLowerCase().normalize('NFC'));
    const buf = await crypto.subtle.digest('SHA-256', data);
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    return `p${hex}@${C.EMAIL_DOMAIN}`;
  }

  async function signUp(pseudo, pwd) {
    const { data, error } = await sb.auth.signUp({
      email: await emailFor(pseudo), password: pwd, options: { data: { pseudo } },
    });
    if (error) {
      if (/already registered/i.test(error.message)) throw new Error('Ce pseudo est déjà pris.');
      if (/Database error/i.test(error.message)) throw new Error('Pseudo invalide ou déjà pris.');
      throw error;
    }
    if (!data.session) {
      throw new Error("Compte créé, mais Supabase demande une confirmation par e-mail. Désactive « Confirm email » dans Authentication > Sign In / Providers > Email.");
    }
  }

  async function signIn(pseudo, pwd) {
    const { error } = await sb.auth.signInWithPassword({ email: await emailFor(pseudo), password: pwd });
    if (error) throw new Error(/invalid login/i.test(error.message) ? 'Pseudo ou mot de passe incorrect.' : error.message);
  }

  function openAuthDialog(startMode) {
    let mode = startMode || 'login';
    const dlg = h('dialog', { class: 'dlg' });
    const err = h('p', { class: 'form-err', role: 'alert' });
    const pseudo = h('input', { type: 'text', name: 'pseudo', autocomplete: 'username', minlength: 2, maxlength: 20, required: true });
    const pwd = h('input', { type: 'password', name: 'pwd', minlength: 6, required: true });
    const submit = h('button', { class: 'btn', type: 'submit' });
    const title = h('h2', {});
    const switcher = h('button', { class: 'link', type: 'button' });

    const paint = () => {
      title.textContent = mode === 'login' ? 'Connexion' : 'Créer un compte';
      submit.textContent = mode === 'login' ? 'Se connecter' : 'Créer mon compte';
      switcher.textContent = mode === 'login' ? 'Pas de compte ? En créer un' : 'Déjà un compte ? Se connecter';
      pwd.setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
      err.textContent = '';
    };
    switcher.addEventListener('click', () => { mode = mode === 'login' ? 'signup' : 'login'; paint(); });

    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        const p = pseudo.value.trim();
        if (p.length < 2 || p.length > 20) { err.textContent = 'Le pseudo doit faire entre 2 et 20 caractères.'; return; }
        submit.disabled = true;
        try {
          if (mode === 'login') await signIn(p, pwd.value); else await signUp(p, pwd.value);
          dlg.close();
          toast(mode === 'login' ? 'Connecté !' : 'Compte créé, bienvenue !');
        } catch (ex) { err.textContent = friendly(ex); }
        submit.disabled = false;
      },
    },
      title,
      h('label', {}, 'Pseudo', pseudo),
      h('label', {}, 'Mot de passe', pwd, h('small', { class: 'muted' }, '6 caractères minimum')),
      err,
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Annuler'), submit),
      h('div', { class: 'center' }, switcher));

    dlg.append(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    paint();
    dlg.showModal();
    pseudo.focus();
  }

  function viewCompte() {
    if (!state.user) {
      return h('section', {}, h('h1', {}, 'Mon compte'),
        h('div', { class: 'card center' }, h('p', {}, 'Connecte-toi pour gérer ta photo de profil.'),
          h('button', { class: 'btn', onclick: () => openAuthDialog('login') }, 'Se connecter')));
    }
    const me = state.me;
    if (!me) return h('p', { class: 'muted center' }, 'Chargement de ton profil…');
    const team = state.teams.find((t) => t.id === me.team_id);
    const fileInput = h('input', {
      type: 'file', accept: 'image/*', class: 'sr-only',
      onchange: async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try { await setAvatar(f); toast('Photo mise à jour'); await refreshDb(); render(); }
        catch (ex) { toast(friendly(ex), 'err'); }
      },
    });
    return h('section', {}, h('h1', {}, 'Mon compte'),
      h('div', { class: 'card profile' },
        avatar(me, 112),
        h('div', { class: 'profile-info' },
          h('h2', {}, me.pseudo, me.is_admin ? h('span', { class: 'chip' }, 'Admin') : null),
          team ? h('p', {}, 'Équipe : ', h('strong', {}, team.name), ' ', teamTag(team)) : h('p', { class: 'muted' }, "Tu n'as pas encore d'équipe : un admin va t'y ajouter."),
          h('div', { class: 'row' },
            h('label', { class: 'btn' }, me.avatar_url ? 'Changer ma photo' : 'Ajouter une photo', fileInput),
            me.avatar_url ? h('button', {
              class: 'btn ghost',
              onclick: async () => {
                try {
                  const old = me.avatar_url;
                  const r = await sb.from('profiles').update({ avatar_url: null }).eq('id', me.id);
                  if (r.error) throw r.error;
                  await removeByUrl('avatars', old);
                  toast('Photo supprimée'); await refreshDb(); render();
                } catch (ex) { toast(friendly(ex), 'err'); }
              },
            }, 'Supprimer ma photo') : null))));
  }

  /* =============================== Vue : admin =============================== */
  async function act(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); await refreshDb(); render(); }
    catch (e) { toast(friendly(e), 'err'); }
  }

  function adminCreateTeam() {
    const full = state.teams.length >= C.MAX_TEAMS;
    const name = h('input', { type: 'text', placeholder: "Nom de l'équipe", maxlength: 40, minlength: 2, required: true });
    const tag = h('input', { type: 'text', placeholder: 'Tag (2 à 5 caractères)', maxlength: 5, minlength: 2, required: true });
    const file = h('input', { type: 'file', accept: 'image/*' });
    return h('form', {
      class: 'card form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        act(async () => {
          const r = await sb.from('teams').insert({ name: name.value.trim(), tag: tag.value.trim() }).select().single();
          if (r.error) throw r.error;
          if (file.files[0]) {
            try { await setBanner(r.data, file.files[0]); }
            catch (ex) { toast("Équipe créée, mais la bannière n'a pas pu être envoyée : " + friendly(ex), 'err'); }
          }
        }, 'Équipe créée');
      },
    },
      h('h3', {}, `Créer une équipe (${state.teams.length}/${C.MAX_TEAMS})`),
      full ? h('p', { class: 'muted' }, `Les ${C.MAX_TEAMS} équipes sont créées.`) : null,
      h('label', {}, 'Nom', name), h('label', {}, 'Tag', tag),
      h('label', {}, 'Bannière (facultatif)', file),
      h('div', {}, h('button', { class: 'btn', type: 'submit', disabled: full }, 'Créer l’équipe')));
  }

  function adminTeamRow(t) {
    const n = playersOf(t.id).length;
    const name = h('input', { type: 'text', value: t.name, maxlength: 40, minlength: 2 });
    const tag = h('input', { type: 'text', value: t.tag, maxlength: 5, minlength: 2, class: 'short' });
    const file = h('input', {
      type: 'file', accept: 'image/*', class: 'sr-only',
      onchange: (e) => { const f = e.target.files[0]; if (f) act(() => setBanner(t, f), 'Bannière mise à jour'); },
    });
    return h('div', { class: 'card admin-team' },
      banner(t, 'admin-banner'),
      h('div', { class: 'admin-team-body' },
        h('div', { class: 'row' }, name, tag,
          h('button', {
            class: 'btn small',
            onclick: () => act(async () => {
              const r = await sb.from('teams').update({ name: name.value.trim(), tag: tag.value.trim() }).eq('id', t.id);
              if (r.error) throw r.error;
            }, 'Équipe enregistrée'),
          }, 'Enregistrer')),
        h('p', { class: n < C.MIN_PLAYERS ? 'warn small' : 'muted small' },
          `${n} joueur${n > 1 ? 's' : ''} (${C.MIN_PLAYERS} à ${C.MAX_PLAYERS})` + (n < C.MIN_PLAYERS ? ' : équipe incomplète' : '')),
        h('div', { class: 'row' },
          h('label', { class: 'btn ghost small' }, t.banner_url ? 'Changer la bannière' : 'Ajouter une bannière', file),
          t.banner_url ? h('button', {
            class: 'btn ghost small',
            onclick: () => act(async () => {
              const old = t.banner_url;
              const r = await sb.from('teams').update({ banner_url: null }).eq('id', t.id);
              if (r.error) throw r.error;
              await removeByUrl('banners', old);
            }, 'Bannière supprimée'),
          }, 'Supprimer la bannière') : null,
          h('button', {
            class: 'btn danger small',
            onclick: () => {
              if (!confirm(`Supprimer l'équipe « ${t.name} » ? Ses joueurs resteront sans équipe.`)) return;
              act(async () => {
                const old = t.banner_url;
                const r = await sb.from('teams').delete().eq('id', t.id);
                if (r.error) throw r.error;
                await removeByUrl('banners', old);
              }, 'Équipe supprimée');
            },
          }, 'Supprimer l’équipe'))));
  }

  function adminPlayerRow(p) {
    const counts = new Map(state.teams.map((t) => [t.id, playersOf(t.id).length]));
    const sel = h('select', {
      onchange: (e) => act(async () => {
        const r = await sb.from('profiles').update({ team_id: e.target.value || null }).eq('id', p.id);
        if (r.error) throw r.error;
      }, 'Équipe du joueur mise à jour'),
    },
      h('option', { value: '' }, '- aucune équipe -'),
      state.teams.map((t) => {
        const full = counts.get(t.id) >= C.MAX_PLAYERS && t.id !== p.team_id;
        return h('option', { value: t.id, selected: t.id === p.team_id, disabled: full }, `${t.name} (${counts.get(t.id)}/${C.MAX_PLAYERS})`);
      }));
    const isSelf = state.me && p.id === state.me.id;
    return h('tr', {},
      h('td', {}, h('div', { class: 'team-cell' }, avatar(p, 36), h('span', {}, p.pseudo), p.is_admin ? h('span', { class: 'chip' }, 'Admin') : null)),
      h('td', {}, sel),
      h('td', { class: 'right' }, isSelf ? null : h('button', {
        class: 'btn danger small',
        onclick: () => {
          if (!confirm(`Supprimer définitivement le compte de « ${p.pseudo} » ?`)) return;
          act(async () => {
            const ls = await sb.storage.from('avatars').list(p.id);
            if (ls.data && ls.data.length) await sb.storage.from('avatars').remove(ls.data.map((f) => `${p.id}/${f.name}`));
            const r = await sb.rpc('admin_delete_user', { target: p.id });
            if (r.error) throw r.error;
          }, 'Compte supprimé');
        },
      }, 'Supprimer le compte')));
  }

  function viewAdmin() {
    if (!state.me || !state.me.is_admin) return notice('Accès réservé aux admins');
    const warns = state.sheetError ? [] : L.warnings(state.teams, state.matches, C.FINAL_ROUND);
    return h('section', {},
      h('h1', {}, 'Administration'),
      h('h2', {}, 'Équipes'),
      adminCreateTeam(),
      h('div', { class: 'admin-teams' }, state.teams.map(adminTeamRow)),
      h('h2', {}, `Joueurs (${state.players.length})`),
      state.players.length
        ? h('div', { class: 'card table-wrap' }, h('table', { class: 'plain' },
          h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Pseudo'), h('th', { class: 'left' }, 'Équipe'), h('th', {}, ''))),
          h('tbody', {}, state.players.map(adminPlayerRow))))
        : h('p', { class: 'muted' }, 'Aucun compte.'),
      h('h2', {}, 'Vérification du Google Sheet'),
      state.sheetError ? h('p', { class: 'warn' }, state.sheetError)
        : warns.length ? h('ul', { class: 'card warn-list' }, warns.map((w) => h('li', {}, w)))
          : h('p', { class: 'muted' }, 'Rien à signaler ✔'));
  }

  /* =============================== Shell / routage =============================== */
  const ROUTES = {
    ronde: { label: 'Ronde en cours', view: viewRonde },
    historique: { label: 'Historique', view: viewHistorique },
    classement: { label: 'Classement', view: viewClassement },
    equipes: { label: 'Équipes', view: viewEquipes },
    reglement: { label: 'Règlement', view: viewReglement },
    compte: { label: 'Mon compte', view: viewCompte, auth: true },
    admin: { label: 'Admin', view: viewAdmin, admin: true },
  };
  const AUTO_REFRESH_ROUTES = new Set(['ronde', 'historique', 'classement', 'equipes']);

  const currentRoute = () => {
    const r = location.hash.replace('#', '');
    return ROUTES[r] ? r : 'ronde';
  };

  function setupScreen() {
    return h('div', { class: 'card notice' },
      h('h2', {}, 'Configuration à terminer'),
      h('p', {}, 'Ouvre js/config.js et renseigne :'),
      h('ul', {},
        !C.SUPABASE_URL || !C.SUPABASE_ANON_KEY ? h('li', {}, 'SUPABASE_URL et SUPABASE_ANON_KEY') : null,
        !C.SHEET_ID ? h('li', {}, 'SHEET_ID (l’identifiant de ton Google Sheet)') : null,
        !window.supabase ? h('li', {}, 'La librairie Supabase n’a pas pu se charger (connexion internet ?)') : null),
      h('p', { class: 'muted' }, 'Le README explique chaque étape.'));
  }

  function render() {
    document.title = C.TITLE;
    $('#brand-title').textContent = C.TITLE;

    const route = currentRoute();
    const isAdmin = !!(state.me && state.me.is_admin);
    const tabs = Object.entries(ROUTES).filter(([, r]) => (!r.auth || state.user) && (!r.admin || isAdmin));
    $('#nav').replaceChildren(...tabs.map(([k, r]) => h('a', { href: '#' + k, class: k === route ? 'active' : '' }, r.label)));

    const auth = $('#auth');
    if (!sbReady) auth.replaceChildren();
    else if (state.user) {
      auth.replaceChildren(
        state.me ? h('a', { href: '#compte', class: 'who', title: 'Mon compte' }, avatar(state.me, 32), h('span', {}, state.me.pseudo)) : null,
        h('button', { class: 'btn ghost small', onclick: () => sb.auth.signOut().then(() => { if (ROUTES[currentRoute()].auth || ROUTES[currentRoute()].admin) location.hash = '#ronde'; }) }, 'Déconnexion'));
    } else {
      auth.replaceChildren(h('button', { class: 'btn small', onclick: () => openAuthDialog('login') }, 'Connexion'));
    }

    const main = $('#main');
    if (!sbReady || !sheetReady) { main.replaceChildren(setupScreen()); return; }
    if (!state.loaded) { main.replaceChildren(h('p', { class: 'muted center' }, 'Chargement…')); return; }
    const def = ROUTES[route];
    main.replaceChildren(def.view());

    $('#foot').textContent = state.updatedAt ? 'Mis à jour à ' + state.updatedAt.toLocaleTimeString('fr-FR') : '';
  }

  /* =============================== Démarrage =============================== */
  async function start() {
    window.addEventListener('hashchange', () => {
      if (currentRoute() === 'reglement') loadRules().then(render);
      render();
      window.scrollTo(0, 0);
    });
    render();
    if (!sbReady || !sheetReady) return;

    const { data } = await sb.auth.getSession();
    state.user = data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((_evt, session) => {
      state.user = session ? session.user : null;
      setTimeout(async () => { await refreshDb(); render(); }, 0);
    });

    await Promise.all([refreshAll(), loadRules()]);
    render();

    setInterval(async () => {
      if (document.hidden || document.querySelector('dialog[open]')) return;
      await refreshAll();
      if (AUTO_REFRESH_ROUTES.has(currentRoute())) render();
    }, Math.max(15, C.REFRESH_SECONDS) * 1000);
  }

  start();
})();