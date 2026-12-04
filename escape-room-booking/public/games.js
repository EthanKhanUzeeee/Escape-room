'use strict';
/*
 * Game master: one phone or tablet per room. Pick your room, press Start when the players take off their
 * blindfolds, and Stop when the team opens the exit. The server times every game; this page only shows the clock,
 * so closing or reloading it never changes a result.
 */

const ROOM_KEY = 'escape-room:gm-room';
const SOUNDBOARD_KEY = 'escape-room:gm-soundboard';
const SOUNDBOARD_DB = 'escape-room:gm-audio';
const SOUNDBOARD_TILES = 24;
const MAX_SOUND_SECONDS = 50 * 60;
const G = { data: null, sig: '', receivedAt: 0, roomId: null, slotId: null, lastAutoSlotId: null, lastCurrentTimeSlotId: undefined, pinned: false, busy: false, wake: null, deleteArmed: null, settling: 0, editing: null, remainingDraft: null };
const SB = { roomId: null, tiles: [], players: new Map(), tileEls: [], playBtns: [], statusEls: [], playerEls: [], titleEls: [], elapsedEls: [], remainingEls: [], seekEls: [], loopBtns: [], settingsEls: [], dbPromise: null, memoryFiles: new Map() };

bind();
boot();
setInterval(() => { if (G.data && document.visibilityState === 'visible' && !G.busy) refresh(); }, 3000);
setInterval(tick, 250);
setInterval(updateSoundTimes, 500);

/* ------------------------------------------------------------------ data */

async function boot() {
  try {
    setData(await api('/api/staff/games'));
    showApp();
  } catch (err) {
    showLogin(err.status === 401 ? '' : err.message);
  }
}

async function refresh() {
  try {
    setData(await api('/api/staff/games'));
  } catch (err) {
    if (err.status === 401) showLogin('Your session ended. Sign in again.');
  }
}

const slotById = (id) => G.data.slots.find((s) => s.id === id);
const roomById = (id) => G.data.rooms.find((r) => r.id === id);
const cellOf = (slot) => slot.rooms[G.roomId];
const isLive = (g) => !!g && (g.status === 'running' || g.status === 'paused');

function currentTimeSlotId() {
  const d = G.data;
  if (!d || d.now.phase !== 'day' || !Number.isFinite(d.now.minutes)) return null;
  const startedToday = d.slots.filter((s) => s.date === d.now.date && s.startMin <= d.now.minutes);
  return startedToday.length ? startedToday[startedToday.length - 1].id : null;
}

function setData(d, force = false) {
  G.data = d;
  G.receivedAt = Date.now();
  const saved = storageGet(ROOM_KEY);
  if (!G.roomId || !roomById(G.roomId)) G.roomId = saved && d.rooms.some((r) => r.id === saved) ? saved : d.rooms[0].id;
  if (SB.roomId !== G.roomId) loadRoomSoundboard(G.roomId);
  const previousAutoSlotId = G.lastAutoSlotId;
  const autoId = autoSlotId();
  const autoChanged = previousAutoSlotId !== null && autoId !== previousAutoSlotId;
  const currentTimeId = currentTimeSlotId();
  const currentTimeChanged = G.lastCurrentTimeSlotId !== undefined && currentTimeId !== G.lastCurrentTimeSlotId;
  const previousSlotId = G.slotId;
  if (!G.pinned || !slotById(G.slotId) || autoChanged) {
    G.slotId = autoId;
    G.pinned = false;
  }
  G.lastAutoSlotId = autoId;
  G.lastCurrentTimeSlotId = currentTimeId;
  // Skip redrawing when nothing changed but the clock, so a tap never lands on a button being replaced.
  const sig = JSON.stringify([d.now, d.rooms, d.slots.map((s) => [s.id, Object.entries(s.rooms).map(([id, c]) => [id, c.released, c.teams, c.game && { ...c.game, playedMs: null }])]), G.roomId, G.slotId, G.pinned, G.busy]);
  if (force || sig !== G.sig) {
    G.sig = sig;
    render();
    if (autoChanged || currentTimeChanged || (!G.pinned && previousSlotId !== G.slotId)) requestAnimationFrame(scrollCurrentSlotIntoView);
  }
  tick();
}

/** The game this room should show: the one running, else the current time slot, else the next one with players. */
function autoSlotId() {
  const d = G.data;
  const live = d.slots.find((s) => isLive(cellOf(s).game));
  if (live) return live.id;
  const current = currentTimeSlotId();
  if (current) return current;
  if (d.now.currentSlotId) return d.now.currentSlotId;
  const next = d.slots.find((s) => !cellOf(s).game && cellOf(s).teams.length);
  return (next || d.slots[0]).id;
}

/* ------------------------------------------------------------- formatting */

