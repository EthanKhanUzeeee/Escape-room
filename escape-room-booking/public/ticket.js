'use strict';
/* Ticket page: QR when approved, status otherwise, plus who's in the room. */

const token = location.pathname.split('/')[2];
let T = null;
let receipt;
let additionReceipt;

init();

async function init() {
  receipt = attachReceiptPicker($('#drop'), showReError);
  additionReceipt = attachReceiptPicker($('#additionDrop'), showAdditionError);
  $('#shareBtn').addEventListener('click', share);
  $('#copyBtn').addEventListener('click', async () => {
    const ok = await copyText(location.href);
    toast(ok ? 'Link copied. Send it to your group.' : 'Copy the link from the address bar.');
  });
  $('#reupload').addEventListener('submit', onReupload);
  $('#contactForm').addEventListener('submit', onContactUpdate);
  $('#requestPlayerCode').addEventListener('click', requestPlayerCode);
  $('#addPlayersForm').addEventListener('submit', submitPlayerRequest);
  for (const id of ['newPlayer1', 'newPlayer2', 'newPlayer3', 'newPlayer4', 'newPlayer5']) {
    $(`#${id}`).addEventListener('input', updateAdditionEstimate);
  }
  await load();
  checkStaff();
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
}

/* --------------------------------------------------- staff check-in here */

/** Signed-in staff who open a ticket link (say, scanned with the phone's camera app) can check the group in right here. */
async function checkStaff() {
  try {
    const d = await api('/api/staff/data');
    STAFF.onData = () => { renderStaffPanel(); load(); };
    STAFF.data = d;
    renderStaffPanel();
  } catch {
    // not signed in as staff: the page stays a normal ticket
  }
}

function renderStaffPanel() {
  const panel = $('#staffPanel');
  const b = STAFF.data && STAFF.data.bookings.find((x) => x.token === token);
  panel.hidden = !b;
  if (!b) return;
  panel.replaceChildren(
    h('div', { class: 'panel-head' }, h('p', { class: 'eyebrow', text: 'Staff check-in' }), h('a', { class: 'small', href: '/staff/scan', text: 'Open scanner' })),
    verdictFor(b),
    checkinCard(b, { showWhen: true }));
}

async function load() {
  try {
    T = await api(`/api/ticket/${encodeURIComponent(token)}`);
    try { localStorage.setItem('escape-room:booking', JSON.stringify({ token, code: T.code })); } catch { /* private mode */ }
    render();
  } catch (err) {
    $('#ticket').hidden = true;
    $('#loadError').hidden = false;
    $('#loadError').textContent = err.message;
  }
}

function render() {
  const e = T.event;
  document.title = `${T.room ? T.room.name : 'Ticket'} · ${T.label}`;
  $('#brandName').textContent = e.hostName;
  $('#loadError').hidden = true;
  $('#ticket').hidden = false;
  $('#tEvent').textContent = e.eventName;
  $('#tRoom').textContent = T.room ? T.room.name : 'Room to be confirmed';
  $('#tLocks').replaceChildren(T.room ? locks(T.room.difficulty) : '');
  // the room's colour and artwork in the ticket header
  const story = T.room ? roomStory(T.room, Number(String(T.room.id).replace(/\D/g, '')) - 1 || 0) : null;
  $('#ticket').className = story ? `ticket tone-${story.tone}` : 'ticket';
  $('#tGenre').textContent = story && story.genre ? `${story.genre} · ${levelName(T.room.difficulty)}` : '';
  $('#tGenre').hidden = !(story && story.genre);
  const when = [e.eventDate ? dateLong(e.eventDate) : 'Date to be announced'];
  if (T.slot) when.push(slotRange(T.slot.start, T.slot.end));
  $('#tWhen').textContent = when.join(' · ');
  $('#tType').textContent = `${TYPE_INFO[T.type].label} · ${plural(T.players.length, 'player')}`;
  $('#tTeam').textContent = T.label;

  $('#tApproved').hidden = T.payment !== 'approved';
  $('#tPending').hidden = T.payment !== 'pending';
  $('#tRejected').hidden = T.payment !== 'rejected';
  if (T.payment === 'approved') {
    const src = `/t/${encodeURIComponent(token)}/qr.svg`;
    if ($('#tQr').getAttribute('src') !== src) $('#tQr').src = src;
    $('#tCode').textContent = T.code;
  }
  $('#tReason').hidden = !T.rejectReason;
  $('#tReason').textContent = T.rejectReason ? `From the organizers: ${T.rejectReason}` : '';
  $('#tActions').hidden = T.payment === 'rejected';

  $('#tPlayers').replaceChildren(...T.players.map((p, i) => h('li', { class: p.checkedIn ? 'is-in' : '' },
    h('span', { text: `${p.name}${i === 0 ? ' (leader)' : ''}` }),
    h('span', { class: p.checkedIn ? 'pill pill-approved' : 'small faint', text: p.checkedIn ? 'Checked in' : 'Not checked in' }))));

  renderRoommates();

  const rows = [
    ['Booking code', T.code],
    ['Venue', [e.venue, e.venueAddress].filter(Boolean).join(', ')],
    ['Amount', money(e.currency, T.amount)],
    ['Reference no.', T.referenceNo],
  ];
  $('#tDetails').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { class: k === 'Booking code' ? 'mono' : null, text: v })]));
  renderPlayerRequests();
  if (document.activeElement !== $('#contactEmail')) $('#contactEmail').value = T.email || '';
  if (document.activeElement !== $('#contactPhone')) $('#contactPhone').value = T.phone || '';
  const map = $('#tMap');
  map.hidden = !/^https:\/\//i.test(e.mapUrl || '');
  if (!map.hidden) map.href = e.mapUrl;
  $('#tArrive').textContent = T.slot ? `Arrive by ${timeLabel(addMinutes(T.slot.start, -e.arriveBefore))} for check-in and the briefing.` : 'Arrive 15 minutes early for check-in.';
  $('#tContact').textContent = e.contactInfo ? `Questions? ${e.contactInfo}` : '';
}

