'use strict';
/*
 * TV leaderboard (/leaderboard): each room's top 6 by escape time, with swinging medals for 1st to 3rd, plus the
 * game in each room right now (countdown + a bar that drains). One public page left open on the TV. It asks the
 * app for new results every 5 seconds and lights up a team that just made the board. The server does the ranking
 * (whole seconds; an earlier game wins a tie). Each room is dressed by its tone (house, museum, lab) in the CSS.
 */

const T = { data: null, sig: '', receivedAt: 0, seen: null, failures: 0, idleTimer: null, view: 'top' };
const PLACES = ['1st', '2nd', '3rd'];
// the room name shown on the TV for each look; remove a line to use the name from Settings › Rooms instead
const NAME_OVERRIDE = { lab: 'Containment Breach' };
const GAME_MS = 45 * 60 * 1000;
const EMPTY = {
  house: 'Nobody has made it out yet',
  museum: 'No guard has survived the night yet',
  lab: 'No survivors yet',
};

load();
setInterval(load, 5000);
setInterval(tickLive, 500);
bindScreen();

async function load() {
  try {
    const d = await api('/api/leaderboard');
    T.failures = 0;
    $('#status').hidden = true;
    const ids = new Set(d.rooms.flatMap((r) => (r.all || r.top).map((e) => e.id)));
    const fresh = T.seen ? new Set([...ids].filter((id) => !T.seen.has(id))) : new Set();
    T.seen = ids;
    T.data = d;
    T.receivedAt = Date.now();
    // only redraw when a result or the game in a room changed, so the screen never flickers
    const sig = JSON.stringify(d.rooms.map((r) => [r.name, r.top, r.all, r.live && [r.live.label, r.live.paused]]));
    if (sig !== T.sig || fresh.size) {
      T.sig = sig;
      render(fresh);
    }
    tickLive();
  } catch {
    if (++T.failures >= 2) $('#status').hidden = false; // one missed refresh is normal on Wi-Fi
  }
}