function clock(ms, round = 'floor') {
  const total = Math.max(0, Math[round](ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Play time of a running or paused game right now, from the server's figure and the time since it arrived. */
function playedNow(g) {
  if (!isLive(g)) return 0;
  return g.status === 'paused' ? g.playedMs : g.playedMs + (Date.now() - G.receivedAt);
}

const STATUS = {
  running: ['Running', 'is-live'],
  paused: ['Paused', 'is-paused'],
  escaped: ['Escaped', 'is-done'],
  timeout: ['Time ran out', 'is-out'],
  gaveup: ['Gave up', 'is-out'],
  ready: ['Ready to start', 'is-ready'],
  open: ['Check-in open', 'is-open'],
  noshow: ['Nobody checked in', 'is-out'],
  empty: ['No bookings', 'is-empty'],
};

function statusKey(cell) {
  const g = cell.game;
  if (g) return g.status === 'out' ? g.outReason || 'gaveup' : g.status;
  if (!cell.teams.length) return 'empty';
  if (!cell.released) return 'open';
  return inCount(cell.teams) ? 'ready' : 'noshow';
}

function statusPill(cell) {
  const [label, cls] = STATUS[statusKey(cell)];
  return h('span', { class: `gm-pill ${cls}`, text: label });
}

const inCount = (teams) => teams.reduce((n, t) => n + t.in, 0);
const ofCount = (teams) => teams.reduce((n, t) => n + t.of, 0);

/* ---------------------------------------------------------------- screens */

function showLogin(message) {
  keepAwake(false);
  $('#appView').hidden = true;
  $('#loginView').hidden = false;
  $('#loginError').textContent = message || '';
  $('#loginError').hidden = !message;
}

function showApp() {
  $('#loginView').hidden = true;
  $('#appView').hidden = false;
  render();
  requestAnimationFrame(scrollCurrentSlotIntoView);
}

function bind() {
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#password');
    if (!pw.value) { pw.reportValidity(); return; }
    try {
      await api('/api/staff/login', { method: 'POST', body: { password: pw.value } });
      pw.value = '';
      setData(await api('/api/staff/games'), true);
      showApp();
    } catch (err) { showLogin(err.message); }
  });
  $('#nowBtn').addEventListener('click', () => { G.pinned = false; G.slotId = autoSlotId(); render(); requestAnimationFrame(scrollCurrentSlotIntoView); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && G.data) refresh(); });
  bindEdit();
}

/* --------------------------------------------------------------- soundboard */

function soundboardKey(roomId) {
  return `${SOUNDBOARD_KEY}:${roomId}`;
}

async function loadRoomSoundboard(roomId) {
  if (!roomId || SB.roomId === roomId) return;
  stopAllSounds();
  SB.roomId = roomId;
  SB.memoryFiles.clear();
  const savedRoom = storageGet(soundboardKey(roomId));
  const legacy = savedRoom ? null : storageGet(SOUNDBOARD_KEY);
  const saved = savedRoom || legacy;
  SB.tiles = Array.from({ length: SOUNDBOARD_TILES }, (_, i) => {
    const tile = saved && saved[i] && typeof saved[i] === 'object' ? saved[i] : {};
    return {
      label: typeof tile.label === 'string' ? tile.label.slice(0, 24) : `Sound ${i + 1}`,
      url: typeof tile.url === 'string' ? tile.url.slice(0, 500) : '',
      fileName: typeof tile.fileName === 'string' ? tile.fileName.slice(0, 120) : '',
      loop: tile.loop === true,
    };
  });
  // Preserve the old shared board as the starting point for each room, then let rooms diverge independently.
  if (!savedRoom) storageSet(soundboardKey(roomId), SB.tiles);
  renderSoundboard();
  SB.tiles.forEach((tile, index) => {
    if (!tile.fileName) return;
    getSoundFile(index, roomId).then(async (blob) => {
      let file = blob;
      if (!file && !savedRoom) {
        file = await getSoundFile(index, 'legacy');
        if (file) await putSoundFile(index, file, roomId);
      }
      if (file && SB.roomId === roomId) SB.memoryFiles.set(index, file);
    }).catch(() => {});
  });
}

function saveSoundboard() {
  if (SB.roomId) storageSet(soundboardKey(SB.roomId), SB.tiles);
}