function renderPlayerRequests() {
  const section = $('#addPlayersSection');
  const eligible = T.payment === 'approved' && ['group', 'private'].includes(T.type) && !T.players.some((p) => p.checkedIn) && T.players.length < 6;
  section.hidden = !eligible;
  if (!eligible) return;
  const pending = T.playerRequests.find((r) => r.status === 'pending');
  const remaining = 6 - T.players.length;
  const privateRoom = T.type === 'private';
  $('#addPlayersInfo').textContent = privateRoom
    ? `Request up to ${remaining} more player(s) from the six already-paid private-room places. No additional payment is due; organizers will review the request.`
    : `Request up to ${remaining} more player(s). Each added player costs ${money(T.event.currency, T.event.pricePerPlayer)}.`;
  $('#requestPlayerCode').hidden = !!pending;
  $('#addPlayersForm').hidden = !!pending;
  $('#playerCodeSent').hidden = true;
  $('#additionPaymentFields').hidden = privateRoom;
  for (const id of ['newPlayer1', 'newPlayer2', 'newPlayer3', 'newPlayer4', 'newPlayer5']) {
    const n = Number(id.slice(-1));
    const input = $(`#${id}`);
    input.parentElement.hidden = n > remaining;
    if (n > remaining) input.value = '';
    input.required = n === 1;
  }
  updateAdditionEstimate();
  $('#playerRequestStatus').replaceChildren(...T.playerRequests.map((r) => h('p', {
    class: `note-box${r.status === 'rejected' ? ' is-rejected' : ''}`,
    text: r.status === 'pending'
      ? `Request pending review: ${r.players.join(', ')} · ${money(T.event.currency, r.amount)}`
      : r.status === 'approved'
        ? `Approved: ${r.players.join(', ')}`
        : `Not approved: ${r.players.join(', ')}${r.rejectReason ? ` · ${r.rejectReason}` : ''}`,
  })));
}

function updateAdditionEstimate() {
  if (!T || T.type === 'private') return;
  const count = ['newPlayer1', 'newPlayer2', 'newPlayer3', 'newPlayer4', 'newPlayer5']
    .filter((id) => $(`#${id}`) && !$(`#${id}`).parentElement.hidden && $(`#${id}`).value.trim()).length;
  const estimate = count * Number(T.event.pricePerPlayer || 0);
  $('#addPlayersInfo').textContent = `Each added player costs ${money(T.event.currency, T.event.pricePerPlayer)}. Estimated additional payment: ${money(T.event.currency, estimate)}. Only newly added players are charged.`;
}

async function requestPlayerCode() {
  $('#addPlayersError').hidden = true;
  const button = $('#requestPlayerCode');
  button.disabled = true;
  try {
    const result = await api(`/api/ticket/${encodeURIComponent(token)}/players/code`, { method: 'POST', body: {} });
    $('#playerCodeSent').textContent = `Code sent to ${result.emailHint}. It expires in 10 minutes.`;
    $('#playerCodeSent').hidden = false;
    $('#addPlayersForm').hidden = false;
    $('#playerCode').focus();
  } catch (err) {
    showAdditionError(err.message);
  } finally {
    button.disabled = false;
  }
}

