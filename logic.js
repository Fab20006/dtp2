/* Logique pure du tournoi (sans DOM) : lecture du Google Sheet, vainqueurs, classement.
   Utilisable dans le navigateur (window.Tournoi) et dans Node (tests). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Tournoi = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const strip = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const normHeader = (h) => strip(h).toLowerCase().replace(/[^a-z0-9]/g, '');
  const key = (t) => String(t == null ? '' : t).trim().toLowerCase();

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    const rows = [];
    let row = [], cur = '', q = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = ''; rows.push(row); row = [];
      } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  function toObjects(rows) {
    if (!rows.length) return [];
    const head = rows[0].map(normHeader);
    return rows.slice(1).map((r) => {
      const o = {};
      head.forEach((h, i) => { if (h) o[h] = (r[i] == null ? '' : r[i]).trim(); });
      return o;
    });
  }

  const num = (v) => {
    if (v == null) return null;
    const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  /* ---------- Matchs ---------- */
  // Un match : stars/coins plus élevés gagnent (stars d'abord, coins en cas d'égalité),
  // la colonne "Vainqueur" (tag) force le résultat, par exemple en cas d'égalité parfaite.
  function resolveMatch(m) {
    const hasScore = m.s1 != null && m.s2 != null;
    const o = key(m.override);
    let winner = null, badOverride = false;
    if (o) {
      if (o === key(m.t1)) winner = m.t1;
      else if (o === key(m.t2)) winner = m.t2;
      else badOverride = true;
    }
    if (!winner && hasScore) {
      if (m.s1 !== m.s2) winner = m.s1 > m.s2 ? m.t1 : m.t2;
      else if (m.c1 != null && m.c2 != null && m.c1 !== m.c2) winner = m.c1 > m.c2 ? m.t1 : m.t2;
    }
    const status = winner ? 'done' : hasScore ? 'tie' : 'pending';
    return Object.assign({}, m, { hasScore, winner, status, badOverride });
  }

  function buildMatches(objs) {
    return objs
      .map((o) => ({
        round: num(o.ronde),
        t1: (o.equipe1 || '').trim(),
        t2: (o.equipe2 || '').trim(),
        s1: num(o.stars1), c1: num(o.coins1),
        s2: num(o.stars2), c2: num(o.coins2),
        override: (o.vainqueur || '').trim(),
        time: (o.horaire || o.date || o.heure || '').trim(),
      }))
      .filter((m) => m.round != null && m.t1 && m.t2)
      .map(resolveMatch);
  }

  // Onglet Rondes : "Ronde" + "Map" -> Map(numéro -> nom)
  function buildRondes(objs) {
    const maps = new Map();
    for (const o of objs) {
      const r = num(o.ronde), name = (o.map || '').trim();
      if (r != null && name) maps.set(r, name);
    }
    return maps;
  }

  // Rondes entièrement jouées, de la plus récente à la plus ancienne.
  function pastRounds(matches) {
    const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => b - a);
    return rounds
      .filter((r) => matches.filter((m) => m.round === r).every((m) => m.status === 'done'))
      .map((r) => ({ round: r, matches: matches.filter((m) => m.round === r) }));
  }

  /* ---------- Classement ---------- */
  // Tri : victoires, puis écart de stars, puis écart de coins (comme dans la feuille d'origine).
  function standings(teams, matches) {
    const rows = new Map(teams.map((t) => [key(t.tag), { team: t, played: 0, w: 0, l: 0, stars: 0, coins: 0 }]));
    const apply = (r, win, sf, sa, cf, ca) => {
      if (!r) return;
      r.played++;
      if (win) r.w++; else r.l++;
      if (sf != null && sa != null) r.stars += sf - sa;
      if (cf != null && ca != null) r.coins += cf - ca;
    };
    for (const m of matches) {
      if (m.status !== 'done') continue;
      const firstWins = key(m.winner) === key(m.t1);
      apply(rows.get(key(m.t1)), firstWins, m.s1, m.s2, m.c1, m.c2);
      apply(rows.get(key(m.t2)), !firstWins, m.s2, m.s1, m.c2, m.c1);
    }
    const list = [...rows.values()].sort(
      (a, b) => b.w - a.w || b.stars - a.stars || b.coins - a.coins || a.team.name.localeCompare(b.team.name)
    );
    list.forEach((r, i) => { r.rank = i + 1; });
    return list;
  }

  // Ronde en cours = la première ronde qui a encore un match à jouer (ou à départager),
  // sinon la dernière ronde renseignée.
  function currentRound(matches) {
    const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
    if (!rounds.length) return null;
    const open = rounds.find((r) => matches.some((m) => m.round === r && m.status !== 'done'));
    return open != null ? open : rounds[rounds.length - 1];
  }

  const roundLabel = (r, finalRound) => (r === finalRound ? 'Finale' : 'Ronde ' + r);

  /* ---------- Contrôles pour l'admin ---------- */
  function warnings(teams, matches, finalRound) {
    const out = [];
    const tags = new Set(teams.map((t) => key(t.tag)));
    const seen = new Map();
    const unknown = new Set();
    for (const m of matches) {
      for (const t of [m.t1, m.t2]) if (!tags.has(key(t))) unknown.add(t);
      if (key(m.t1) === key(m.t2)) out.push(`Ronde ${m.round} : « ${m.t1} » joue contre elle-même.`);
      if (m.status === 'tie') out.push(`Ronde ${m.round} : ${m.t1} - ${m.t2}, égalité parfaite (stars et coins) → remplis la colonne Vainqueur.`);
      if (m.badOverride) out.push(`Ronde ${m.round} : Vainqueur « ${m.override} » ne correspond ni à ${m.t1} ni à ${m.t2}.`);
      if (m.round !== finalRound) {
        const k = [key(m.t1), key(m.t2)].sort().join('|');
        if (seen.has(k)) out.push(`Confrontation en double : ${m.t1} - ${m.t2} (rondes ${seen.get(k)} et ${m.round}).`);
        else seen.set(k, m.round);
      }
    }
    unknown.forEach((t) => out.push(`Tag inconnu dans le Sheet : « ${t} » (aucune équipe n'a ce tag).`));
    return out;
  }

  return { parseCSV, toObjects, num, key, resolveMatch, buildMatches, buildRondes, pastRounds, standings, currentRound, roundLabel, warnings };
});