function renderSoundboard() {
  const host = $('#soundboard');
  SB.tileEls = [];
  SB.playBtns = [];
  SB.statusEls = [];
  SB.playerEls = [];
  SB.titleEls = [];
  SB.elapsedEls = [];
  SB.remainingEls = [];
  SB.seekEls = [];
  SB.loopBtns = [];
  SB.settingsEls = [];

  const title = h('div', { class: 'gm-soundboard-head' },
    h('div', null,
      h('h2', { id: 'soundboardTitle', text: 'Soundboard' }),
      h('span', { class: 'gm-sound-room', text: roomById(SB.roomId)?.name || '' })),
    h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Stop all', onclick: stopAllSounds }));
  const note = h('p', { class: 'gm-soundboard-note', text: 'Tap a tile to play or stop. Seek uploaded audio up to 50 minutes; YouTube clips can’t be scrubbed here. Sounds can overlap. Use ⋯ to edit.' });
  const grid = h('div', { class: 'gm-sound-grid' });

  SB.tiles.forEach((tile, index) => {
    const titleText = h('h3', { class: 'gm-sound-title', text: tile.label || `Sound ${index + 1}` });
    const play = h('button', { type: 'button', class: 'gm-sound-icon gm-sound-toggle', text: '▶', 'aria-label': `Play ${tile.label || `sound ${index + 1}`}`, disabled: !tileHasSource(tile) });
    const sourceIcon = h('span', { class: `gm-sound-source${tileHasSource(tile) ? ' is-ready' : ''}`, text: tile.fileName ? '♪' : tileHasSource(tile) ? '▶' : '·', title: tile.fileName ? 'Audio file' : tileHasSource(tile) ? 'YouTube audio' : 'No source added', 'aria-label': tile.fileName ? 'Audio file selected' : tileHasSource(tile) ? 'YouTube audio selected' : 'No source' });
    const loop = h('button', { type: 'button', class: 'gm-sound-icon gm-sound-loop', text: '↻', 'aria-label': `Loop ${tile.label || `sound ${index + 1}`}`, 'aria-pressed': String(tile.loop) });
    const edit = h('button', { type: 'button', class: 'gm-sound-icon gm-sound-edit', text: '⋯', 'aria-label': `Edit ${tile.label || `sound ${index + 1}`}`, 'aria-expanded': 'false' });
    const elapsed = h('span', { class: 'gm-sound-time', text: '00:00' });
    const remaining = h('span', { class: 'gm-sound-time', text: '--:--' });
    const seek = h('input', { type: 'range', min: '0', max: String(MAX_SOUND_SECONDS), step: '1', value: '0', class: 'gm-sound-seek', disabled: true, 'aria-label': `Seek ${tile.label || `sound ${index + 1}`}` });
    const label = h('input', { type: 'text', maxlength: 24, value: tile.label, 'aria-label': `Sound ${index + 1} tile name`, placeholder: `Sound ${index + 1}` });
    const url = h('input', { type: 'url', maxlength: 500, value: tile.url, 'aria-label': `YouTube link for sound ${index + 1}`, placeholder: 'Paste YouTube link' });
    const fileLabel = h('label', { class: 'gm-sound-file-label' }, `Audio file ${tile.fileName ? `· ${tile.fileName}` : '· optional'}`);
    const file = h('input', { type: 'file', accept: 'audio/*', 'aria-label': `Choose audio file for sound ${index + 1}` });
    const clear = h('button', { type: 'button', class: 'gm-sound-clear', text: 'Clear audio file' });
    clear.hidden = !tile.fileName;
    const status = h('span', { class: 'gm-soundboard-note', text: tile.fileName ? 'Audio file selected' : youtubeVideoId(tile.url) ? 'YouTube link ready' : 'Add a link or choose a file' });
    const player = h('div', { class: 'gm-sound-player' });
    const settings = h('div', { class: 'gm-sound-settings', hidden: true },
      label, url, fileLabel, file, clear, status);
    const card = h('article', { class: 'gm-sound-tile' },
      h('div', { class: 'gm-sound-toolbar' }, play, sourceIcon, loop, edit),
      titleText,
      h('div', { class: 'gm-sound-times' }, elapsed, remaining),
      seek,
      settings,
      player);

    label.addEventListener('input', () => {
      tile.label = label.value.slice(0, 24);
      titleText.textContent = tile.label || `Sound ${index + 1}`;
      saveSoundboard();
      updateSoundTile(index);
    });
    url.addEventListener('input', () => {
      tile.url = url.value.slice(0, 500);
      saveSoundboard();
      updateSoundTile(index);
    });
    play.addEventListener('click', () => toggleSound(index));
    seek.addEventListener('input', () => {
      const active = SB.players.get(index);
      if (active && active.type === 'audio') {
        active.element.currentTime = Number(seek.value);
        updateSoundTime(index);
      }
    });
    card.addEventListener('click', (event) => {
      if (event.target.closest('button, input, label, a')) return;
      toggleSound(index);
    });
    loop.addEventListener('click', () => {
      tile.loop = !tile.loop;
      loop.setAttribute('aria-pressed', String(tile.loop));
      saveSoundboard();
      const active = SB.players.get(index);
      if (active && active.type === 'audio') active.element.loop = tile.loop;
      if (active && active.type === 'youtube') {
        stopSound(index);
        toggleSound(index);
      }
    });
    edit.addEventListener('click', () => {
      settings.hidden = !settings.hidden;
      edit.setAttribute('aria-expanded', String(!settings.hidden));
      card.classList.toggle('is-editing', !settings.hidden);
    });
    file.addEventListener('change', async () => {
      const chosen = file.files && file.files[0];
      if (!chosen) return;
      const roomId = SB.roomId;
      if (!chosen.type.startsWith('audio/')) {
        toast('Choose an audio file.', 'bad');
        file.value = '';
        return;
      }
      try {
        const duration = await audioFileDuration(chosen);
        if (duration > MAX_SOUND_SECONDS) {
          toast('Audio files can be up to 50 minutes long.', 'bad');
          file.value = '';
          return;
        }
        if (SB.roomId !== roomId) return;
        await putSoundFile(index, chosen, roomId);
        if (SB.roomId !== roomId) return;
        SB.memoryFiles.set(index, chosen);
        tile.fileName = chosen.name.slice(0, 120);
        fileLabel.textContent = `Audio file · ${tile.fileName}`;
        clear.hidden = false;
        status.textContent = 'Audio file ready (takes priority over the YouTube link)';
        saveSoundboard();
        updateSoundTile(index);
      } catch {
        toast('This browser could not save the audio file. Try another browser or use a YouTube link.', 'bad');
      }
      file.value = '';
    });
    clear.addEventListener('click', async () => {
      const roomId = SB.roomId;
      stopSound(index);
      await deleteSoundFile(index, roomId);
      if (SB.roomId !== roomId) return;
      tile.fileName = '';
      fileLabel.textContent = 'Audio file · optional';
      clear.hidden = true;
      status.textContent = youtubeVideoId(tile.url) ? 'YouTube link ready' : 'Add a link or choose a file';
      saveSoundboard();
      updateSoundTile(index);
    });
    SB.tileEls[index] = card;
    SB.playBtns[index] = play;
    SB.statusEls[index] = status;
    SB.playerEls[index] = player;
    SB.titleEls[index] = titleText;
    SB.elapsedEls[index] = elapsed;
    SB.remainingEls[index] = remaining;
    SB.seekEls[index] = seek;
    SB.loopBtns[index] = loop;
    SB.settingsEls[index] = settings;
    grid.append(card);
  });

  host.replaceChildren(title, note, grid);
}

function audioFileDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let settled = false;
    const finish = (err, duration) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      if (err) reject(err);
      else resolve(duration);
    };
    const timeout = setTimeout(() => finish(new Error('Could not read the audio duration.')), 15000);
    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', () => {
      if (!Number.isFinite(audio.duration)) finish(new Error('Could not read the audio duration.'));
      else finish(null, audio.duration);
    }, { once: true });
    audio.addEventListener('error', () => finish(new Error('Could not read the audio duration.')), { once: true });
    audio.src = url;
  });
}