async function submitPlayerRequest(e) {
  e.preventDefault();
  showAdditionError('');
  const names = ['newPlayer1', 'newPlayer2', 'newPlayer3', 'newPlayer4', 'newPlayer5'].map((id) => $(`#${id}`).value.trim()).filter(Boolean);
  if (!names.length) return showAdditionError('Enter at least one new player name.');
  const body = { code: $('#playerCode').value, players: names };
  if (T.type !== 'private') {
    if (!additionReceipt.value) return showAdditionError('Upload the payment receipt.');
    body.referenceNo = $('#additionRef').value;
    body.receipt = { name: additionReceipt.value.name, data: additionReceipt.value.data };
  }
  const button = $('#addPlayersSubmit');
  button.disabled = true;
  try {
    await api(`/api/ticket/${encodeURIComponent(token)}/players`, { method: 'POST', body });
    additionReceipt.reset();
    $('#addPlayersForm').reset();
    await load();
    toast('Additional-player request sent for review.');
  } catch (err) {
    showAdditionError(err.message);
  } finally {
    button.disabled = false;
  }
}

function showAdditionError(msg) {
  $('#addPlayersError').textContent = msg;
  $('#addPlayersError').hidden = !msg;
}

async function onContactUpdate(e) {
  e.preventDefault();
  $('#contactError').hidden = true;
  $('#contactSaved').hidden = true;
  const form = $('#contactForm');
  if (!form.reportValidity()) return;
  const button = $('#contactSave');
  button.disabled = true;
  try {
    const result = await api(`/api/ticket/${encodeURIComponent(token)}/contact`, {
      method: 'POST',
      body: { email: $('#contactEmail').value, phone: $('#contactPhone').value },
    });
    T = result.ticket;
    render();
    $('#contactSaved').textContent = result.ticketResent
      ? 'Contact details saved. A new QR ticket is being sent to this email.'
      : 'Contact details saved. Future booking messages will use this email and number.';
    $('#contactSaved').hidden = false;
  } catch (err) {
    $('#contactError').textContent = err.message;
    $('#contactError').hidden = false;
  } finally {
    button.disabled = false;
  }
}

function renderRoommates() {
  const box = $('#tRoommates');
  if (T.type !== 'group') {
    box.replaceChildren(h('p', { class: 'muted', text: T.type === 'private' ? 'Nobody else. You booked the whole room.' : 'Just your team. You have the whole room.' }));
    return;
  }
  const items = T.roommates.map((m) => h('li', null,
    h('div', null, h('strong', { text: m.label }), h('span', { class: 'small faint', text: ` · ${plural(m.size, 'player')}` })),
    m.contact ? contactNode(m.contact) : h('span', { class: 'small faint', text: 'No contact shared' })));
  const parts = [];
  if (items.length) parts.push(h('ul', { class: 'mate-list' }, items));
  else parts.push(h('p', { class: 'muted', text: 'No one else has booked your room yet.' }));
  if (T.spotsOpen > 0) parts.push(h('p', { class: 'small faint', text: `${plural(T.spotsOpen, 'spot')} still open. More players may join.` }));
  parts.push(h('p', { class: 'small muted', text: T.myContact ? 'You shared your contact with your roommates.' : "You'll meet everyone at the briefing." }));
  box.replaceChildren(...parts);
}

function addMinutes(hhmm, delta) {
  const [h1, m1] = hhmm.split(':').map(Number);
  const t = h1 * 60 + m1 + delta;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

async function share() {
  const data = { title: `${T.event.eventName} ticket`, text: `Our escape room ticket for ${T.room ? T.room.name : 'the event'}`, url: location.href };
  if (navigator.share) {
    try { await navigator.share(data); return; } catch (err) { if (err && err.name === 'AbortError') return; }
  }
  const ok = await copyText(location.href);
  toast(ok ? 'Link copied. Send it to your group.' : 'Copy the link from the address bar.');
}

function showReError(msg) {
  $('#reError').textContent = msg;
  $('#reError').hidden = !msg;
}

async function onReupload(e) {
  e.preventDefault();
  showReError('');
  if (!receipt.value) { showReError('Upload the new receipt first.'); return; }
  if (!$('#refNo').checkValidity()) { $('#refNo').reportValidity(); return; }
  const btn = $('#reSubmit');
  btn.disabled = true;
  try {
    const r = await api(`/api/ticket/${encodeURIComponent(token)}/receipt`, { method: 'POST', body: { referenceNo: $('#refNo').value, receipt: { name: receipt.value.name, data: receipt.value.data } } });
    T = r.ticket;
    receipt.reset();
    render();
    toast('New receipt sent. We’ll check it soon.');
  } catch (err) {
    showReError(err.message);
  } finally {
    btn.disabled = false;
  }
}
