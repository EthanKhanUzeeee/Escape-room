'use strict';
/* Staff dashboard: day board, payment review, bookings, standby, emails, settings. */

const TABS = ['board', 'payments', 'bookings', 'standby', 'post-event', 'email', 'emails', 'settings'];
const A = {
  tab: 'board', reviewIdx: 0, filter: { q: '', pay: 'all', slot: 'all' }, drawer: null, mailId: null, settingsDirty: false,
  emailDateIndex: 0, emailSession: null, emailSelectedIds: new Set(), composePreviewKey: null,
};
const drawer = $('#drawer');

STAFF.onData = renderAll;
STAFF.onSignedOut = showLogin;
bind();
boot();
setInterval(poll, 15000);

async function boot() {
  try {
    setStaffData(await api('/api/staff/data'));
    fillSettings();
    showApp();
  } catch (err) {
    showLogin(err.status === 401 ? '' : err.message);
  }
}

async function poll() {
  if (!STAFF.data || $('#appView').hidden || document.visibilityState !== 'visible') return;
  if (A.tab === 'settings' || A.tab === 'email' || A.tab === 'emails') return;
  // don't redraw under someone mid-task: an open panel, or a field being typed in
  if (drawer.open || isEditing()) return;
  const before = new Set(STAFF.data.bookings.map((b) => b.id));
  try {
    const d = await staffCall('/api/staff/data');
    const fresh = d.bookings.filter((b) => !before.has(b.id));
    setStaffData(d);
    if (fresh.length) toast(fresh.length === 1 ? `New booking: ${fresh[0].label}` : `${fresh.length} new bookings`);
  } catch { /* offline for a moment */ }
}

function isEditing() {
  const el = document.activeElement;
  if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== 'search') return true;
  const reject = $('#reviewPanel input');
  return !!(reject && reject.value);
}

function showLogin(message) {
  $('#appView').hidden = true;
  $('#loginView').hidden = false;
  $('#loginError').textContent = message || '';
  $('#loginError').hidden = !message;
  if (drawer.open) drawer.close();
  $('#password').focus();
}

function showApp() {
  $('#loginView').hidden = true;
  $('#appView').hidden = false;
  const h0 = location.hash.slice(1);
  setTab(TABS.includes(h0) ? h0 : 'board');
}

function setTab(name) {
  A.tab = name;
  for (const t of $$('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  for (const n of TABS) $(`#tab-${n}`).hidden = n !== name;
  if (name === 'settings') fillSettings();
  history.replaceState(null, '', name === 'board' ? location.pathname : `#${name}`);
}

/* ------------------------------------------------------------------ bind */

function bind() {
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('#password');
    if (!pw.value) { pw.reportValidity(); return; }
    $('#loginBtn').disabled = true;
    try {
      await api('/api/staff/login', { method: 'POST', body: { password: pw.value } });
      pw.value = '';
      setStaffData(await api('/api/staff/data'));
      fillSettings();
      showApp();
    } catch (err) {
      showLogin(err.message);
    } finally {
      $('#loginBtn').disabled = false;
    }
  });
  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/staff/logout', { method: 'POST', body: {} }); } catch { /* signed out anyway */ }
    showLogin('');
  });
  for (const t of $$('.tab')) t.addEventListener('click', () => setTab(t.dataset.tab));
  $('#search').addEventListener('input', (e) => { A.filter.q = e.target.value; renderBookings(); });
  $('#payFilter').addEventListener('change', (e) => { A.filter.pay = e.target.value; renderBookings(); });
  $('#slotFilter').addEventListener('change', (e) => { A.filter.slot = e.target.value; renderBookings(); });
  $('#syncBtn').addEventListener('click', syncNow);
  $('#syncNow').addEventListener('click', syncNow);
  $('#testGoogle').addEventListener('click', testGoogle);
  $('#walkinForm').addEventListener('submit', addWalkin);
  $('#extraSlotForm').addEventListener('submit', addExtraSlot);
  $('#wMethod').addEventListener('change', syncWalkinRef);
  syncWalkinRef();
  $('#settingsForm').addEventListener('submit', saveSettings);
  $('#settingsForm').addEventListener('input', () => { A.settingsDirty = true; });
  $('#passwordForm').addEventListener('submit', changePassword);
  bindClearBookings();
  $('#testMailForm').addEventListener('submit', sendTest);
  $('#emailPrevDate').addEventListener('click', () => stepEmailDate(-1));
  $('#emailNextDate').addEventListener('click', () => stepEmailDate(1));
  $('#emailSelectAll').addEventListener('click', () => selectEmailRecipients(true));
  $('#emailSelectNone').addEventListener('click', () => selectEmailRecipients(false));
  $('#emailTemplate').addEventListener('change', () => applyEmailTemplate($('#emailTemplate').value));
  for (const id of ['#composeSubject', '#composeBody']) $(id).addEventListener('input', invalidateEmailPreview);
  $('#previewGroupEmail').addEventListener('click', previewGroupEmail);
  $('#sendGroupEmail').addEventListener('click', sendGroupEmail);
  $('#copyScript').addEventListener('click', async () => toast((await copyText($('#scriptBox').textContent)) ? 'Script copied. Paste it into Apps Script.' : 'Select the script and copy it.'));
  drawer.addEventListener('click', (e) => { if (e.target === drawer) drawer.close(); });
  drawer.addEventListener('close', () => { A.drawer = null; });
}

/* ---------------------------------------------------------------- render */

function renderAll() {
  const d = STAFF.data;
  $('#eventTitle').textContent = d.settings.eventName;
  document.title = `${d.settings.eventName} · Staff`;
  const pending = d.bookings.filter((b) => b.payment === 'pending').length
    + (d.playerRequests || []).filter((r) => r.status === 'pending').length;
  $('#payBadge').hidden = !pending;
  $('#payBadge').textContent = String(pending);
  const waiting = d.walkins.filter((w) => w.status === 'waiting' || w.status === 'alerted').length;
  $('#standbyBadge').hidden = !waiting;
  $('#standbyBadge').textContent = String(waiting);
  renderBanners();
  renderLinks();
  $('#clearCounts').textContent = `Now: ${plural(d.bookings.length, 'booking')}, ${plural(d.walkins.length, 'walk-in')}`;
  renderBoard();
  renderReview();
  renderPlayerRequestReview();
  renderSlotFilter();
  renderBookings();
  renderStandby();
  renderPostEventEdits();
  renderEmailDesk();
  renderEmails();
  renderSheetStatus();
  renderStorage();
  if (A.drawer) renderDrawer();
}

function renderBanners() {
  const d = STAFF.data;
  const out = [];
  if (!d.settings.configured) {
    out.push(h('div', { class: 'setup-banner' },
      h('p', null, h('strong', { text: 'Finish setup before sharing the booking link. ' }), 'The date, price, venue and payment details are still examples.'),
      h('button', { class: 'btn btn-primary btn-small', type: 'button', text: 'Open settings', onclick: () => setTab('settings') })));
  }
  if (d.passwordFileExists) out.push(h('div', { class: 'setup-banner' }, h('p', null, h('strong', { text: 'Change the starting staff password. ' }), "It's saved in a plain text file in the app folder. Set your own in Settings and the file is deleted.")));
  if (!d.mailReady) {
    out.push(h('div', { class: 'setup-banner banner-info' },
      h('p', null, h('strong', { text: 'Emails are not being sent yet. ' }), 'They are saved in the Emails tab so you can preview them. Connect Google (Sheet + Gmail) in Settings to send them.'),
      h('button', { class: 'btn btn-small', type: 'button', text: 'Connect Google', onclick: () => { setTab('settings'); $('#googlePanel').scrollIntoView({ behavior: 'smooth' }); } })));
  }
  const st = d.storage;
  if (st.mode !== 'google' && st.onCloudHost) {
    out.push(h('div', { class: 'setup-banner' },
      h('p', null, h('strong', { text: 'Bookings on this host are temporary. ' }), 'Its disk is wiped on every restart. Connect Google and move the data to Google Drive before sharing the link.'),
      h('button', { class: 'btn btn-primary btn-small', type: 'button', text: 'Fix it', onclick: () => { setTab('settings'); $('#googlePanel').scrollIntoView({ behavior: 'smooth' }); } })));
  }
  if (st.mode === 'google' && st.lastError) out.push(h('div', { class: 'setup-banner' }, h('p', null, h('strong', { text: 'Not saved to Google Drive yet. ' }), `${st.lastError} The app keeps retrying; don't close it until this clears.`)));
  if (st.warning) out.push(h('div', { class: 'setup-banner' }, h('p', null, h('strong', { text: 'Two copies running? ' }), st.warning)));
  const queued = d.emails.filter((e) => e.status === 'queued').length;
  if (queued) out.push(h('div', { class: 'setup-banner banner-info' }, h('p', null, h('strong', { text: `${plural(queued, 'email')} waiting to send. ` }), 'They are retried automatically every few minutes (after an hour if the daily Gmail limit was reached).')));
  if (d.sheetStatus && !d.sheetStatus.ok) out.push(h('div', { class: 'setup-banner banner-info' }, h('p', null, h('strong', { text: 'Google Sheet sync failed. ' }), d.sheetStatus.error)));
  $('#banners').replaceChildren(...out);
}

/** The links staff share: the booking page for players, the scanner for the door, the game master page and the TV. */
function renderLinks() {
  const d = STAFF.data;
  const base = d.publicBase;
  const local = /\/\/(localhost|127\.0\.0\.1)/.test(base);
  const row = (label, url) => h('div', { class: 'share-row' },
    h('span', { class: 'share-label', text: label }),
    h('code', { text: url }),
    h('button', {
      type: 'button', class: 'btn btn-small', text: 'Copy',
      onclick: async (e) => { const ok = await copyText(url); e.target.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(() => { e.target.textContent = 'Copy'; }, 1800); },
    }));
  $('#linksPanel').replaceChildren(
    h('div', { class: 'panel-head' }, h('h2', { text: 'Links' }),
      h('span', { class: 'small faint', text: local ? 'Only this computer can open these. Start the app with start-online.bat to get a public link.' : 'Share the booking link with players. Staff open the scanner and the game master page on their phones; open the leaderboard on the TV.' })),
    row('Booking page', base),
    row('Door scanner', `${base}/staff/scan`),
    row('Game master', `${base}/staff/games`),
    row('TV leaderboard', `${base}/leaderboard`),
    row('Staff dashboard', `${base}/staff`));
}