function tileHasSource(tile) {
  return !!tile.fileName || !!youtubeVideoId(tile.url);
}

function youtubeVideoId(value) {
  try {
    const input = String(value || '').trim();
    if (!input) return '';
    const url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let id = '';
    if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0] || '';
    else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      id = url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || '';
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
  } catch {
    return '';
  }
}

function updateSoundTile(index) {
  const tile = SB.tiles[index];
  const playing = SB.players.has(index);
  const source = tile.fileName ? 'Audio file' : youtubeVideoId(tile.url) ? 'YouTube audio' : 'No source';
  const sourceIcon = SB.tileEls[index].querySelector('.gm-sound-source');
  SB.playBtns[index].disabled = !tileHasSource(tile);
  SB.playBtns[index].textContent = playing ? '■' : '▶';
  SB.playBtns[index].setAttribute('aria-label', `${playing ? 'Stop' : 'Play'} ${tile.label || `sound ${index + 1}`}`);
  sourceIcon.textContent = tile.fileName ? '♪' : tileHasSource(tile) ? '▶' : '·';
  sourceIcon.title = source;
  sourceIcon.setAttribute('aria-label', source);
  SB.loopBtns[index].setAttribute('aria-pressed', String(!!tile.loop));
  SB.tileEls[index].classList.toggle('is-playing', playing);
  SB.tileEls[index].classList.toggle('is-editing', !SB.settingsEls[index].hidden);
  SB.tileEls[index].classList.toggle('is-audio-playing', playing && SB.players.get(index).type === 'audio');
  SB.tileEls[index].classList.toggle('is-youtube-playing', playing && SB.players.get(index).type === 'youtube');
  if (!playing) SB.statusEls[index].textContent = tile.fileName
    ? 'Audio file ready (takes priority over the YouTube link)'
    : youtubeVideoId(tile.url) ? 'YouTube link ready' : 'Add a link or choose a file';
  updateSoundTime(index);
}

function soundTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const whole = Math.floor(seconds);
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

function updateSoundTime(index) {
  const player = SB.players.get(index);
  if (!player) {
    SB.elapsedEls[index].textContent = '00:00';
    SB.remainingEls[index].textContent = '--:--';
    SB.seekEls[index].value = '0';
    SB.seekEls[index].max = String(MAX_SOUND_SECONDS);
    SB.seekEls[index].disabled = true;
    SB.seekEls[index].style.setProperty('--seek-progress', '0%');
    return;
  }
  if (player.type === 'audio') {
    const current = player.element.currentTime || 0;
    const duration = player.element.duration;
    SB.elapsedEls[index].textContent = soundTime(current);
    SB.remainingEls[index].textContent = Number.isFinite(duration) ? `-${soundTime(Math.max(0, duration - current))}` : '--:--';
    SB.seekEls[index].max = String(Math.min(MAX_SOUND_SECONDS, Number.isFinite(duration) ? duration : MAX_SOUND_SECONDS));
    SB.seekEls[index].value = String(Math.min(MAX_SOUND_SECONDS, current));
    SB.seekEls[index].disabled = !Number.isFinite(duration);
    const progress = Number.isFinite(duration) && duration > 0 ? Math.min(100, current / duration * 100) : 0;
    SB.seekEls[index].style.setProperty('--seek-progress', `${progress}%`);
  } else {
    const elapsed = (Date.now() - player.startedAt) / 1000;
    SB.elapsedEls[index].textContent = soundTime(elapsed);
    SB.remainingEls[index].textContent = '--:--';
    SB.seekEls[index].max = String(MAX_SOUND_SECONDS);
    SB.seekEls[index].value = String(Math.min(MAX_SOUND_SECONDS, elapsed));
    SB.seekEls[index].disabled = true;
    SB.seekEls[index].style.setProperty('--seek-progress', `${Math.min(100, elapsed / MAX_SOUND_SECONDS * 100)}%`);
  }
}

function updateSoundTimes() {
  SB.players.forEach((_, index) => updateSoundTime(index));
}