function mmss(totalSec) {
  const s = Math.max(0, totalSec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function render(fresh) {
  const d = T.data;
  document.body.classList.toggle('is-all-times', T.view === 'all');
  $('#topTab').classList.toggle('is-active', T.view === 'top');
  $('#topTab').setAttribute('aria-selected', String(T.view === 'top'));
  $('#topTab').tabIndex = T.view === 'top' ? 0 : -1;
  $('#allTab').classList.toggle('is-active', T.view === 'all');
  $('#allTab').setAttribute('aria-selected', String(T.view === 'all'));
  $('#allTab').tabIndex = T.view === 'all' ? 0 : -1;
  $('#rooms').replaceChildren(...d.rooms.map((r, i) => roomColumn(r, i, fresh, d)));
}

/**
 * Blood splatter along the top of the Resident Evil column: a ragged mass of clots, lots of thin drips of every
 * length (some slowly running), and flung specks. Drawn once as one SVG from a fixed seed, so it looks the same
 * every time the board redraws.
 */
function blood() {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 450, H = 200;
  let s = 7;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const between = (lo, hi) => lo + rnd() * (hi - lo);
  const REDS = ['#c9171e', '#b01218', '#d4262c', '#8f0f14', '#6e0a0f'];
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (parent) parent.append(n);
    return n;
  };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const defs = el('defs', {}, svg);
  const f = el('filter', { id: 'bloodRough', x: '-5%', y: '-10%', width: '110%', height: '120%' }, defs);
  el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.045', numOctaves: 3, seed: 4, result: 'n' }, f);
  el('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: 16 }, f);

  // the big wet mass, heaviest toward the right and middle
  const mass = el('g', { filter: 'url(#bloodRough)' }, svg);
  for (let i = 0; i < 26; i++) {
    const cx = W * (0.04 + 0.92 * Math.pow(rnd(), 0.8));
    el('ellipse', { cx, cy: between(-4, 28), rx: between(16, 46), ry: between(12, 30), fill: REDS[Math.floor(rnd() * (cx > W * 0.55 ? 5 : 3.2))], opacity: 0.95 }, mass);
  }
  for (let i = 0; i < 12; i++) el('ellipse', { cx: between(10, W - 10), cy: between(24, 70), rx: between(2, 8), ry: between(2, 7), fill: REDS[Math.floor(rnd() * 4)] }, mass);

  // thin drips of every length: the long ones are the thinnest. The first few creep downward and loop.
  const drips = el('g', {}, svg);
  for (let i = 0; i < 58; i++) {
    const x = W * (0.03 + 0.94 * Math.pow(rnd(), 0.85));
    const len = i % 3 === 0 ? between(115, 195) : between(30, 115);
    const w = len > 100 ? between(0.9, 1.8) : between(1.1, 3.4);
    const g = el('g', { class: i < 22 ? 'bd is-moving' : 'bd', style: `--dur:${between(7, 14).toFixed(1)}s;--delay:${(-between(0, 12)).toFixed(1)}s` }, drips);
    const color = REDS[Math.floor(rnd() * 5)];
    el('line', { x1: x, y1: 10, x2: x, y2: len, stroke: color, 'stroke-width': w, 'stroke-linecap': 'round' }, g);
    el('line', { x1: x, y1: len - between(3, 7), x2: x, y2: len, stroke: color, 'stroke-width': w * 1.7, 'stroke-linecap': 'round' }, g);
  }

  // flung specks and spray
  const specks = el('g', {}, svg);
  for (let i = 0; i < 90; i++) {
    const y = 8 + Math.pow(rnd(), 1.6) * 150;
    el('circle', { cx: between(2, W - 2), cy: y, r: between(0.5, y < 50 ? 3.2 : 1.8), fill: REDS[Math.floor(rnd() * 4)], opacity: between(0.6, 1) }, specks);
  }
  return h('div', { class: 'tv-blood', 'aria-hidden': 'true' }, svg);
}

function roomColumn(r, i, fresh, d) {
  const tone = roomStory(r, i).tone;
  const name = NAME_OVERRIDE[tone] || r.name;
  const entries = T.view === 'all' ? (r.all || r.top) : r.top;
  const rows = T.view === 'all'
    ? entries.length
      ? entries.map((entry) => entryRow(entry, fresh.has(entry.id), d.maxClues, tone))
      : [emptyRow(1, tone)]
    : Array.from({ length: d.tvTop }, (_, k) => (r.top[k] ? entryRow(r.top[k], fresh.has(r.top[k].id), d.maxClues, tone) : emptyRow(k + 1, tone)));
  // the top 3 get taller rows, like a podium
  const tpl = T.view === 'all' ? 'none' : Array.from({ length: d.tvTop }, (_, k) => `minmax(0, ${[1.45, 1.2, 1.1][k] || 1}fr)`).join(' ');
  return h('section', { class: `tv-room tone-${tone}${T.view === 'all' ? ' is-all-times' : ''}`, 'aria-label': `${name} ${T.view === 'all' ? 'all timed teams' : `top ${d.tvTop}`}` },
    h('header', { class: 'tv-room-head' },
      h('h2', { class: 'tv-room-name', text: name }),
      h('span', { class: 'tv-level', text: levelName(r.difficulty) })),
    h('div', { class: 'tv-cols', 'aria-hidden': 'true' }, h('span', { text: T.view === 'all' ? 'Rank' : '' }), h('span', { text: 'Team' }), h('span', { text: 'Time · clues' })),
    h('ol', { class: 'tv-list', style: `--tpl: ${tpl}` }, rows),
    liveStrip(r),
    tone === 'lab' ? blood() : null);
}

/** The top three get room-themed metal crowns; later places use a simple themed rank marker. */
function badge(rank, tone, occupied = true) {
  if (rank > 3 || !occupied) return h('span', { class: 'tv-badge' }, h('span', { class: 'tv-rank', text: rank }));
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (text != null) n.textContent = text;
    return n;
  };
  const svg = el('svg', { class: `tv-crown crown-${rank} crown-${tone}`, viewBox: '0 0 64 56', 'aria-hidden': 'true' });
  const crownPath = {
    house: 'M7 19 C13 20 15 29 21 29 L26 10 L32 22 L38 10 L43 29 C49 29 51 20 57 19 L52 45 H12 Z',
    museum: 'M7 17 L19 29 L24 8 L32 22 L40 8 L45 29 L57 17 L52 45 H12 Z',
    lab: 'M6 16 L18 29 L24 7 L32 25 L40 7 L46 29 L58 16 L51 45 H13 Z',
  }[tone] || 'M7 18 L19 29 L25 9 L32 23 L39 9 L45 29 L57 18 L52 45 H12 Z';
  svg.append(
    el('path', { class: 'crown-shadow', d: crownPath, transform: 'translate(0 3)' }),
    el('path', { class: 'crown-body', d: crownPath }),
    el('path', { class: 'crown-band', d: 'M12 38 H52 L50 47 H14 Z' }),
    el('path', { class: 'crown-band-highlight', d: 'M14 39 H50' }));
  if (tone === 'house') {
    svg.append(el('path', { class: 'crown-motif', d: 'M32 12 V22 M27 17 H37' }),
      el('circle', { class: 'crown-jewel', cx: 19, cy: 31, r: 2 }),
      el('circle', { class: 'crown-jewel', cx: 45, cy: 31, r: 2 }));
  } else if (tone === 'museum') {
    svg.append(el('circle', { class: 'crown-motif-disc', cx: 32, cy: 15, r: 5 }),
      el('path', { class: 'crown-motif', d: 'M32 5 V7 M23 9 L25 11 M41 9 L39 11 M21 17 H24 M40 17 H43' }));
  } else {
    svg.append(el('path', { class: 'crown-motif-hex', d: 'M32 11 L37 14 V20 L32 23 L27 20 V14 Z' }),
      el('path', { class: 'crown-motif', d: 'M32 14 V18 M32 20 V20.5' }));
  }
  return h('span', { class: 'tv-badge', role: 'img', 'aria-label': `${PLACES[rank - 1]} place, ${['gold', 'silver', 'bronze'][rank - 1]} ${tone} crown` }, svg);
}

const CONDITION = ['FINE', 'CAUTION', 'CAUTION', 'DANGER'];

function entryRow(e, isNew, maxClues, tone) {
  return h('li', { class: `tv-row rank-${e.rank}${isNew ? ' is-new' : ''}` },
    badge(e.rank, tone),
    h('span', { class: 'tv-team', text: e.label }), // shared rooms: every team name, joined with &
    h('div', { class: 'tv-result' },
      h('span', { class: 'tv-time', text: mmss(e.escapeSec) }),
      h('span', { class: 'tv-clues', role: 'img', 'aria-label': `${e.clues} of ${maxClues} clues used` },
        tone === 'lab' ? h('span', { class: `tv-cond c${Math.min(3, e.clues)}`, text: CONDITION[Math.min(3, e.clues)] }) : null,
        Array.from({ length: maxClues }, (_, k) => h('span', { class: `tv-dot${k < e.clues ? ' is-used' : ''}` })))));
}

function emptyRow(rank, tone) {
  return h('li', { class: `tv-row is-empty rank-${rank}` },
    badge(rank, tone, false),
    h('span', { class: 'tv-team', text: rank === 1 ? (EMPTY[tone] || 'Be the first to escape') : 'Open spot' }),
    h('div', { class: 'tv-result' }));
}

function liveStrip(r) {
  if (!r.live) return h('footer', { class: 'tv-live is-idle' }, h('span', { class: 'tv-live-kick', text: 'No game running right now' }));
  return h('footer', { class: `tv-live${r.live.paused ? ' is-paused' : ''}`, dataset: { room: r.id } },
    h('div', { class: 'tv-live-who' },
      h('span', { class: 'tv-live-kick', text: r.live.paused ? 'In the room now · paused' : 'In the room now' }),
      h('span', { class: 'tv-live-team', text: r.live.label })),
    h('span', { class: 'tv-live-left' }),
    h('div', { class: 'tv-bar' }, h('i')));
}

/** The countdown and draining bar of each running game, ticking between refreshes. Under 5 minutes it turns red. */
function tickLive() {
  if (!T.data) return;
  for (const r of T.data.rooms) {
    const strip = r.live && document.querySelector(`.tv-live[data-room="${r.id}"]`);
    if (!strip) continue;
    const left = Math.max(0, r.live.paused ? r.live.leftMs : r.live.leftMs - (Date.now() - T.receivedAt));
    strip.querySelector('.tv-live-left').textContent = mmss(Math.ceil(left / 1000));
    strip.querySelector('.tv-bar i').style.width = `${Math.min(100, (left / GAME_MS) * 100)}%`;
    strip.classList.toggle('is-low', !r.live.paused && left < 5 * 60 * 1000);
  }
}

/** Full screen on request, and the mouse pointer and button hide after a few still seconds. */
function bindScreen() {
  const btn = $('#fullBtn');
  $('#topTab').addEventListener('click', () => { T.view = 'top'; if (T.data) render(new Set()); });
  $('#allTab').addEventListener('click', () => { T.view = 'all'; if (T.data) render(new Set()); });
  $('#viewTabs').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' || event.key === 'ArrowLeft' ? $('#topTab') : $('#allTab');
    next.focus();
    next.click();
  });
  if (!document.documentElement.requestFullscreen) btn.hidden = true;
  btn.addEventListener('click', () => { document.documentElement.requestFullscreen().catch(() => {}); });
  document.addEventListener('fullscreenchange', () => { btn.hidden = !!document.fullscreenElement; });
  const wake = () => {
    document.body.classList.remove('is-idle');
    clearTimeout(T.idleTimer);
    T.idleTimer = setTimeout(() => document.body.classList.add('is-idle'), 3000);
  };
  document.addEventListener('mousemove', wake);
  document.addEventListener('keydown', wake);
  wake();
}