async function testGoogle() {
  const btn = $('#testGoogle');
  btn.disabled = true;
  btn.textContent = 'Testing…';
  try {
    const r = await staffCall('/api/staff/google/test', { method: 'POST', body: {} });
    setStaffData(r.data);
    renderGoogleStatus();
    toast(r.status.ok ? `Connected as ${r.status.account}` : r.status.error, r.status.ok ? null : 'bad');
  } catch (err) {
    toast(err.message, 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Test connection';
  }
}

function renderGoogleStatus() {
  const d = STAFF.data;
  const g = d.googleStatus;
  const box = $('#googleStatus');
  if (!d.settings.sheet.url && !d.connectorFromEnv) { box.replaceChildren(h('span', { class: 'pill pill-waiting', text: 'Not connected' })); return; }
  if (!g) { box.replaceChildren(h('span', { class: 'pill pill-waiting', text: 'Link saved, not tested yet' })); return; }
  if (!g.ok) { box.replaceChildren(h('span', { class: 'pill pill-failed', text: 'Connection failed' }), h('span', { class: 'faint', text: g.error })); return; }
  const left = d.mailQuota && typeof d.mailQuota.remaining === 'number' ? d.mailQuota.remaining : g.remaining;
  box.replaceChildren(h('span', { class: 'pill pill-sent', text: 'Connected' }),
    h('span', { class: 'faint', text: `${g.account} · sheet "${g.sheet}"${left != null ? ` · ${left} emails left today` : ''}` }));
}

/* ------------------------------------------------------------ day board */

function cellNumbers(st) {
  return { players: st.players, cap: st.capacity, inN: st.checkedIn };
}

function renderBoard() {
  const d = STAFF.data;
  const live = d.bookings.filter((b) => b.payment !== 'rejected');
  const totalSpots = d.slots.length * d.rooms.length * d.settings.roomCapacity;
  const players = live.reduce((n, b) => n + b.players.length, 0) + d.walkins.filter((w) => w.status === 'placed').reduce((n, w) => n + w.size, 0);
  const inN = d.slots.reduce((n, s) => n + d.rooms.reduce((m, r) => m + s.rooms[r.id].checkedIn, 0), 0);
  const review = d.bookings.filter((b) => b.payment === 'pending');
  const waiting = d.walkins.filter((w) => w.status === 'waiting' || w.status === 'alerted');
  const paid = d.bookings.filter((b) => b.payment === 'approved').reduce((n, b) => n + b.amount, 0);
  const tiles = [
    { label: 'Players booked', value: players, sub: `of ${totalSpots} spots` },
    { label: 'Checked in', value: inN, sub: `of ${players} booked` },
    { label: 'Payments to review', value: review.length, sub: review.length ? 'Open the Payments tab' : 'All caught up', alert: review.length > 0, tab: 'payments' },
    { label: 'Standby waiting', value: waiting.length, sub: waiting.length ? 'Walk-ins hoping for a spot' : 'Nobody waiting', tab: 'standby' },
    { label: 'Payments confirmed', value: staffMoney(paid), sub: `${d.bookings.filter((b) => b.payment === 'approved').length} bookings` },
  ];
  $('#stats').replaceChildren(...tiles.map((t) => h(t.tab ? 'button' : 'div', {
    class: `stat${t.alert ? ' is-alert' : ''}`, type: t.tab ? 'button' : null, onclick: t.tab ? () => setTab(t.tab) : null,
  }, h('p', { class: 'stat-label', text: t.label }), h('p', { class: 'stat-value', text: String(t.value) }), h('p', { class: 'stat-sub', text: t.sub }))));

  $('#capLabel').textContent = String(d.settings.roomCapacity);
  const dateText = d.settings.eventDate
    ? (d.settings.eventEndDate && d.settings.eventEndDate !== d.settings.eventDate
      ? `${dateShort(d.settings.eventDate)} – ${dateLong(d.settings.eventEndDate)}`
      : dateLong(d.settings.eventDate))
    : 'Date not set';
  $('#boardTitle').textContent = `Day board · ${dateText}`;

  const nowSlot = d.now.currentSlotId ? slotOf(d.now.currentSlotId) : null;
  const panel = $('#nowPanel');
  panel.hidden = !nowSlot;
  if (nowSlot) {
    panel.replaceChildren(
      h('div', { class: 'panel-head' }, h('h2', { text: `Now · ${slotRange(nowSlot.start, nowSlot.end)}` }), h('span', { class: 'small faint', text: d.now.minutes >= toMinutes(nowSlot.start) ? 'Check-in closed: missing spots are open to standby' : `Check-in closes at ${timeLabel(nowSlot.start)}` })),
      h('div', { class: 'now-rooms' }, d.rooms.map((r) => {
        const st = nowSlot.rooms[r.id];
        return h('button', { type: 'button', class: 'now-room', onclick: () => openRoom(nowSlot.id, r.id) },
          h('div', { class: 'room-name' }, h('strong', { text: r.name }), locks(r.difficulty)),
          h('span', { class: 'big', text: `${st.checkedIn}/${st.players}` }),
          h('span', { class: 'small muted', text: `checked in · ${st.players} of ${st.capacity} booked${st.hasPrivate ? ' · private' : ''}` }),
          st.toReview ? h('span', { class: 'small strong', text: `${st.toReview} payment${st.toReview === 1 ? '' : 's'} to review` }) : null,
          st.released && st.doorFree ? h('span', { class: 'small strong', text: `${st.doorFree} open for standby` }) : null);
      })));
  }

  const head = h('div', { class: 'board-row board-head' }, h('div', { text: 'Time' }), d.rooms.map((r) => h('div', null, h('span', { text: r.name }), locks(r.difficulty))));
  const rows = d.slots.map((s) => {
    const isNow = s.id === d.now.currentSlotId;
    const past = !!s.date && (s.date < d.now.date || (s.date === d.now.date && d.now.minutes > toMinutes(s.end)));
    return h('div', { class: `board-row${isNow ? ' is-now' : ''}${past ? ' is-past' : ''}` },
      h('div', { class: 'board-time' }, h('strong', { text: s.date ? dateShort(s.date) : 'Date TBA' }), h('small', { text: `${timeLabel(s.start)}${isNow ? ' · now' : ` to ${timeLabel(s.end)}`}` })),
      d.rooms.map((r) => {
        const st = s.rooms[r.id];
        const c = cellNumbers(st);
        const inBar = h('span', { class: 'in' });
        const bkBar = h('span', { class: 'bk' });
        inBar.style.width = `${(c.inN / c.cap) * 100}%`;
        bkBar.style.width = `${(Math.max(0, (st.hasPrivate ? c.cap : c.players) - c.inN) / c.cap) * 100}%`;
        const sub = [];
        if (c.inN) sub.push(h('span', { class: 'is-in', text: `✓${c.inN} in` }));
        if (st.toReview) sub.push(h('span', { class: 'is-review', text: `${st.toReview} to review` }));
        if (st.hasPrivate) sub.push(h('span', { text: 'private' }));
        if (st.released && st.doorFree) sub.push(h('span', { class: 'is-open', text: `${st.doorFree} open` }));
        if (!sub.length) sub.push(h('span', { text: c.players ? 'booked' : 'empty' }));
        return h('button', { type: 'button', class: 'bcell', 'aria-label': `${r.name} at ${timeLabel(s.start)}: ${c.players} of ${c.cap} booked, ${c.inN} checked in`, onclick: () => openRoom(s.id, r.id) },
          h('span', { class: 'bnum' }, String(c.players), h('small', { text: `/${c.cap}` })),
          h('span', { class: 'bsub' }, sub),
          h('span', { class: 'bbar' }, inBar, bkBar));
      }));
  });
  $('#board').replaceChildren(head, ...rows);
}

function toMinutes(hhmm) {
  const [a, b] = hhmm.split(':').map(Number);
  return a * 60 + b;
}

/* --------------------------------------------------------------- drawer */

function openRoom(slotId, roomId) {
  A.drawer = { kind: 'room', slotId, roomId };
  renderDrawer();
  if (!drawer.open) drawer.showModal();
}

function openBooking(id) {
  A.drawer = { kind: 'booking', id };
  renderDrawer();
  if (!drawer.open) drawer.showModal();
}

function renderDrawer() {
  if (A.drawer.kind === 'room') renderRoomDrawer();
  else renderBookingDrawer();
}

function drawerShell(eyebrow, title, extraHead, body, foot) {
  $('#drawerInner').replaceChildren(
    h('header', { class: 'drawer-head' },
      h('div', null, h('p', { class: 'eyebrow', text: eyebrow }), h('h2', { text: title }), extraHead || null),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', text: '×', onclick: () => drawer.close() })),
    h('div', { class: 'drawer-body' }, body),
    foot ? h('footer', { class: 'drawer-foot' }, foot) : null);
}

function renderRoomDrawer() {
  const d = STAFF.data;
  const { slotId, roomId } = A.drawer;
  const slot = slotOf(slotId);
  const room = roomOf(roomId);
  if (!slot || !room) { drawer.close(); return; }
  const st = slot.rooms[roomId];
  const books = d.bookings.filter((b) => b.slotId === slotId && b.roomId === roomId && b.payment !== 'rejected');
  const walks = d.walkins.filter((w) => w.status === 'placed' && w.placed && w.placed.slotId === slotId && w.placed.roomId === roomId);
  const manual = !!(d.releases && d.releases[`${slotId}:${roomId}`]);

  const body = [];
  body.push(h('p', { class: 'muted', text: `${st.players} of ${st.capacity} booked · ${st.checkedIn} checked in${st.hasPrivate ? ' · private room' : ''}` }));
  if (!st.released) {
    body.push(h('div', { class: 'contact-row' },
      h('span', { class: 'small muted', text: `Check-in closes at ${timeLabel(slot.start)}.` }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Close check-in now', onclick: () => setRelease(slotId, roomId, true) })));
  } else {
    body.push(h('div', { class: 'contact-row' },
      h('span', { class: 'small strong', text: st.doorFree ? `Check-in closed. ${plural(st.doorFree, 'spot')} open for standby.` : 'Check-in closed. No spots open.' }),
      manual ? h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Reopen check-in', onclick: () => setRelease(slotId, roomId, false) }) : null));
  }
  const waiting = d.walkins.filter((w) => (w.status === 'waiting' || w.status === 'alerted') && w.size <= st.doorFree);
  if (st.doorFree && waiting.length) {
     const sel = h('select', { 'aria-label': 'Walk-in to place' }, waiting.map((w) => h('option', { value: w.id, text: `${w.teamName || w.name}${w.size > 1 ? ` (party of ${w.size})` : ''}` })));
    body.push(h('div', { class: 'contact-row' }, sel,
      h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Give spot to walk-in', onclick: () => walkinAction(sel.value, 'place', { slotId, roomId }) })));
  }
  if (!books.length && !walks.length) body.push(h('p', { class: 'empty', text: 'Nobody has booked this room yet.' }));
  const roster = h('div', { class: 'roster' }, books.map((b) => {
    const card = checkinCard(b, { showWhen: false });
    card.querySelector('header').append(h('button', { type: 'button', class: 'link-btn small', text: 'Details', onclick: () => openBooking(b.id) }));
    return card;
  }));
  for (const w of walks) {
    const checkedIn = Number.isInteger(w.checkedIn) ? Math.max(0, Math.min(w.size, w.checkedIn)) : w.size;
    const isCheckedIn = checkedIn === w.size;
    roster.append(h('section', { class: 'roster-item' },
       h('header', null, h('div', null, h('strong', { text: w.teamName || w.name }), h('span', { class: 'small faint', text: ` · walk-in · ${plural(w.size, 'player')}` })), h('span', { class: 'pill pill-placed', text: 'Placed' })),
      h('div', { class: 'contact-row' },
        h('span', { class: 'small strong', text: `${checkedIn} of ${w.size} checked in` }),
        callText(w.phone, ''),
        h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: isCheckedIn ? 'Undo check-in' : 'Check in party', onclick: () => walkinAction(w.id, 'checkin', { checkedIn: !isCheckedIn }) }),
        h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Undo booking', onclick: () => walkinAction(w.id, 'unplace') }))));
  }
  body.push(roster);
  drawerShell(slotRange(slot.start, slot.end), room.name, locks(room.difficulty), body, null);
}

function renderBookingDrawer() {
  const b = bookingOf(A.drawer.id);
  if (!b) { drawer.close(); return; }
  const d = STAFF.data;
  const url = `/staff/receipt/${b.id}`;
  const receipt = b.receiptType === 'application/pdf'
    ? h('a', { class: 'receipt-pdf', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'pdf-badge', text: 'PDF' }), h('strong', { text: 'Open receipt PDF' }))
    : h('a', { class: 'receipt-big', href: url, target: '_blank', rel: 'noopener', title: 'Open full size' }, h('img', { src: url, alt: `Receipt from ${b.label}` }));
  const rows = [
    ['Booking code', b.code], ['Type', TYPE_INFO[b.type].label], ['Room and time', whenLabel(b.slotId, b.roomId)],
    ['Amount', `${staffMoney(b.amount)} (${b.spots} spots)`], ['Reference no.', b.referenceNo], ['Email', b.email], ['Mobile', b.phone],
    ['Photo publication consent', b.photoConsent === true ? 'Yes' : b.photoConsent === false ? 'No' : 'Not recorded'],
    ['Booked', new Date(b.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })],
  ];
  if (b.rejectReason) rows.push(['Reject reason', b.rejectReason]);

  const moveDates = [...new Set(d.slots.map((s) => s.date || ''))];
  let moveDateIndex = Math.max(0, moveDates.indexOf(slotOf(b.slotId)?.date || ''));
  const slotSel = h('select', { 'aria-label': 'Time' });
  const moveDateLabel = h('span', { class: 'date-step-label' });
  const prevMoveDate = h('button', { type: 'button', class: 'date-step', 'aria-label': 'Previous date', text: '<' });
  const nextMoveDate = h('button', { type: 'button', class: 'date-step', 'aria-label': 'Next date', text: '>' });
  const refreshMoveDate = () => {
    const date = moveDates[moveDateIndex] || '';
    moveDateLabel.textContent = date ? parseDate(date).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : 'Date to be announced';
    prevMoveDate.disabled = moveDateIndex <= 0;
    nextMoveDate.disabled = moveDateIndex >= moveDates.length - 1;
    const daySlots = d.slots.filter((s) => (s.date || '') === date);
    const keep = daySlots.some((s) => s.id === slotSel.value) ? slotSel.value : null;
    slotSel.replaceChildren(...daySlots.map((s) => h('option', { value: s.id, text: slotRange(s.start, s.end) })));
    slotSel.value = keep || (date === (slotOf(b.slotId)?.date || '') ? b.slotId : daySlots[0]?.id || '');
  };
  prevMoveDate.addEventListener('click', () => { if (moveDateIndex > 0) { moveDateIndex--; refreshMoveDate(); } });
  nextMoveDate.addEventListener('click', () => { if (moveDateIndex < moveDates.length - 1) { moveDateIndex++; refreshMoveDate(); } });
  refreshMoveDate();
  const moveDatePicker = h('div', { class: 'date-picker' }, prevMoveDate, moveDateLabel, nextMoveDate);
  const roomSel = h('select', { 'aria-label': 'Room' }, d.rooms.map((r) => h('option', { value: r.id, text: r.name })));
  roomSel.value = b.roomId;

  const del = h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete' });
  let armed = null;
  del.addEventListener('click', async () => {
    if (!armed) {
      del.textContent = 'Click again to delete for good';
      del.classList.add('is-armed');
      armed = setTimeout(() => { armed = null; del.textContent = 'Delete'; del.classList.remove('is-armed'); }, 4000);
      return;
    }
    clearTimeout(armed);
    try {
      setStaffData(await staffCall(`/api/staff/bookings/${b.id}`, { method: 'DELETE' }));
      drawer.close();
      toast(`Deleted ${b.label}`);
    } catch (err) { toast(err.message, 'bad'); }
  });

  let namesForm = null;
  if (b.type === 'group') {
    const playerInputs = b.players.map((player, i) => {
      const input = h('input', { maxlength: '80', required: true, 'aria-label': `Player ${i + 1} name` });
      input.value = player.name;
      return h('div', { class: 'field' }, h('label', { text: `Player ${i + 1}${i === 0 ? ' (leader)' : ''}` }), input);
    });
    const teamInput = h('input', { maxlength: '60', 'aria-label': 'Team name', placeholder: 'Optional' });
    teamInput.value = b.teamName || '';
    namesForm = h('form', { class: 'stack-sm' },
      h('h3', { text: 'Edit group names' }),
      h('div', { class: 'field' }, h('label', { text: 'Team name' }), teamInput),
      ...playerInputs,
      h('p', { class: 'form-error', role: 'alert', hidden: true }),
      h('button', { type: 'submit', class: 'btn btn-small btn-primary', text: 'Save names and team name' }));
    namesForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!namesForm.reportValidity()) return;
      const button = namesForm.querySelector('button[type="submit"]');
      const error = namesForm.querySelector('.form-error');
      error.hidden = true;
      button.disabled = true;
      try {
        const result = await staffCall(`/api/staff/bookings/${b.id}/names`, {
          method: 'PUT',
          body: { teamName: teamInput.value, players: playerInputs.map((field) => field.querySelector('input').value) },
        });
        setStaffData(result.data);
        renderBookingDrawer();
        toast('Group names saved.');
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }

  const foot = [];
  if (b.payment !== 'approved') foot.push(h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Approve payment', onclick: () => payment(b, 'approved') }));
  if (b.payment !== 'rejected') foot.push(h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Reject payment', onclick: () => { setTab('payments'); A.reviewIdx = reviewQueue().findIndex((x) => x.id === b.id); renderReview(); drawer.close(); } }));
  foot.push(h('button', {
    type: 'button', class: 'btn btn-small', text: b.payment === 'approved' ? 'Resend ticket email' : 'Resend email',
    onclick: async () => { try { setStaffData((await staffCall(`/api/staff/bookings/${b.id}/resend`, { method: 'POST', body: {} })).data); toast(`Email sent to ${b.email}`); } catch (err) { toast(err.message, 'bad'); } },
  }));
  foot.push(h('a', { class: 'btn btn-small btn-ghost', href: `/t/${b.token}`, target: '_blank', rel: 'noopener', text: 'Ticket page' }));
  foot.push(h('span', { class: 'spacer' }), del);

  drawerShell(b.code, b.label, h('p', { class: 'small' }, payPill(b.payment)), [
    receipt,
    h('dl', { class: 'summary' }, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
    namesForm,
    checkinCard(b, { showWhen: false }),
    h('div', { class: 'field' }, h('span', { class: 'label', text: 'Move to another room or time' }),
      moveDatePicker,
      h('div', { class: 'contact-row' }, slotSel, roomSel, h('button', {
        type: 'button', class: 'btn btn-small', text: 'Move',
        onclick: async () => {
          try {
            setStaffData(await staffCall(`/api/staff/bookings/${b.id}/move`, { method: 'POST', body: { slotId: slotSel.value, roomId: roomSel.value } }));
            toast(`Moved to ${whenLabel(slotSel.value, roomSel.value)}`);
          } catch (err) { toast(err.message, 'bad'); }
        },
      }))),
  ], foot);
}

async function setRelease(slotId, roomId, released) {
  try {
    setStaffData(await staffCall('/api/staff/release', { method: 'POST', body: { slotId, roomId, released } }));
    toast(released ? 'Check-in closed. Missing spots are open for standby.' : 'Check-in reopened');
  } catch (err) { toast(err.message, 'bad'); }
}

async function payment(b, status, reason) {
  try {
    setStaffData(await staffCall(`/api/staff/bookings/${b.id}/payment`, { method: 'POST', body: { status, reason } }));
    toast(status === 'approved' ? `Approved. Ticket emailed to ${b.email}.` : status === 'rejected' ? `Rejected. ${b.leaderName} was emailed.` : 'Moved back to review');
    return true;
  } catch (err) {
    toast(err.message, 'bad');
    return false;
  }
}

/* -------------------------------------------------------- payment review */

function reviewQueue() {
  return STAFF.data.bookings.filter((b) => b.payment === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function renderReview() {
  const q = reviewQueue();
  const panel = $('#reviewPanel');
  if (!q.length) {
    panel.replaceChildren(h('div', { class: 'panel-head' }, h('h2', { text: 'Payments to review' })), h('p', { class: 'empty', text: 'All caught up. New bookings show up here.' }));
    return;
  }
  A.reviewIdx = Math.max(0, Math.min(A.reviewIdx, q.length - 1));
  const b = q[A.reviewIdx];
  const url = `/staff/receipt/${b.id}`;
  const img = b.receiptType === 'application/pdf'
    ? h('a', { class: 'receipt-pdf', href: url, target: '_blank', rel: 'noopener' }, h('span', { class: 'pdf-badge', text: 'PDF' }), h('strong', { text: 'Open receipt PDF' }))
    : h('a', { class: 'review-img', href: url, target: '_blank', rel: 'noopener', title: 'Open full size' }, h('img', { src: url, alt: `Receipt from ${b.label}` }));
  const reason = h('input', { type: 'text', maxlength: '300', placeholder: 'Reason, e.g. "Amount is ₱300, expected ₱450"', 'aria-label': 'Reason for rejecting' });
  const rejectRow = h('div', { class: 'contact-row', hidden: true }, reason,
    h('button', { type: 'button', class: 'btn btn-danger', text: 'Reject and email them', onclick: async () => { if (await payment(b, 'rejected', reason.value)) renderReview(); } }));
  const price = STAFF.data.settings.pricePerPlayer;
  panel.replaceChildren(
    h('div', { class: 'panel-head' }, h('h2', { text: `Payments to review · ${q.length} left` }), h('span', { class: 'small faint', text: `${A.reviewIdx + 1} of ${q.length}, oldest first` })),
    h('div', { class: 'review' }, img,
      h('div', { class: 'review-info' },
        h('div', null, h('p', { class: 'eyebrow mono', text: b.code }), h('h3', { text: b.label })),
        h('p', { class: 'muted', text: `${TYPE_INFO[b.type].label} · ${plural(b.players.length, 'player')} · ${whenLabel(b.slotId, b.roomId)}` }),
        h('div', { class: 'expect' }, h('span', { class: 'eyebrow', text: 'Expected' }), h('strong', { text: staffMoney(b.amount) }), h('span', { class: 'small muted', text: `${staffMoney(price)} × ${b.spots} spots` })),
        h('dl', { class: 'summary' },
          h('dt', { text: 'Reference no.' }), h('dd', { class: 'mono', text: b.referenceNo }),
          h('dt', { text: 'Leader' }), h('dd', { text: `${b.leaderName} · ${b.phone}` }),
          h('dt', { text: 'Submitted' }), h('dd', { text: new Date(b.updatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })),
        h('div', { class: 'contact-row' },
          h('button', { type: 'button', class: 'btn btn-primary', text: 'Approve and send ticket', onclick: async () => { if (await payment(b, 'approved')) renderReview(); } }),
          h('button', { type: 'button', class: 'btn btn-danger', text: 'Reject', onclick: () => { rejectRow.hidden = false; reason.focus(); } })),
        rejectRow,
        h('div', { class: 'review-nav' },
          h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: '← Previous', disabled: A.reviewIdx === 0, onclick: () => { A.reviewIdx--; renderReview(); } }),
          h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Details', onclick: () => openBooking(b.id) }),
          // fake bookings: remove them without sending a "rejected" email to an address a bot typed
          armedButton('Delete as spam', 'Confirm delete', async () => {
            try {
              setStaffData(await staffCall(`/api/staff/bookings/${b.id}`, { method: 'DELETE' }));
              toast(`Deleted ${b.label}. No email was sent.`);
            } catch (err) { toast(err.message, 'bad'); }
          }),
          h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Skip →', disabled: A.reviewIdx >= q.length - 1, onclick: () => { A.reviewIdx++; renderReview(); } })))));
}

/* -------------------------------------------------------------- bookings */

function renderSlotFilter() {
  const sel = $('#slotFilter');
  sel.replaceChildren(h('option', { value: 'all', text: 'All times' }), ...STAFF.data.slots.map((s) => h('option', { value: s.id, text: slotRange(s.start, s.end) })));
  if (A.filter.slot !== 'all' && !slotOf(A.filter.slot)) A.filter.slot = 'all';
  sel.value = A.filter.slot;
}

function renderBookings() {
  const d = STAFF.data;
  const q = A.filter.q.trim().toLowerCase();
  const order = Object.fromEntries(d.slots.map((s, i) => [s.id, i]));
  const rows = d.bookings
    .filter((b) => A.filter.pay === 'all' || b.payment === A.filter.pay)
    .filter((b) => A.filter.slot === 'all' || b.slotId === A.filter.slot)
    .filter((b) => !q || [b.label, b.teamName, b.code, b.referenceNo, b.email, b.phone, ...b.players.map((p) => p.name)].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (order[a.slotId] ?? 99) - (order[b.slotId] ?? 99) || a.roomId.localeCompare(b.roomId) || a.createdAt.localeCompare(b.createdAt));
  $('#bookingRows').replaceChildren(...rows.map((b) => {
    const slot = slotOf(b.slotId);
    const room = roomOf(b.roomId);
    const inN = b.players.filter((p) => p.inAt).length;
    const tr = h('tr', { tabindex: '0', onclick: () => openBooking(b.id), onkeydown: (e) => { if (e.key === 'Enter') openBooking(b.id); } },
      h('td', null, h('div', { class: 'cell-main', text: b.label }), h('div', { class: 'cell-sub mono', text: b.code })),
      h('td', { text: room ? room.name : '—' }),
      h('td', { text: slot ? slotRange(slot.start, slot.end) : '—' }),
      h('td', { text: TYPE_INFO[b.type].label }),
      h('td', { class: 'num', text: String(b.players.length) }),
      h('td', { text: inN ? `${inN} of ${b.players.length}` : '—' }),
      h('td', null, payPill(b.payment)),
      h('td', null, h('div', { class: 'cell-main', text: b.leaderName }), h('div', { class: 'cell-sub', text: b.phone })));
    return tr;
  }));
  $('#bookingEmpty').hidden = rows.length > 0;
  $('#bookingEmpty').textContent = d.bookings.length ? 'No bookings match these filters.' : 'No bookings yet. Share the booking page to get your first team.';
  $('#resultCount').textContent = d.bookings.length ? `${rows.length} of ${d.bookings.length}` : '';
}

async function syncNow() {
  try {
    const r = await staffCall('/api/staff/sheet/sync', { method: 'POST', body: {} });
    setStaffData(r.data);
    toast(r.status.ok ? `Google Sheet updated (${plural(r.status.rows, 'row')})` : r.status.error, r.status.ok ? null : 'bad');
  } catch (err) { toast(err.message, 'bad'); }
}

/* ---------------------------------------------------------------- standby */

function futureOpenSpots(data) {
  const today = data.now.date || '';
  const futureSlots = data.slots.filter((slot) => !slot.date || !today || slot.date >= today);
  const dates = [...new Set(futureSlots.map((slot) => slot.date || ''))].sort((a, b) => a.localeCompare(b));
  const spots = [];
  for (const slot of futureSlots) {
    for (const room of data.rooms) {
      const state = slot.rooms[room.id];
      if (state && state.doorFree > 0) spots.push({ slot, room, free: state.doorFree, released: state.released });
    }
  }
  return { dates, spots };
}

function renderStandby() {
  const d = STAFF.data;
  if (!$('#extraSlotDate').value && d.now.date) $('#extraSlotDate').value = d.now.date;
  const extraSlots = d.slots.filter((slot) => slot.extra);
  $('#extraSlotList').replaceChildren(...(extraSlots.length ? extraSlots.map((slot) => h('article', { class: 'wl' },
    h('header', null,
      h('strong', { text: `${dateTag(slot.date)} · ${slotRange(slot.start, slot.end)}` }),
      h('span', { class: 'pill pill-waiting', text: 'Staff-only extra time' })),
    h('div', { class: 'wl-actions' },
      h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Remove extra time', onclick: () => removeExtraSlot(slot.extraId) }))))
    : [h('p', { class: 'small muted', text: 'No staff-only extra times added.' })]));
  const openSpots = futureOpenSpots(d);
  const spots = openSpots.spots;
  if (!spots.length) {
    $('#openSpots').replaceChildren(h('p', { class: 'small muted', text: d.now.phase === 'day' ? 'No open spots right now.' : 'Spots open up here on the event day, when check-in closes for each room.' }));
  } else {
    const dates = openSpots.dates;
    const times = [...new Map(spots.map((spot) => [spot.slot.start, { start: spot.slot.start, startMin: spot.slot.startMin }])).values()]
      .sort((a, b) => a.startMin - b.startMin);
    const byCell = new Map();
    for (const spot of spots) {
      const key = `${spot.slot.date || ''}|${spot.slot.start}`;
      if (!byCell.has(key)) byCell.set(key, []);
      byCell.get(key).push(spot);
    }
    const schedule = h('div', { class: 'open-spot-schedule', role: 'region', 'aria-label': 'Open spots by date and time' });
    schedule.style.gridTemplateColumns = `minmax(90px, .55fr) repeat(${dates.length}, minmax(210px, 1fr))`;
    schedule.append(
      h('div', { class: 'open-spot-head-cell', text: 'Time' }),
      ...dates.map((date) => h('div', { class: 'open-spot-head-cell', text: dateTag(date) })));
    times.forEach((time, rowIndex) => {
      const stripe = rowIndex % 2 ? ' is-striped' : '';
      schedule.append(h('div', { class: `open-spot-time-cell${stripe}`, text: timeLabel(time.start) }));
      for (const date of dates) {
        const roomButtons = (byCell.get(`${date}|${time.start}`) || []).map((o) =>
          h('button', {
            type: 'button',
            class: 'open-spot-cell-button',
            onclick: () => openRoom(o.slot.id, o.room.id),
            title: `${o.room.name} · ${o.free} open${o.released ? '' : ' · unbooked'}`,
          }, h('span', { class: 'open-spot-room', text: o.room.name }), h('span', { class: 'open-spot-count', text: `${o.free} open` })));
        schedule.append(h('div', { class: `open-spot-cell${stripe}` }, roomButtons));
      }
    });
    $('#openSpots').replaceChildren(schedule);
  }
  $('#wSize').max = String(d.settings.roomCapacity);
  if (!$('#wPaid').value) $('#wPaid').placeholder = String(d.settings.pricePerPlayer);

  const over = d.now.phase === 'after';
  const list = [...d.walkins].sort((a, b) => {
    const rank = { waiting: 0, alerted: 0, placed: 1, refunded: 2 };
    return rank[a.status] - rank[b.status] || a.createdAt.localeCompare(b.createdAt);
  });
  if (!list.length) {
    $('#walkinList').replaceChildren(h('p', { class: 'empty', text: 'Nobody on standby yet.' }));
    return;
  }
  let pos = 0;
  $('#walkinList').replaceChildren(...list.map((w) => {
    const active = w.status === 'waiting' || w.status === 'alerted';
    if (active) pos++;
    const pill = w.status === 'placed' ? h('span', { class: 'pill pill-placed', text: `Placed · ${whenLabel(w.placed.slotId, w.placed.roomId)}` })
      : w.status === 'refunded' ? h('span', { class: 'pill pill-refunded', text: 'Refunded' })
        : over ? h('span', { class: 'pill pill-due', text: 'Refund due' })
          : w.status === 'alerted' ? h('span', { class: 'pill pill-alerted', text: `Alerted ${inTime(w.alertedAt)}${w.alertFor ? ` · ${whenLabel(w.alertFor.slotId, w.alertFor.roomId)}` : ''}` })
            : h('span', { class: 'pill pill-waiting', text: `Waiting · #${pos}` });
    const actions = [];
    if (active) {
      const fits = spots.filter((o) => o.free >= w.size);
      const sel = h('select', { 'aria-label': `Open spot for ${w.name}` }, fits.length
        ? fits.map((o) => h('option', { value: `${o.slot.id}|${o.room.id}`, text: `${dateTag(o.slot.date)} · ${timeLabel(o.slot.start)} · ${o.room.name} (${o.free} open)` }))
        : [h('option', { value: '', text: 'No open spot fits yet' })]);
      sel.disabled = !fits.length;
      const pick = () => { const [slotId, roomId] = sel.value.split('|'); return { slotId, roomId }; };
      actions.push(sel,
        h('button', { type: 'button', class: 'btn btn-small', disabled: !fits.length, text: w.email ? 'Alert by email' : 'Mark alerted', onclick: () => walkinAction(w.id, 'alert', pick()) }),
         h('button', { type: 'button', class: 'btn btn-small btn-primary', disabled: !fits.length, text: 'Book manually', onclick: () => walkinAction(w.id, 'place', pick()) }));
      const first = fits[0];
      actions.push(callText(w.phone, first ? standbyMessage(first.slot, first.room) : ''));
      actions.push(armedButton('Mark refunded', 'Confirm refund', () => walkinAction(w.id, 'refund')));
    } else if (w.status === 'placed') {
      const fits = spots.filter((o) => o.free >= w.size && (o.slot.id !== w.placed.slotId || o.room.id !== w.placed.roomId));
      const sel = h('select', { 'aria-label': `New room and time for ${w.name}` }, fits.length
        ? fits.map((o) => h('option', { value: `${o.slot.id}|${o.room.id}`, text: `${dateTag(o.slot.date)} · ${timeLabel(o.slot.start)} · ${o.room.name} (${o.free} open)` }))
        : [h('option', { value: '', text: 'No other open spot fits yet' })]);
      sel.disabled = !fits.length;
      const pick = () => { const [slotId, roomId] = sel.value.split('|'); return { slotId, roomId }; };
      actions.push(sel, h('button', {
        type: 'button', class: 'btn btn-small btn-primary', disabled: !fits.length, text: 'Change room/time',
        onclick: () => walkinAction(w.id, 'move', pick()),
      }));
      actions.push(h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Undo placement', onclick: () => walkinAction(w.id, 'unplace') }));
    }
    const editName = h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Edit name/team' });
    const nameInput = h('input', { maxlength: '60', 'aria-label': 'Team name', placeholder: 'Optional; blank uses the walk-in name' });
    nameInput.value = w.teamName || '';
    const nameForm = h('form', { class: 'contact-row', hidden: true },
      nameInput,
      h('button', { type: 'submit', class: 'btn btn-small btn-primary', text: 'Save team name' }));
    editName.addEventListener('click', () => { nameForm.hidden = !nameForm.hidden; if (!nameForm.hidden) nameInput.focus(); });
    nameForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!nameForm.reportValidity()) return;
      const save = nameForm.querySelector('button[type="submit"]');
      save.disabled = true;
      try {
        setStaffData(await staffCall(`/api/staff/walkins/${w.id}/team-name`, { method: 'PUT', body: { teamName: nameInput.value } }));
        toast('Team name updated, including previous game results.');
      } catch (err) { toast(err.message, 'bad'); }
      finally { save.disabled = false; }
    });
    actions.push(editName);
    actions.push(armedButton('Remove', 'Confirm remove', async () => {
      try { setStaffData(await staffCall(`/api/staff/walkins/${w.id}`, { method: 'DELETE' })); } catch (err) { toast(err.message, 'bad'); }
    }));
    return h('article', { class: 'wl' },
      h('header', null,
        h('div', null, h('strong', { text: w.teamName || w.name }), h('span', { class: 'small faint', text: `${w.teamName ? ` · ${w.name} · ` : ' · '}${plural(w.size, 'player')} · paid ${staffMoney(w.amountPaid)} ${w.method}${w.referenceNo ? ` · ref ${w.referenceNo}` : ''}${w.email ? ` · ${w.email}` : ''}` })),
        pill),
      nameForm,
      h('div', { class: 'wl-actions' }, actions));
  }));
}

function renderPostEventEdits() {
  const host = $('#postEventWalkins');
  if (!host) return;
  const d = STAFF.data;
  const entries = d.walkins.filter((w) => w.status !== 'refunded');
  if (!entries.length) {
    host.replaceChildren(h('p', { class: 'empty', text: 'No standby entries to correct.' }));
    return;
  }
  if (!d.slots.length || !d.rooms.length) {
    host.replaceChildren(h('p', { class: 'empty', text: 'No event room/time slots are available to assign.' }));
    return;
  }
  host.replaceChildren(...entries.map((w) => {
    const preferredSlot = w.placed?.slotId || w.alertFor?.slotId || d.slots[0].id;
    const preferredRoom = w.placed?.roomId || w.alertFor?.roomId || d.rooms[0].id;
    const slotSelect = h('select', { 'aria-label': `Past event time for ${w.name}` },
      d.slots.map((slot) => h('option', {
        value: slot.id,
        text: `${slot.date ? `${dateTag(slot.date)} · ` : ''}${slotRange(slot.start, slot.end)}${slot.extra ? ' · staff-only' : ''}`,
      })));
    slotSelect.value = d.slots.some((slot) => slot.id === preferredSlot) ? preferredSlot : d.slots[0].id;
    const roomSelect = h('select', { 'aria-label': `Past event room for ${w.name}` },
      d.rooms.map((room) => h('option', { value: room.id, text: room.name })));
    roomSelect.value = d.rooms.some((room) => room.id === preferredRoom) ? preferredRoom : d.rooms[0].id;
    const save = h('button', {
      type: 'button',
      class: 'btn btn-small btn-primary',
      text: w.status === 'placed' ? 'Save corrected room/time' : 'Restore past placement',
      onclick: async () => {
        save.disabled = true;
        try {
          setStaffData(await staffCall(`/api/staff/walkins/${w.id}/post-place`, {
            method: 'POST',
            body: { slotId: slotSelect.value, roomId: roomSelect.value },
          }));
          toast(`${w.teamName || w.name} placement and leaderboard updated.`);
        } catch (err) {
          toast(err.message, 'bad');
        } finally {
          save.disabled = false;
        }
      },
    });
    const status = w.status === 'placed' && w.placed
      ? `Currently placed · ${whenLabel(w.placed.slotId, w.placed.roomId)}`
      : `${w.status === 'alerted' ? 'Alerted standby' : 'Waiting standby'} · ${plural(w.size, 'player')}`;
    return h('article', { class: 'wl' },
      h('header', null,
        h('div', null,
          h('strong', { text: w.teamName || w.name }),
          h('span', { class: 'small faint', text: ` · ${status}` })),
        h('span', { class: `pill ${w.status === 'placed' ? 'pill-placed' : 'pill-waiting'}`, text: w.status === 'placed' ? 'Placed' : 'Not placed' })),
      h('div', { class: 'wl-actions' }, slotSelect, roomSelect, save));
  }));
}

function renderPlayerRequestReview() {
  const panel = $('#playerRequestReview');
  const queue = (STAFF.data.playerRequests || []).filter((r) => r.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!queue.length) {
    panel.replaceChildren(h('div', { class: 'panel-head' }, h('h2', { text: 'Additional-player requests' })), h('p', { class: 'empty', text: 'No additional-player requests waiting.' }));
    return;
  }
  const r = queue[0];
  const receiptUrl = `/api/staff/player-requests/${r.id}/receipt`;
  const receipt = r.hasReceipt
    ? r.receiptType === 'application/pdf'
      ? h('a', { class: 'receipt-pdf', href: receiptUrl, target: '_blank', rel: 'noopener' }, h('span', { class: 'pdf-badge', text: 'PDF' }), h('strong', { text: 'Open receipt PDF' }))
      : h('a', { class: 'review-img', href: receiptUrl, target: '_blank', rel: 'noopener' }, h('img', { src: receiptUrl, alt: 'Additional-player payment receipt' }))
    : h('p', { class: 'small muted', text: 'No additional payment is due for this request.' });
  const reason = h('input', { type: 'text', maxlength: '300', placeholder: 'Optional reason', 'aria-label': 'Reason for rejecting additional players' });
  const decide = async (status) => {
    try {
      setStaffData(await staffCall(`/api/staff/player-requests/${r.id}/review`, { method: 'POST', body: { status, reason: reason.value } }));
      toast(status === 'approved' ? 'Additional players approved.' : 'Additional-player request rejected.');
    } catch (err) { toast(err.message, 'bad'); }
  };
  panel.replaceChildren(
    h('div', { class: 'panel-head' }, h('h2', { text: `Additional-player requests · ${queue.length} waiting` })),
    h('div', { class: 'review' }, receipt, h('div', { class: 'review-info' },
      h('p', { class: 'eyebrow mono', text: r.bookingCode }),
      h('h3', { text: r.bookingLabel }),
      h('p', { class: 'muted', text: `${whenLabel(r.slotId, r.roomId)} · ${r.players.map((p) => p.name).join(', ')}` }),
      h('div', { class: 'expect' }, h('span', { class: 'eyebrow', text: 'Additional payment' }), h('strong', { text: staffMoney(r.amount) })),
      r.referenceNo ? h('p', { class: 'small', text: `Reference no. ${r.referenceNo}` }) : null,
      h('div', { class: 'contact-row' },
        h('button', { type: 'button', class: 'btn btn-primary', text: 'Approve request', onclick: () => decide('approved') }),
        reason,
        h('button', { type: 'button', class: 'btn btn-danger', text: 'Reject request', onclick: () => decide('rejected') })))));
  const audit = (STAFF.data.modificationAudit || []).slice(0, 20);
  $('#modificationAudit').replaceChildren(
    h('div', { class: 'panel-head' }, h('h2', { text: 'Modification audit' })),
    audit.length ? h('ul', { class: 'small' }, audit.map((entry) => h('li', { text: auditSummary(entry) })))
      : h('p', { class: 'empty', text: 'No modification decisions recorded.' }));
}

function auditSummary(entry) {
  const at = new Date(entry.at).toLocaleString();
  if (entry.action === 'staff-edited') {
    return `${at} · Staff edited booking · ${(entry.previousPlayers || []).join(', ')} → ${(entry.players || []).join(', ')}; team "${entry.previousTeamName || '—'}" → "${entry.teamName || '—'}"`;
  }
  if (entry.action === 'walkin-team-name-edited') return `${at} · Walk-in team name edited · "${entry.previousTeamName || '—'}" → "${entry.teamName || '—'}"`;
  if (entry.action === 'walkin-post-event-placement') return `${at} · Post-event standby placement · "${entry.name}" → ${whenLabel(entry.slotId, entry.roomId)}`;
  return `${at} · ${entry.action} · ${(entry.players || []).join(', ')} · ${staffMoney(entry.amount || 0)}${entry.reason ? ` · ${entry.reason}` : ''}`;
}

async function addExtraSlot(e) {
  e.preventDefault();
  const date = $('#extraSlotDate');
  const start = $('#extraSlotStart');
  const end = $('#extraSlotEnd');
  for (const field of [date, start, end]) {
    if (!field.checkValidity()) { field.reportValidity(); return; }
  }
  try {
    setStaffData(await staffCall('/api/staff/extra-slots', {
      method: 'POST',
      body: { date: date.value, start: start.value, end: end.value },
    }));
    toast(`Added staff-only time: ${dateTag(date.value)} · ${slotRange(start.value, end.value)}.`);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

async function removeExtraSlot(id) {
  if (!window.confirm('Remove this staff-only time? It can only be removed if no walk-ins or games are assigned to it.')) return;
  try {
    setStaffData(await staffCall(`/api/staff/extra-slots/${id}`, { method: 'DELETE' }));
    toast('Extra time removed.');
  } catch (err) {
    toast(err.message, 'bad');
  }
}

function armedButton(label, confirmLabel, action) {
  const btn = h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: label });
  let armed = null;
  btn.addEventListener('click', () => {
    if (!armed) {
      btn.textContent = confirmLabel;
      btn.classList.add('btn-danger', 'is-armed');
      armed = setTimeout(() => { armed = null; btn.textContent = label; btn.classList.remove('btn-danger', 'is-armed'); }, 3500);
      return;
    }
    clearTimeout(armed);
    action();
  });
  return btn;
}

async function walkinAction(id, action, body) {
  try {
    setStaffData(await staffCall(`/api/staff/walkins/${id}/${action}`, { method: 'POST', body: body || {} }));
    const w = STAFF.data.walkins.find((x) => x.id === id);
    const msg = { place: `${w.name} got a spot`, alert: w && w.email ? `Alert emailed to ${w.name}` : `${w.name} marked as alerted`, unplace: 'Placement undone', move: `${w.name} moved to ${whenLabel(w.placed.slotId, w.placed.roomId)}`, checkin: body && body.checkedIn ? `${w.name} checked in` : `${w.name} check-in undone`, refund: 'Marked as refunded' }[action];
    toast(msg);
  } catch (err) { toast(err.message, 'bad'); }
}

async function addWalkin(e) {
  e.preventDefault();
  for (const el of $$('input', e.target)) if (!el.checkValidity()) { el.reportValidity(); return; }
  try {
    setStaffData(await staffCall('/api/staff/walkins', {
      method: 'POST',
      body: { name: $('#wName').value, phone: $('#wPhone').value, email: $('#wEmail').value, size: Number($('#wSize').value), amountPaid: Number($('#wPaid').value), method: $('#wMethod').value, referenceNo: $('#wRef').disabled ? '' : $('#wRef').value },
    }));
    toast(`${$('#wName').value} added to standby`);
    e.target.reset();
    syncWalkinRef();
  } catch (err) { toast(err.message, 'bad'); }
}

/** The reference box shows for anything but cash, and GCash and Maya must fill it in. */
function syncWalkinRef() {
  const method = $('#wMethod').value;
  const show = method !== 'Cash';
  const needed = method === 'GCash' || method === 'Maya';
  $('#wRefField').hidden = !show;
  $('#wRef').disabled = !show; // a hidden box must not block the form
  $('#wRef').required = needed;
  $('#wRefOpt').hidden = needed;
}

/* ----------------------------------------------------------------- emails */

function renderEmailDesk() {
  if (!STAFF.data) return;
  const d = STAFF.data;
  const sender = d.mailMode === 'smtp' ? d.settings.mail.user : d.googleStatus && d.googleStatus.account ? d.googleStatus.account : 'your connected Gmail account';
  $('#emailDeskStatus').replaceChildren(d.mailReady
    ? h('p', { class: 'small muted', text: `Messages send from ${sender}.` })
    : h('div', { class: 'setup-banner banner-info' }, h('p', null, h('strong', { text: 'Gmail is not connected. ' }), 'Messages can be previewed and saved, but won’t be sent until Gmail is connected in Settings.')));
  const dates = [...new Set(d.slots.map((s) => s.date || ''))];
  if (!dates.length) dates.push('');
  A.emailDateIndex = Math.max(0, Math.min(A.emailDateIndex, dates.length - 1));
  const date = dates[A.emailDateIndex] || '';
  $('#emailDateLabel').textContent = dateTag(date);
  $('#emailPrevDate').disabled = A.emailDateIndex === 0;
  $('#emailNextDate').disabled = A.emailDateIndex >= dates.length - 1;

  const sessions = [];
  for (const slot of d.slots.filter((s) => (s.date || '') === date)) {
    for (const room of d.rooms) {
      const bookings = d.bookings.filter((b) => b.slotId === slot.id && b.roomId === room.id);
      if (bookings.length) sessions.push({ slot, room, bookings });
    }
  }
  if (!sessions.some((s) => A.emailSession && s.slot.id === A.emailSession.slotId && s.room.id === A.emailSession.roomId)) {
    A.emailSession = sessions[0] ? { slotId: sessions[0].slot.id, roomId: sessions[0].room.id } : null;
    A.emailSelectedIds = new Set(sessions[0] ? sessions[0].bookings.map((b) => b.id) : []);
    A.composePreviewKey = null;
  }
  $('#emailSessions').replaceChildren(...(sessions.length ? sessions.map(({ slot, room, bookings }) => h('button', {
    type: 'button',
    class: `email-session${A.emailSession && A.emailSession.slotId === slot.id && A.emailSession.roomId === room.id ? ' is-active' : ''}`,
    'aria-pressed': String(!!(A.emailSession && A.emailSession.slotId === slot.id && A.emailSession.roomId === room.id)),
    onclick: () => chooseEmailSession(slot.id, room.id),
  },
  h('strong', { text: `${slotRange(slot.start, slot.end)} · ${room.name}` }),
  h('span', { class: 'small muted', text: `${plural(bookings.length, 'booking')} · ${bookings.reduce((n, b) => n + b.players.length, 0)} players` })))
    : [h('p', { class: 'empty', text: 'No bookings on this date yet.' })]));

  const selected = A.emailSession && sessions.find((s) => s.slot.id === A.emailSession.slotId && s.room.id === A.emailSession.roomId);
  if (!selected) {
    $('#emailSessionTitle').textContent = 'Choose a booked room and time';
    $('#emailRecipientCount').textContent = '';
    $('#emailRecipients').replaceChildren(h('p', { class: 'empty', text: 'Choose a booked room/time above to see its booking contacts.' }));
  } else {
    const { slot, room, bookings } = selected;
    A.emailSelectedIds = new Set([...A.emailSelectedIds].filter((id) => bookings.some((b) => b.id === id)));
    $('#emailSessionTitle').textContent = `${dateTag(slot.date)} · ${slotRange(slot.start, slot.end)} · ${room.name}`;
    $('#emailRecipientCount').textContent = `${A.emailSelectedIds.size} of ${bookings.length} selected`;
    $('#emailRecipients').replaceChildren(...bookings.map((b) => {
      const check = h('input', { type: 'checkbox', checked: A.emailSelectedIds.has(b.id), 'aria-label': `Select ${b.label}` });
      check.addEventListener('change', () => {
        if (check.checked) A.emailSelectedIds.add(b.id);
        else A.emailSelectedIds.delete(b.id);
        invalidateEmailPreview();
        $('#emailRecipientCount').textContent = `${A.emailSelectedIds.size} of ${bookings.length} selected`;
      });
      const email = h('input', { type: 'email', required: true, maxlength: 120, value: b.email, 'aria-label': `Email for ${b.label}` });
      const phone = h('input', { type: 'tel', required: true, maxlength: 30, value: b.phone, 'aria-label': `Mobile number for ${b.label}` });
      const save = h('button', { type: 'button', class: 'btn btn-small', text: 'Save contact' });
      save.addEventListener('click', () => updateContactFromDesk(b, email, phone, save));
      return h('article', { class: 'email-recipient' },
        h('label', { class: 'email-recipient-head' }, check,
          h('span', null, h('strong', { text: b.label }), h('span', { class: 'small muted', text: `${b.payment} · ${plural(b.players.length, 'player')}` }))),
        h('div', { class: 'email-recipient-contact' },
          h('div', { class: 'field' }, h('label', null, 'Email'), email),
          h('div', { class: 'field' }, h('label', null, 'Mobile number'), phone),
          save));
    }));
  }
  updateComposeButtonState();
}

function chooseEmailSession(slotId, roomId) {
  const d = STAFF.data;
  const bookings = d.bookings.filter((b) => b.slotId === slotId && b.roomId === roomId);
  A.emailSession = { slotId, roomId };
  A.emailSelectedIds = new Set(bookings.map((b) => b.id));
  A.composePreviewKey = null;
  renderEmailDesk();
}

function stepEmailDate(delta) {
  const dates = [...new Set(STAFF.data.slots.map((s) => s.date || ''))];
  const next = A.emailDateIndex + delta;
  if (next < 0 || next >= dates.length) return;
  A.emailDateIndex = next;
  A.emailSession = null;
  A.emailSelectedIds = new Set();
  renderEmailDesk();
}

function selectEmailRecipients(all) {
  const { bookings } = selectedEmailSession();
  A.emailSelectedIds = new Set(all ? bookings.map((b) => b.id) : []);
  A.composePreviewKey = null;
  renderEmailDesk();
}

function selectedEmailSession() {
  const d = STAFF.data;
  if (!A.emailSession) return { slot: null, room: null, bookings: [] };
  const slot = d.slots.find((s) => s.id === A.emailSession.slotId);
  const room = d.rooms.find((r) => r.id === A.emailSession.roomId);
  const bookings = d.bookings.filter((b) => b.slotId === A.emailSession.slotId && b.roomId === A.emailSession.roomId);
  return { slot, room, bookings };
}

function applyEmailTemplate(kind) {
  const preset = kind === 'cancellation'
    ? {
      subject: 'Cancellation: {{room}} — {{date}}',
      body: 'Hi {{leader}},\n\nWe’re sorry, but your booking {{team}} for {{room}} on {{date}} at {{time}} has been canceled.\n\n[Add refund or next-step information here.]\n\nWe apologize for the inconvenience.',
    }
    : kind === 'schedule'
      ? {
        subject: 'Schedule change: {{room}} — {{date}}',
        body: 'Hi {{leader}},\n\nThere has been a change to your booking {{team}} for {{room}} on {{date}} at {{time}}.\n\n[Explain the change and provide the new date/time or next steps.]\n\nWe apologize for the inconvenience.',
      }
      : { subject: '', body: '' };
  $('#composeSubject').value = preset.subject;
  $('#composeBody').value = preset.body;
  invalidateEmailPreview();
}

function currentComposeKey() {
  const { slot, room } = selectedEmailSession();
  return JSON.stringify([
    slot && slot.id, room && room.id, [...A.emailSelectedIds].sort(),
    $('#composeSubject').value, $('#composeBody').value,
  ]);
}

function updateComposeButtonState() {
  const selected = A.emailSelectedIds.size > 0;
  $('#sendGroupEmail').textContent = STAFF.data && STAFF.data.mailReady ? 'Send to selected' : 'Save email previews';
  $('#previewGroupEmail').disabled = !A.emailSession || !selected;
  $('#sendGroupEmail').disabled = !selected || !A.composePreviewKey || A.composePreviewKey !== currentComposeKey();
}

function invalidateEmailPreview() {
  A.composePreviewKey = null;
  updateComposeButtonState();
  const info = $('#composePreviewInfo');
  if (info) info.textContent = 'Preview is out of date. Preview again before sending.';
}

async function previewGroupEmail() {
  const { slot, room } = selectedEmailSession();
  if (!slot || !room || !A.emailSelectedIds.size) {
    $('#composeError').textContent = 'Select at least one booking from a room and time first.';
    $('#composeError').hidden = false;
    return;
  }
  $('#composeError').hidden = true;
  const btn = $('#previewGroupEmail');
  btn.disabled = true;
  try {
    const payload = {
      slotId: slot.id, roomId: room.id, bookingIds: [...A.emailSelectedIds],
      subject: $('#composeSubject').value, message: $('#composeBody').value,
    };
    const result = await staffCall('/api/staff/contact-email/preview', { method: 'POST', body: payload });
    $('#composePreview').srcdoc = result.html;
    $('#composePreviewInfo').textContent = `Preview for ${result.previewTo}; ${plural(result.recipients.length, 'separate email')} will be prepared.`;
    A.composePreviewKey = currentComposeKey();
  } catch (err) {
    $('#composeError').textContent = err.message;
    $('#composeError').hidden = false;
  } finally {
    btn.disabled = false;
    updateComposeButtonState();
  }
}

async function sendGroupEmail() {
  const { slot, room } = selectedEmailSession();
  const count = A.emailSelectedIds.size;
  if (!slot || !room || !count || A.composePreviewKey !== currentComposeKey()) return;
  if (!window.confirm(`Send this email separately to ${plural(count, 'booking leader')} for ${dateTag(slot.date)}, ${slotRange(slot.start, slot.end)} · ${room.name}?`)) return;
  const btn = $('#sendGroupEmail');
  btn.disabled = true;
  try {
    const result = await staffCall('/api/staff/contact-email/send', {
      method: 'POST',
      body: {
        slotId: slot.id, roomId: room.id, bookingIds: [...A.emailSelectedIds],
        subject: $('#composeSubject').value, message: $('#composeBody').value,
      },
    });
    const sent = result.results.filter((r) => r.status === 'sent').length;
    const saved = result.results.filter((r) => r.status === 'saved').length;
    const queued = result.results.filter((r) => r.status === 'queued').length;
    setStaffData(result.data);
    A.composePreviewKey = null;
    $('#composePreviewInfo').textContent = `Processed ${result.results.length}: ${sent} sent, ${queued} queued, ${saved} saved for preview.`;
    toast(STAFF.data.mailReady ? `${sent} sent · ${queued} queued · ${result.results.length - sent - queued} failed` : `${saved} email previews saved. Connect Gmail to send them.`);
  } catch (err) {
    $('#composeError').textContent = err.message;
    $('#composeError').hidden = false;
  } finally {
    updateComposeButtonState();
  }
}

async function updateContactFromDesk(booking, email, phone, button) {
  if (!email.checkValidity()) { email.reportValidity(); return; }
  if (!phone.checkValidity()) { phone.reportValidity(); return; }
  button.disabled = true;
  try {
    const result = await staffCall(`/api/staff/bookings/${booking.id}/contact`, {
      method: 'POST', body: { email: email.value, phone: phone.value },
    });
    setStaffData(result.data);
    toast(result.ticketResent ? `Contact saved; a new QR ticket is being sent to ${email.value}.` : 'Booking contact details saved.');
  } catch (err) {
    toast(err.message, 'bad');
    button.disabled = false;
  }
}

function renderEmails() {
  const d = STAFF.data;
  const sender = d.mailMode === 'smtp' ? d.settings.mail.user : d.googleStatus && d.googleStatus.account ? d.googleStatus.account : 'the Google account that runs your connector';
  const left = d.mailQuota && typeof d.mailQuota.remaining === 'number' ? ` About ${d.mailQuota.remaining} more can go out today.` : '';
  $('#mailStatus').replaceChildren(d.mailReady
    ? h('p', { class: 'small muted', text: `Emails are sent from ${sender}.${left}` })
    : h('div', { class: 'setup-banner banner-info' }, h('p', null, h('strong', { text: 'Preview mode. ' }), 'Emails are saved here instead of being sent until you connect Google (Sheet + Gmail) in Settings.')));
  const KIND = { received: 'Booking received', ticket: 'QR ticket', rejected: 'Payment rejected', 'leader-alert': 'Players missing', 'start-reminder': 'Game starts soon', custom: 'Staff message', 'walkin-alert': 'Standby alert', test: 'Test' };
  renderMailActions();
  if (!d.emails.length) {
    $('#mailList').replaceChildren(h('p', { class: 'empty', text: 'No emails yet.' }));
    return;
  }
  $('#mailList').replaceChildren(...d.emails.map((m) => h('button', {
    type: 'button', class: `mail-item${A.mailId === m.id ? ' is-active' : ''}`,
    onclick: () => showEmail(m.id),
  },
  h('span', { class: 'top' }, h('span', { text: `${KIND[m.kind] || m.kind} · ${new Date(m.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` }),
    h('span', { class: `pill pill-${m.status}`, text: MAIL_STATUS[m.status] || m.status })),
  h('strong', { text: m.subject }),
  h('span', { class: 'small muted', text: m.status === 'failed' ? `To ${m.to} · ${m.error}` : `To ${m.to}` }))));
}

const MAIL_STATUS = { saved: 'Saved only', queued: 'Waiting to send', sent: 'Sent', failed: 'Failed' };

/** Status and a "Send now" button for the email being previewed. */
function renderMailActions() {
  const box = $('#mailActions');
  const m = STAFF.data.emails.find((e) => e.id === A.mailId);
  box.hidden = !m;
  if (!m) return;
  const parts = [h('span', { class: `pill pill-${m.status}`, text: MAIL_STATUS[m.status] || m.status })];
  if (m.error && m.status !== 'sent') parts.push(h('span', { class: 'small faint', text: m.error }));
  if (m.status !== 'sent' && STAFF.data.mailReady) {
    parts.push(h('button', {
      type: 'button', class: 'btn btn-small btn-primary', text: 'Send now',
      onclick: async (e) => {
        e.target.disabled = true;
        try {
          const r = await staffCall(`/api/staff/emails/${m.id}/send`, { method: 'POST', body: {} });
          setStaffData(r.data);
          toast(r.email.status === 'sent' ? `Sent to ${r.email.to}` : `Not sent yet: ${r.email.error}`, r.email.status === 'sent' ? null : 'bad');
        } catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
      },
    }));
  }
  box.replaceChildren(...parts);
}

/** Load the saved email into the sandboxed preview (no scripts run in it). */
async function showEmail(id) {
  A.mailId = id;
  renderEmails();
  $('#mailOpen').href = `/api/staff/emails/${id}`;
  $('#mailOpen').hidden = false;
  try {
    const res = await fetch(`/api/staff/emails/${id}`, { credentials: 'same-origin' });
    $('#mailFrame').srcdoc = res.ok ? await res.text() : '<p style="font-family:sans-serif;padding:16px">This email is no longer saved.</p>';
  } catch {
    $('#mailFrame').srcdoc = '<p style="font-family:sans-serif;padding:16px">Couldn\'t load the email. Check that the app is still running.</p>';
  }
}

/* --------------------------------------------------------------- settings */

const FIELDS = {
  sEventName: 'eventName', sHostName: 'hostName', sEventDate: 'eventDate', sEventEndDate: 'eventEndDate', sTimezone: 'timezone', sTagline: 'tagline', sDescription: 'description',
  sContact: 'contactInfo', sVenue: 'venue', sVenueAddress: 'venueAddress', sMapUrl: 'mapUrl', sCap: 'roomCapacity', sArrive: 'arriveBefore',
  sAlert: 'alertBefore', sCurrency: 'currency', sPrice: 'pricePerPlayer', sPayment: 'paymentInstructions', sPublicUrl: 'publicUrl',
};

function fillSettings() {
  const d = STAFF.data;
  if (!d) return;
  const s = d.settings;
  for (const [id, key] of Object.entries(FIELDS)) $(`#${id}`).value = s[key] == null ? '' : String(s[key]);
  $('#sFirst').value = s.schedule.firstStart;
  $('#sLast').value = s.schedule.lastStart;
  $('#sLength').value = String(s.schedule.length);
  $('#sEvery').value = String(s.schedule.every);
  $('#sOpen').checked = !!s.registrationOpen;
  $('#sMailUser').value = s.mail.user;
  $('#sMailPass').value = '';
  $('#sMailPass').placeholder = s.mail.passSet ? 'Saved. Type a new one to replace it.' : '';
  $('#sMailName').value = s.mail.fromName;
  $('#sMailHost').value = s.mail.host;
  $('#sMailPort').value = String(s.mail.port);
  $('#sSheetUrl').value = s.sheet.url;
  if (d.connectorFromEnv) {
    // on Render the link lives in the host's Environment settings, so this field stays empty on purpose
    $('#sSheetUrl').placeholder = 'Set in the host\'s Environment (GOOGLE_SCRIPT_URL)';
    $('#sheetUrlHint').textContent = 'Already connected through the GOOGLE_SCRIPT_URL setting on your host. Leave this empty; to change the link, edit it there.';
  }
  $('#priceHint').textContent = `A full team or private room pays ${money(s.currency, s.pricePerPlayer * s.roomCapacity)}.`;
  const local = /localhost|127\.0\.0\.1/.test(d.publicBase);
  $('#publicUrlHint').textContent = d.publicFromEnv
    ? `Set automatically by start-online: ${d.publicBase}. Ticket links and QR codes use it.`
    : local
      ? 'Ticket links in emails point to localhost, which only works on this computer. Start the app with start-online.bat, or put its public address here.'
      : 'Used for ticket links and QR codes in emails.';
  $('#roomEdits').replaceChildren(...d.rooms.map((r) => h('div', { class: 'room-edit', 'data-room': r.id },
    h('div', { class: 'field' }, h('label', { for: `rn-${r.id}`, text: 'Room name' }), h('input', { id: `rn-${r.id}`, 'data-k': 'name', maxlength: '60', required: true, value: r.name })),
    h('div', { class: 'field' }, h('label', { for: `rd-${r.id}`, text: 'Difficulty' }),
      (() => { const sel = h('select', { id: `rd-${r.id}`, 'data-k': 'difficulty' }, [1, 2, 3].map((n) => h('option', { value: n, text: `${n} of 3 padlocks` }))); sel.value = String(r.difficulty); return sel; })()),
    h('div', { class: 'field full' }, h('label', { for: `rt-${r.id}`, text: 'Short description' }),
      (() => { const ta = h('textarea', { id: `rt-${r.id}`, 'data-k': 'teaser', rows: '2', maxlength: '400', placeholder: 'One or two lines about the story. Leave empty to show "Story coming soon."' }); ta.value = r.teaser; return ta; })()))));
  renderImageSlots();
  fetch('/api/staff/google/script', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.text() : ''))
    .then((t) => { $('#scriptBox').textContent = t; })
    .catch(() => {});
  renderSheetStatus();
  renderGoogleStatus();
  renderStorage();
  A.settingsDirty = false;
}

/** Where the data lives, and how to run the app on another laptop or a cloud host. */
function renderStorage() {
  const d = STAFF.data;
  const st = d.storage;
  const panel = $('#storagePanel');
  const parts = [h('div', { class: 'panel-head' }, h('h2', { text: 'Where your data is stored' }),
    h('span', { class: `pill ${st.mode === 'google' ? 'pill-sent' : st.onCloudHost ? 'pill-failed' : 'pill-waiting'}`, text: st.mode === 'google' ? 'Google Drive' : st.onCloudHost ? 'Temporary' : 'This computer only' }))];
  if (st.mode === 'google') {
    parts.push(h('p', { class: 'small muted', text: `Bookings, receipts and pictures are in the "Escape Room App Data" folder of ${d.googleStatus && d.googleStatus.account ? d.googleStatus.account : 'the Google account that runs the connector'}. A copy of the data file is kept every hour in its Backups folder.` }));
    parts.push(h('p', { class: 'small', text: st.lastError ? `Not saved yet: ${st.lastError}. Retrying every 10 seconds.` : st.lastSavedAt ? `Last saved ${new Date(st.lastSavedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })}.` : 'Saved.' }));
    if (st.onCloudHost && !d.connectorFromEnv) {
      parts.push(h('p', { class: 'small strong', text: 'One more step on this host: add the two lines below as environment variables (Render › your service › Environment), or after a restart the app won\'t find its data.' }));
    }
  } else if (st.onCloudHost) {
    parts.push(h('p', { class: 'small strong', text: 'This host wipes its disk on every restart, so bookings made now will be lost. Connect Google above, then move the data to Google Drive.' }));
  } else {
    parts.push(h('p', { class: 'small muted', text: 'Right now everything is saved on this computer only. Move it to the event\'s Google Drive so any laptop, or a free cloud host, can run the app with the same data.' }));
  }
  if (st.mode !== 'google') {
    const ready = !!(d.settings.sheet.url || d.connectorFromEnv);
    parts.push(h('div', { class: 'contact-row' },
      h('button', {
        type: 'button', class: 'btn btn-primary', disabled: !ready, text: 'Move data to Google Drive',
        onclick: async (e) => {
          e.target.disabled = true;
          e.target.textContent = 'Moving…';
          try {
            setStaffData(await staffCall('/api/staff/storage/google', { method: 'POST', body: {} }));
            renderStorage();
            toast('Data is now stored in Google Drive.');
          } catch (err) {
            toast(err.message, 'bad');
            e.target.disabled = false;
            e.target.textContent = 'Move data to Google Drive';
          }
        },
      }),
      ready ? null : h('span', { class: 'small faint', text: 'Connect Google first.' })));
  }
  if (st.config) {
    const lines = `GOOGLE_SCRIPT_URL=${st.config.GOOGLE_SCRIPT_URL}\nGOOGLE_SECRET=${st.config.GOOGLE_SECRET}`;
    parts.push(h('div', { class: 'stack-sm' },
      h('p', { class: 'small strong', text: st.mode === 'google' ? 'Run the app on another laptop, or on a cloud host' : 'For later: running the app elsewhere' }),
      h('p', { class: 'small muted', text: 'Another laptop: save these two lines in a file named config.env inside its escape-room-booking folder, then start the app there. Cloud host: add them as environment variables. Keep them private: they unlock the bookings. Run only one copy at a time.' }),
      h('pre', { class: 'code-block', text: lines }),
      h('div', null, h('button', { type: 'button', class: 'btn btn-small', text: 'Copy these lines', onclick: async () => toast((await copyText(lines)) ? 'Copied' : 'Select the lines and copy them') }))));
  }
  panel.replaceChildren(...parts);
}

function renderImageSlots() {
  const d = STAFF.data;
  const slots = [{ target: 'poster', label: 'Event poster (cover)', src: d.settings.poster ? `/media/${d.settings.poster}` : null, ph: null }]
    .concat(d.rooms.map((r) => ({ target: r.id, label: r.name, src: r.image, ph: r })));
  $('#imageSlots').replaceChildren(...slots.map((sl) => {
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'sr-only' });
    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return;
      try {
        const blob = await shrinkImage(f, 1600);
        setStaffData(await staffCall('/api/staff/images', { method: 'POST', body: { target: sl.target, image: { name: f.name, data: await blobToBase64(blob) } } }));
        renderImageSlots();
        toast('Picture updated');
      } catch (err) { toast(err.message, 'bad'); }
    });
    const preview = sl.src ? h('img', { src: sl.src, alt: '' }) : roomPlaceholder();
    return h('div', { class: 'img-slot' }, preview,
      h('div', { class: 'stack-sm' }, h('strong', { text: sl.label }),
        h('div', { class: 'contact-row' },
          h('label', { class: 'btn btn-small' }, input, sl.src ? 'Replace' : 'Upload'),
          sl.src ? h('button', {
            type: 'button', class: 'btn btn-small btn-ghost', text: 'Remove',
            onclick: async () => { try { setStaffData(await staffCall('/api/staff/images', { method: 'POST', body: { target: sl.target, remove: true } })); renderImageSlots(); } catch (err) { toast(err.message, 'bad'); } },
          }) : null)));
  }));
}

function renderSheetStatus() {
  const d = STAFF.data;
  const st = d.sheetStatus;
  const box = $('#sheetStatus');
  const label = h('span', { class: 'small strong', text: 'Google Sheet:' });
  if (!d.settings.sheet.url && !d.connectorFromEnv) box.replaceChildren(label, h('span', { class: 'pill pill-waiting', text: 'Not connected' }));
  else if (!st) box.replaceChildren(label, h('span', { class: 'pill pill-waiting', text: 'Not synced yet' }));
  else box.replaceChildren(label, h('span', { class: `pill ${st.ok ? 'pill-sent' : 'pill-failed'}`, text: st.ok ? `Synced ${plural(st.rows, 'row')}` : 'Sync failed' }), h('span', { class: 'faint', text: st.ok ? new Date(st.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : st.error }));
}

async function saveSettings(e) {
  e.preventDefault();
  const err = $('#settingsError');
  err.hidden = true;
  for (const el of $$('input, select, textarea', e.target)) if (!el.checkValidity()) { el.reportValidity(); return; }
  const body = {};
  for (const [id, key] of Object.entries(FIELDS)) body[key] = $(`#${id}`).value;
  body.registrationOpen = $('#sOpen').checked;
  body.schedule = { firstStart: $('#sFirst').value, lastStart: $('#sLast').value, length: Number($('#sLength').value), every: Number($('#sEvery').value) };
  body.mail = { user: $('#sMailUser').value, pass: $('#sMailPass').value, fromName: $('#sMailName').value, host: $('#sMailHost').value, port: Number($('#sMailPort').value) };
  body.sheet = { url: $('#sSheetUrl').value };
  body.rooms = $$('.room-edit').map((el) => ({
    id: el.dataset.room, name: $('[data-k="name"]', el).value, difficulty: Number($('[data-k="difficulty"]', el).value), teaser: $('[data-k="teaser"]', el).value,
  }));
  $('#saveSettings').disabled = true;
  try {
    setStaffData(await staffCall('/api/staff/settings', { method: 'PUT', body }));
    fillSettings();
    toast('Settings saved. The booking page is updated.');
  } catch (e2) {
    err.textContent = e2.message;
    err.hidden = false;
  } finally {
    $('#saveSettings').disabled = false;
  }
}

async function sendTest(e) {
  e.preventDefault();
  try {
    setStaffData((await staffCall('/api/staff/test-email', { method: 'POST', body: { to: $('#testTo').value } })).data);
    toast('Test email sent. Check the inbox.');
  } catch (err) { toast(err.message, 'bad'); }
}

async function changePassword(e) {
  e.preventDefault();
  const err = $('#passwordError');
  err.hidden = true;
  for (const el of $$('input', e.target)) if (!el.checkValidity()) { el.reportValidity(); return; }
  try {
    await staffCall('/api/staff/password', { method: 'POST', body: { current: $('#pCurrent').value, next: $('#pNext').value } });
    e.target.reset();
    STAFF.data.passwordFileExists = false;
    renderAll();
    toast('Password changed. Tell the rest of the staff.');
  } catch (e2) {
    err.textContent = e2.message;
    err.hidden = false;
  }
}

/** Settings › Clear all bookings: tap once to arm (it says what will go), tap again within 5 seconds to clear. */
function bindClearBookings() {
  const btn = $('#clearBtn');
  let armed = null;
  const disarm = () => { clearTimeout(armed); armed = null; btn.textContent = 'Clear all bookings'; btn.classList.remove('is-armed'); };
  btn.addEventListener('click', async () => {
    const d = STAFF.data;
    if (!d.bookings.length && !d.walkins.length && !d.gameCount) { toast('There are no bookings to clear.'); return; }
    if (!armed) {
      btn.textContent = `Tap again to delete ${plural(d.bookings.length, 'booking')}, ${plural(d.walkins.length, 'walk-in')} and ${plural(d.gameCount || 0, 'game result')}`;
      btn.classList.add('is-armed');
      armed = setTimeout(disarm, 5000);
      return;
    }
    disarm();
    btn.disabled = true;
    try {
      const r = await staffCall('/api/staff/clear-bookings', { method: 'POST', body: { confirm: 'clear all bookings' } });
      setStaffData(r.data);
      toast(`Cleared ${plural(r.cleared.bookings, 'booking')}, ${plural(r.cleared.walkins, 'walk-in')} and ${plural(r.cleared.games, 'game result')}. No emails were sent.`);
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      btn.disabled = false;
    }
  });
}