async function toggleSound(index) {
  if (SB.players.has(index)) {
    stopSound(index);
    return;
  }
  const tile = SB.tiles[index];
  const roomId = SB.roomId;
  if (!tileHasSource(tile)) return;
  try {
    if (tile.fileName) {
      const blob = SB.memoryFiles.has(index) ? SB.memoryFiles.get(index) : await getSoundFile(index, roomId);
      if (SB.roomId !== roomId) return;
      if (!blob) throw new Error('Saved audio file not found. Please choose the file again.');
      const objectUrl = URL.createObjectURL(blob);
      const audio = new Audio(objectUrl);
      audio.loop = !!tile.loop;
      const player = { type: 'audio', element: audio, objectUrl };
      SB.players.set(index, player);
      audio.addEventListener('timeupdate', () => updateSoundTime(index));
      audio.addEventListener('loadedmetadata', () => {
        if (audio.duration > MAX_SOUND_SECONDS) {
          stopSound(index);
          toast('Audio files can be up to 50 minutes long.', 'bad');
          return;
        }
        updateSoundTime(index);
      });
      audio.addEventListener('ended', () => stopSound(index));
      audio.addEventListener('error', () => {
        stopSound(index);
        toast('This audio file could not be played.', 'bad');
      }, { once: true });
      updateSoundTile(index);
      await audio.play();
      SB.statusEls[index].textContent = 'Playing audio file';
      return;
    }

    const videoId = youtubeVideoId(tile.url);
    if (!videoId) throw new Error('Paste a valid YouTube video link or choose an audio file.');
    const iframe = h('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&controls=0&rel=0${tile.loop ? `&loop=1&playlist=${videoId}` : ''}`,
      title: tile.label || `Sound ${index + 1}`,
      allow: 'autoplay; encrypted-media; picture-in-picture',
      referrerpolicy: 'strict-origin-when-cross-origin',
      allowfullscreen: true,
    });
    SB.playerEls[index].replaceChildren(iframe);
    SB.players.set(index, { type: 'youtube', element: iframe, startedAt: Date.now() });
    SB.statusEls[index].textContent = 'Playing YouTube audio · click Stop sound to end';
    updateSoundTile(index);
  } catch (err) {
    if (SB.players.has(index)) stopSound(index);
    toast(err.message || 'Could not play this sound.', 'bad');
  }
}

function stopSound(index) {
  const player = SB.players.get(index);
  if (!player) return;
  SB.players.delete(index);
  if (player.type === 'audio') {
    player.element.pause();
    player.element.currentTime = 0;
    URL.revokeObjectURL(player.objectUrl);
  } else {
    player.element.remove();
  }
  SB.playerEls[index].replaceChildren();
  updateSoundTile(index);
}

function stopAllSounds() {
  for (const index of [...SB.players.keys()]) stopSound(index);
}

function soundDatabase() {
  if (SB.dbPromise) return SB.dbPromise;
  SB.dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
    const request = indexedDB.open(SOUNDBOARD_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('files')) request.result.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return SB.dbPromise;
}

function soundFileKey(roomId, index) {
  return roomId === 'legacy' ? String(index) : `${roomId}:${index}`;
}

async function putSoundFile(index, file, roomId = SB.roomId) {
  try {
    const db = await soundDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(file, soundFileKey(roomId, index));
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (err) {
    if (!('indexedDB' in window)) {
      SB.memoryFiles.set(index, file);
      return;
    }
    throw err;
  }
}

async function getSoundFile(index, roomId = SB.roomId) {
  if (roomId === SB.roomId && SB.memoryFiles.has(index)) return SB.memoryFiles.get(index);
  const db = await soundDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('files', 'readonly').objectStore('files').get(soundFileKey(roomId, index));
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function deleteSoundFile(index, roomId = SB.roomId) {
  if (roomId === SB.roomId) SB.memoryFiles.delete(index);
  try {
    const db = await soundDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete(soundFileKey(roomId, index));
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* the in-memory copy is already cleared */ }
}

function render() {
  if (!G.data || $('#appView').hidden) return;
  const d = G.data;
  const cur = d.now.currentSlotId ? slotById(d.now.currentSlotId) : null;
  $('#nowLabel').textContent = cur ? `· now ${slotRange(cur.start, cur.end)}`
    : { before: '· before the event day', after: '· the event is over', undated: '· no event date set yet' }[d.now.phase] || '';

  $('#roomTabs').replaceChildren(...d.rooms.map((r) => {
    const live = d.slots.some((s) => isLive(s.rooms[r.id].game));
    return h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(r.id === G.roomId),
      onclick: () => {
        G.roomId = r.id;
        storageSet(ROOM_KEY, r.id);
        loadRoomSoundboard(r.id);
        G.pinned = false;
        G.slotId = autoSlotId();
        render();
        requestAnimationFrame(scrollCurrentSlotIntoView);
      },
    }, h('span', { text: r.name }), live ? h('span', { class: 'gm-live-dot', title: 'A game is running', 'aria-label': 'running' }) : null);
  }));

  renderCard();
  renderSlots();
  $('#nowBtn').hidden = !G.pinned || G.slotId === autoSlotId();
  keepAwake(isLive(cellOf(slotById(G.slotId)).game));
}

function renderCard() {
  const d = G.data;
  const slot = slotById(G.slotId);
  const room = roomById(G.roomId);
  const cell = cellOf(slot);
  const g = cell.game;
  const parts = [
    h('header', { class: 'gm-card-head' },
      h('div', null, h('span', { class: 'eyebrow', text: room.name }), h('h1', { class: 'gm-slot', text: slotRange(slot.start, slot.end) })),
      statusPill(cell)),
  ];

  // who is playing
  if (g) {
    parts.push(h('div', { class: 'gm-teams' }, h('p', { class: 'gm-team-name', text: g.label }), h('p', { class: 'small muted', text: plural(g.players, 'player') })));
  } else if (cell.teams.length) {
    parts.push(h('ul', { class: 'gm-team-list' }, cell.teams.map((t) => h('li', null,
      h('span', { class: 'gm-team-name', text: t.label }),
      h('span', { class: `small ${t.in === t.of ? 'gm-ok' : t.in ? 'muted' : 'gm-warn'}`, text: t.type === 'walkin' ? `walk-in · ${plural(t.of, 'player')}` : `${t.in} of ${t.of} checked in` })))));
  } else {
    parts.push(h('p', { class: 'muted', text: 'Nobody is booked into this room for this time.' }));
  }

  parts.push(timerBlock(cell));
  parts.push(controls(cell, slot));
  if (g) parts.push(cluesBlock(g, d.maxClues));
  $('#gameCard').replaceChildren(...parts);
}

function timerBlock(cell) {
  const g = cell.game;
  const minutes = G.data.gameMinutes;
  if (!g) {
    return h('div', { class: 'gm-timer is-idle' }, h('span', { class: 'gm-clock', text: clock(minutes * 60000) }),
      h('span', { class: 'gm-clock-sub', text: 'The countdown starts when you press Start' }));
  }
  if (isLive(g)) {
    return h('div', { class: 'gm-timer', id: 'timer' }, h('span', { class: 'gm-clock', id: 'clockBig' }), h('span', { class: 'gm-clock-sub', id: 'clockSub' }));
  }
  if (g.status === 'escaped') {
    const top = G.data.tvTop;
    const rankText = g.rank <= top ? `#${g.rank} in this room · on the TV leaderboard` : `#${g.rank} in this room · not in the top ${top}`;
    return h('div', { class: 'gm-timer is-escaped' }, h('span', { class: 'gm-clock-label', text: 'Escape time' }), h('span', { class: 'gm-clock', text: clock(g.escapeMs) }),
      h('span', { class: 'gm-clock-sub', text: `${rankText}${g.editedAt ? ' · edited' : ''}` }));
  }
  return h('div', { class: 'gm-timer is-out' }, h('span', { class: 'gm-clock-label', text: g.outReason === 'timeout' ? 'Time ran out' : 'Gave up' }), h('span', { class: 'gm-clock', text: '--:--' }),
    h('span', { class: 'gm-clock-sub', text: `No escape time, so the team isn't ranked${g.editedAt ? ' · edited' : ''}` }));
}

function actionButton(label, cls, onclick, { disabled = false } = {}) {
  return h('button', { type: 'button', class: `btn ${cls}`, disabled: G.busy || disabled, onclick, text: label });
}

function controls(cell, slot) {
  const g = cell.game;
  if (!g) {
    const none = !inCount(cell.teams);
    return h('div', { class: 'gm-controls' },
      actionButton('Start · blindfolds off', 'btn-primary gm-big', () => startGame(slot, cell), { disabled: none }),
      h('p', { class: 'small muted', text: none ? (cell.teams.length ? 'Start unlocks once a player checks in at the door.' : 'There is no one to start a game for.') : `Press Start when the players take off their blindfolds. The countdown starts at ${clock(G.data.gameMinutes * 60000)}.` }),
      !cell.released && cell.teams.length ? h('p', { class: 'small gm-warn', text: `Check-in is still open (it closes at ${timeLabel(slot.start)}). Starting closes it.` }) : null);
  }
  const url = (a) => `/api/staff/games/${g.id}/${a}`;
  if (g.status === 'running') {
    return h('div', { class: 'gm-controls' },
      remainingTimeControl(g, url),
      actionButton('Stop · team opened the exit', 'btn-primary gm-big gm-stop', () => { G.remainingDraft = null; return act(url('stop'), {}, (d) => escapedToast(d, g.id)); }),
      h('div', { class: 'gm-row' },
        actionButton('Pause', '', () => act(url('pause'), {}, 'Paused. The countdown is frozen.')),
        actionButton('Gave up', 'btn-danger', () => { G.remainingDraft = null; return giveUp(g); })));
  }
  if (g.status === 'paused') {
    return h('div', { class: 'gm-controls' },
      h('div', { class: 'gm-time-adjust' },
        h('span', { class: 'small muted', text: `Remaining ${clock(Math.max(0, g.limitMs - g.playedMs))}` }),
        actionButton('− 1 sec', '', () => { G.remainingDraft = null; return act(url('time-adjust'), { delta: -1 }, 'Removed one second from the remaining time.'); }),
        actionButton('+ 1 sec', '', () => { G.remainingDraft = null; return act(url('time-adjust'), { delta: 1 }, 'Added one second to the remaining time.'); })),
      remainingTimeControl(g, url),
      actionButton('Resume', 'btn-primary gm-big', () => { G.remainingDraft = null; return act(url('resume'), {}, 'Resumed.'); }),
      h('div', { class: 'gm-row' },
        actionButton('Stop · team opened the exit', 'gm-stop', () => { G.remainingDraft = null; return act(url('stop'), {}, (d) => escapedToast(d, g.id)); }),
        actionButton('Gave up', 'btn-danger', () => { G.remainingDraft = null; return giveUp(g); })));
  }
  return h('div', { class: 'gm-controls' },
    h('div', { class: 'gm-row' },
      g.canUndo ? actionButton(g.status === 'escaped' ? 'Undo stop' : 'Undo gave up', '', () => act(url('undo'), {}, 'Undone. The countdown carries on.')) : null,
      actionButton('Edit result', '', () => openEdit(g, slot))),
    g.canUndo ? h('p', { class: 'small faint', text: 'Tapped by mistake? Undo puts the game back on the clock, counting the time since Start.' }) : null);
}

function remainingTimeControl(g, gameUrl) {
  const remainingInput = h('input', {
    id: 'remainingTimeInput',
    type: 'text',
    inputmode: 'numeric',
    maxlength: 6,
    placeholder: '12:00',
    value: G.remainingDraft && G.remainingDraft.id === g.id
      ? G.remainingDraft.value
      : clock(Math.max(0, g.limitMs - playedNow(g))),
    'aria-label': 'Remaining countdown time in minutes and seconds',
  });
  remainingInput.addEventListener('input', () => {
    formatRemainingInput(remainingInput, false);
    G.remainingDraft = { id: g.id, value: remainingInput.value };
  });
  remainingInput.addEventListener('blur', () => {
    formatRemainingInput(remainingInput, true);
    G.remainingDraft = { id: g.id, value: remainingInput.value };
  });
  return h('div', { class: 'gm-time-entry' },
    h('label', { for: 'remainingTimeInput', text: 'Set remaining time (MM:SS)' }),
    remainingInput,
    actionButton('Set time', 'btn-small', async () => {
      const value = remainingInput.value.trim();
      if (!/^\d{1,3}:[0-5]\d$/.test(value)) {
        toast('Enter the remaining time as minutes:seconds, such as 12:00.', 'bad');
        remainingInput.focus();
        return;
      }
      const result = await act(gameUrl('time-set'), { remaining: value }, `Remaining time set to ${value}.`);
      if (result) G.remainingDraft = null;
    }));
}

function formatRemainingInput(input, onBlur) {
  const digits = input.value.replace(/\D/g, '').slice(0, 5);
  if (!digits) return;
  if (digits.length >= 3) input.value = `${digits.slice(0, -2)}:${digits.slice(-2)}`;
  else if (onBlur) input.value = `0:${digits.padStart(2, '0')}`;
}

function cluesBlock(g, max) {
  const url = `/api/staff/games/${g.id}/clue`;
  const dots = Array.from({ length: max }, (_, i) => h('span', { class: `gm-dot${i < g.clues ? ' is-used' : ''}`, 'aria-hidden': 'true' }));
  return h('div', { class: 'gm-clues' },
    h('div', null, h('strong', { text: 'Clues used' }), h('span', { class: 'small faint', text: ' · sub-feature, shown on the TV only' })),
    h('div', { class: 'gm-clue-row' },
      actionButton('−', 'gm-clue-btn', () => act(url, { delta: -1 }), { disabled: g.clues <= 0 }),
      h('span', { class: 'gm-dots', role: 'img', 'aria-label': `${g.clues} of ${max} clues used` }, dots),
      actionButton('+', 'gm-clue-btn', () => act(url, { delta: 1 }), { disabled: g.clues >= max })),
    g.clues >= max ? h('p', { class: 'small muted', text: `All ${max} clues used. A fourth clue isn't allowed.` }) : null);
}

function renderSlots() {
  const d = G.data;
  $('#dayTitle').textContent = 'Bookings';
  $('#dayContext').textContent = `${d.now.date ? dateLong(d.now.date) : 'Event day'} · ${roomById(G.roomId).name}`;
  const currentSlotId = currentTimeSlotId();
  $('#slotList').replaceChildren(...d.slots.map((s) => {
    const cell = cellOf(s);
    const g = cell.game;
    const isCurrent = s.id === currentSlotId;
    const who = g ? g.label : cell.teams.length ? cell.teams.map((t) => t.label).join(' & ') : 'No bookings';
    let right = '';
    if (g && g.status === 'escaped') right = `${clock(g.escapeMs)} · #${g.rank}`;
    else if (g) right = STATUS[statusKey(cell)][0];
    else if (cell.teams.length) right = cell.released ? (inCount(cell.teams) ? 'Ready' : 'Nobody in') : `${inCount(cell.teams)}/${ofCount(cell.teams)} in`;
    return h('li', null, h('button', {
      type: 'button',
      class: `gm-slot-row ${STATUS[statusKey(cell)][1]}${isCurrent ? ' is-current-time' : ''}${s.id === G.slotId ? ' is-selected' : ''}`,
      'aria-current': isCurrent ? 'time' : s.id === G.slotId ? 'true' : null,
      onclick: () => { G.slotId = s.id; G.pinned = s.id !== autoSlotId(); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
    },
    h('span', { class: 'gm-slot-time mono' },
      `${s.date ? dateShort(s.date) : ''}${s.date ? ' · ' : ''}${timeLabel(s.start)}`,
      isCurrent ? h('span', { class: 'gm-now-tag', text: 'NOW' }) : null),
    h('span', { class: 'gm-slot-who', text: who }),
    h('span', { class: 'gm-slot-state', text: right })));
  }));
}

function scrollCurrentSlotIntoView() {
  const list = $('#slotList');
  if (!list || !list.clientHeight) return;
  const row = list.querySelector('.gm-slot-row.is-current-time');
  if (!row) return;
  const listRect = list.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const target = list.scrollTop + rowRect.top - listRect.top - (list.clientHeight - rowRect.height) / 2;
  list.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
}

/* --------------------------------------------------------------- the clock */

function tick() {
  if (!G.data || $('#appView').hidden) return;
  const g = cellOf(slotById(G.slotId)).game;
  const big = $('#clockBig');
  if (!isLive(g) || !big) { document.title = 'Game Master'; return; }
  const played = playedNow(g);
  const left = g.limitMs - played;
  big.textContent = clock(left, 'ceil');
  $('#clockSub').textContent = g.status === 'paused' ? `Paused · played ${clock(played)}` : `time left · played ${clock(played)}`;
  const timer = $('#timer');
  timer.classList.toggle('is-paused', g.status === 'paused');
  timer.classList.toggle('is-warn', g.status === 'running' && left <= 5 * 60000 && left > 60000);
  timer.classList.toggle('is-bad', g.status === 'running' && left <= 60000);
  document.title = `${clock(left, 'ceil')} · ${roomById(G.roomId).name}`;
  // At zero the server ends the game; ask for the result once a second until it arrives.
  if (g.status === 'running' && left <= 0 && Date.now() - G.settling > 1000) { G.settling = Date.now(); refresh(); }
}

async function keepAwake(on) {
  try {
    if (on && !G.wake && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      G.wake = await navigator.wakeLock.request('screen');
      G.wake.addEventListener('release', () => { G.wake = null; });
    } else if (!on && G.wake) {
      const w = G.wake;
      G.wake = null;
      await w.release();
    }
  } catch { G.wake = null; /* not allowed here, the screen may sleep */ }
}

/* ---------------------------------------------------------------- actions */

async function act(path, body, success, method = 'POST') {
  if (G.busy) return null;
  G.busy = true;
  render();
  try {
    const d = await api(path, { method, body });
    G.busy = false;
    setData(d, true);
    const msg = typeof success === 'function' ? success(d) : success;
    if (msg) toast(msg);
    if (navigator.vibrate) navigator.vibrate(40);
    return d;
  } catch (err) {
    G.busy = false;
    if (err.status === 401) showLogin('Your session ended. Sign in again.');
    else { toast(err.message, 'bad'); refresh(); }
    render();
    return null;
  }
}

function startGame(slot, cell) {
  if (!cell.released) {
    const missing = cell.teams.filter((t) => t.in < t.of);
    const extra = missing.length ? `\n\nNot everyone is in: ${missing.map((t) => `${t.label} (${t.in} of ${t.of})`).join(', ')}.` : '';
    if (!confirm(`Check-in is still open for ${timeLabel(slot.start)}. Starting now closes it, and spots of players who haven't checked in go to the standby list.${extra}\n\nStart the game?`)) return;
  }
  act('/api/staff/games', { slotId: slot.id, roomId: G.roomId }, 'Game started. The countdown is running.');
}

function giveUp(g) {
  if (!confirm(`Mark ${g.label} as not escaped? They get no time and aren't ranked. You can undo this for 10 minutes.`)) return;
  act(`/api/staff/games/${g.id}/giveup`, {}, 'Marked as gave up.');
}

function findGameIn(d, id) {
  for (const s of d.slots) for (const c of Object.values(s.rooms)) if (c.game && c.game.id === id) return c.game;
  return null;
}

function escapedToast(d, id) {
  const g = findGameIn(d, id);
  if (!g || g.escapeMs == null) return 'Stopped.';
  return `Escaped in ${clock(g.escapeMs)} · #${g.rank} in this room`;
}

/* ------------------------------------------------------------ edit result */

function bindEdit() {
  const form = $('#editForm');
  $('#escapeInput').addEventListener('input', () => formatEscapeInput(false));
  $('#escapeInput').addEventListener('blur', () => formatEscapeInput(true));
  form.addEventListener('change', () => { $('#escapeField').hidden = form.result.value !== 'escaped'; });
  $('#editCancel').addEventListener('click', () => $('#editDialog').close());
  $('#editDialog').addEventListener('close', disarmDelete);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const g = G.editing;
    const result = form.result.value;
    const escape = $('#escapeInput').value.trim();
    const err = $('#editError');
    if (!result) { err.textContent = 'Pick a result.'; err.hidden = false; return; }
    if (result === 'escaped' && !/^\d{1,3}:[0-5]\d$/.test(escape)) { err.textContent = 'Type the escape time as minutes:seconds, like 23:36.'; err.hidden = false; return; }
    $('#editSave').disabled = true;
    try {
      const d = await api(`/api/staff/games/${g.id}/edit`, { method: 'POST', body: result === 'escaped' ? { status: 'escaped', escape } : { status: 'out', outReason: result } });
      $('#editDialog').close();
      setData(d, true);
      toast('Result saved. The leaderboard is updated.');
    } catch (e2) {
      err.textContent = e2.message;
      err.hidden = false;
    } finally {
      $('#editSave').disabled = false;
    }
  });
  $('#deleteBtn').addEventListener('click', async () => {
    const btn = $('#deleteBtn');
    if (!G.deleteArmed) {
      btn.textContent = 'Tap again to delete';
      btn.classList.add('is-armed');
      G.deleteArmed = setTimeout(disarmDelete, 5000);
      return;
    }
    disarmDelete();
    btn.disabled = true;
    try {
      const d = await api(`/api/staff/games/${G.editing.id}`, { method: 'DELETE' });
      $('#editDialog').close();
      setData(d, true);
      toast('Result deleted. The room can be started again for this time.');
    } catch (e2) {
      $('#editError').textContent = e2.message;
      $('#editError').hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
}

function formatEscapeInput(onBlur) {
  const input = $('#escapeInput');
  const digits = input.value.replace(/\D/g, '').slice(0, 5);
  if (!digits) return;
  if (digits.length >= 3) input.value = `${digits.slice(0, -2)}:${digits.slice(-2)}`;
  else if (onBlur) input.value = `0:${digits.padStart(2, '0')}`;
}

function disarmDelete() {
  clearTimeout(G.deleteArmed);
  G.deleteArmed = null;
  const btn = $('#deleteBtn');
  btn.textContent = 'Delete result';
  btn.classList.remove('is-armed');
}

function openEdit(g, slot) {
  G.editing = g;
  const form = $('#editForm');
  form.result.value = g.status === 'escaped' ? 'escaped' : g.outReason || 'gaveup';
  $('#escapeInput').value = g.escapeMs != null ? clock(g.escapeMs) : '';
  $('#escapeField').hidden = form.result.value !== 'escaped';
  $('#editTeams').textContent = `${g.label} · ${slotRange(slot.start, slot.end)}`;
  $('#editError').hidden = true;
  $('#editDialog').showModal();
}
