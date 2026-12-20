/* EV-Assistent – läuft komplett im Browser, Daten bleiben am Gerät (localStorage).
   Klientinnen/Klienten nur mit Kennungen (K01, K02 …), keine Klarnamen. */
'use strict';

// ---------- Datenhaltung ----------
const KEY = 'ev-assistent-data-v1';
const DEFAULTS = () => ({
  version: 1,
  clients: [],
  tasks: [],
  visits: [],
  log: [],
  settings: { calendarName: 'ERWACHSENEN-VERTRETUNG', reminderTime: '09:00', contactDays: 30, kmRate: 0.50, lastBackup: null }
});
let S = load();
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS();
    const d = JSON.parse(raw);
    const def = DEFAULTS();
    return { ...def, ...d, settings: { ...def.settings, ...(d.settings || {}) } };
  } catch (e) { console.error(e); return DEFAULTS(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Hilfsfunktionen ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt = s => s ? parseISO(s).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const fmtShort = s => s ? parseISO(s).toLocaleDateString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';
const daysUntil = s => Math.round((parseISO(s) - parseISO(todayISO())) / 86400000);
const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return toISO(d); };
function addMonths(s, n) {
  const d = parseISO(s); const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last)); return toISO(d);
}
const REPEAT = {
  none: { label: 'einmalig' },
  weekly: { label: 'wöchentlich', next: s => addDays(s, 7), rrule: 'FREQ=WEEKLY' },
  monthly: { label: 'monatlich', next: s => addMonths(s, 1), rrule: 'FREQ=MONTHLY' },
  quarterly: { label: 'vierteljährlich', next: s => addMonths(s, 3), rrule: 'FREQ=MONTHLY;INTERVAL=3' },
  halfyear: { label: 'halbjährlich', next: s => addMonths(s, 6), rrule: 'FREQ=MONTHLY;INTERVAL=6' },
  yearly: { label: 'jährlich', next: s => addMonths(s, 12), rrule: 'FREQ=YEARLY' },
  triennial: { label: 'alle 3 Jahre', next: s => addMonths(s, 36), rrule: 'FREQ=YEARLY;INTERVAL=3' }
};
const CATS = ['Besuch', 'Gesundheit', 'Finanzen', 'Behörde/Antrag', 'Gericht', 'Wohnen/Einrichtung', 'Verein', 'Sonstiges'];

// Fristen-Bausteine aus der bisherigen EV-Arbeit
const TEMPLATES = [
  { title: 'Persönlicher Kontakt / Besuch', category: 'Besuch', repeat: 'monthly', leadDays: 3, note: 'Gesetzlich mindestens einmal im Monat persönlicher Kontakt (§ 247 ABGB).' },
  { title: 'Rezeptgebührenbefreiung verlängern', category: 'Gesundheit', repeat: 'yearly', leadDays: 30, note: 'Antrag bei der ÖGK, Medikamentenliste beilegen. Befreiung gilt meist für ein Jahr.' },
  { title: 'Lebenssituationsbericht ans Gericht', category: 'Gericht', repeat: 'yearly', leadDays: 30, note: 'Berichtszeitraum beachten (z. B. ab 01.08. bzw. 01.06.).' },
  { title: 'Rechnungslegung / Vermögensübersicht', category: 'Gericht', repeat: 'yearly', leadDays: 30, note: '' },
  { title: 'Kontoauszüge prüfen', category: 'Finanzen', repeat: 'monthly', leadDays: 2, note: '' },
  { title: 'Taschengeld überweisen / prüfen', category: 'Finanzen', repeat: 'monthly', leadDays: 2, note: '' },
  { title: 'Honorarnote an die ÖGK', category: 'Finanzen', repeat: 'none', leadDays: 5, note: '' },
  { title: 'Familienbeihilfe – Weitergewährung prüfen', category: 'Behörde/Antrag', repeat: 'yearly', leadDays: 30, note: '' },
  { title: 'Befreiung ORF-Beitrag verlängern', category: 'Behörde/Antrag', repeat: 'none', leadDays: 45, note: 'Ablaufdatum laut Bescheid eintragen.' },
  { title: 'Pflegegeld – Bescheid / Erhöhung prüfen', category: 'Behörde/Antrag', repeat: 'none', leadDays: 14, note: '' },
  { title: 'Gerichtliche EV – Erneuerung (3 Jahre)', category: 'Gericht', repeat: 'none', leadDays: 90, note: 'Gerichtliche Erwachsenenvertretung endet nach 3 Jahren, wenn sie nicht erneuert wird.' },
  { title: 'Ausweis / e-card / Behindertenpass prüfen', category: 'Behörde/Antrag', repeat: 'none', leadDays: 60, note: '' }
];

const clientById = id => S.clients.find(c => c.id === id);
const clientCode = id => (clientById(id) || {}).code || 'Allgemein';
const openTasks = () => S.tasks.filter(t => !t.done).sort((a, b) => a.due.localeCompare(b.due));
function lastContact(clientId) {
  const v = S.visits.filter(v => v.clientId === clientId).map(v => v.date).sort().pop();
  const l = S.log.filter(l => l.clientId === clientId && /Besuch|Kontakt/.test(l.type)).map(l => l.date).sort().pop();
  return [v, l].filter(Boolean).sort().pop() || null;
}
function dueBadge(t) {
  const d = daysUntil(t.due);
  if (d < 0) return `<span class="badge bad">${-d} T überfällig</span>`;
  if (d === 0) return `<span class="badge bad">heute</span>`;
  if (d <= t.leadDays || d <= 7) return `<span class="badge warn">in ${d} T</span>`;
  return `<span class="badge">${fmt(t.due)}</span>`;
}
// Normierung der Kennung: k1 -> K01
function normCode(s) {
  s = String(s || '').trim().toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^K?(\d{1,3})$/);
  return m ? 'K' + m[1].padStart(2, '0') : s;
}

// ---------- UI-Hilfen ----------
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 2600);
}
function openSheet(html, onMount) {
  $('#sheetBody').innerHTML = html; $('#sheet').hidden = false;
  if (onMount) onMount($('#sheetBody'));
}
function closeSheet() { $('#sheet').hidden = true; $('#sheetBody').innerHTML = ''; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

async function copyText(text, msg = 'In die Zwischenablage kopiert') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta);
    ta.select(); document.execCommand('copy'); ta.remove(); toast(msg);
  }
}
function downloadFile(name, content, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function shareOrDownload(name, content, type) {
  const file = new File([content], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadFile(name, content, type);
}
const clientOptions = (sel, withNone = true) =>
  (withNone ? `<option value="">– allgemein / kein Klient –</option>` : '') +
  S.clients.filter(c => c.status !== 'abgeschlossen' || c.id === sel)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.code)}${c.label ? ' – ' + esc(c.label) : ''}</option>`).join('');

// ---------- Kalender (.ics) ----------
function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m); }
function icsFold(line) {
  const out = []; let s = line;
  while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); }
  out.push(s); return out.join('\r\n');
}
function icsStamp(d = new Date()) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
function taskToVevent(t) {
  const time = (t.time || S.settings.reminderTime || '09:00').replace(':', '');
  const start = t.due.replace(/-/g, '') + 'T' + time + '00';
  const [h, m] = (t.time || S.settings.reminderTime || '09:00').split(':').map(Number);
  const endD = new Date(2000, 0, 1, h, m + 30);
  const endDate = (endD.getDate() > 1 ? addDays(t.due, 1) : t.due).replace(/-/g, '');
  const end = endDate + 'T' + pad(endD.getHours()) + pad(endD.getMinutes()) + '00';
  const code = t.clientId ? clientCode(t.clientId) : 'EV';
  const lines = [
    'BEGIN:VEVENT',
    `UID:${t.id}@ev-assistent`,
    `DTSTAMP:${icsStamp()}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${icsEscape(code + ': ' + t.title)}`,
    `DESCRIPTION:${icsEscape((t.note ? t.note + '\n\n' : '') + 'Kategorie: ' + t.category + '\nAus dem EV-Assistenten')}`,
    `CATEGORIES:${icsEscape(S.settings.calendarName)}`
  ];
  if (t.repeat && REPEAT[t.repeat] && REPEAT[t.repeat].rrule) lines.push('RRULE:' + REPEAT[t.repeat].rrule);
  if (t.leadDays > 0) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(code + ': ' + t.title)}`, `TRIGGER:-P${t.leadDays}D`, 'END:VALARM');
  lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(code + ': ' + t.title)}`, 'TRIGGER:PT0M', 'END:VALARM');
  lines.push('END:VEVENT');
  return lines;
}
function buildIcs(tasks) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EV-Assistent//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(S.settings.calendarName)}`];
  tasks.forEach(t => lines.push(...taskToVevent(t)));
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
async function exportToCalendar(tasks) {
  if (!tasks.length) { toast('Keine Fristen ausgewählt'); return; }
  const name = tasks.length === 1 ? `${(tasks[0].clientId ? clientCode(tasks[0].clientId) : 'EV')}-${tasks[0].due}.ics` : `EV-Fristen-${todayISO()}.ics`;
  const ics = buildIcs(tasks);
  tasks.forEach(t => t.calExported = todayISO()); save();
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) {
    // iOS: .ics direkt öffnen -> Kalender-Dialog "Hinzufügen"
    const url = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    window.location.href = url;
  } else {
    downloadFile(name, ics, 'text/calendar');
  }
  toast(`Kalender „${S.settings.calendarName}“ beim Hinzufügen auswählen`);
  setTimeout(render, 300);
}

// ---------- Routing ----------
const routes = [
  [/^#\/?$/, viewHome, 'home'],
  [/^#\/klienten$/, viewClients, 'klienten'],
  [/^#\/klient\/([\w-]+)$/, viewClient, 'klienten'],
  [/^#\/notiz(?:\/([\w-]+))?$/, viewNote, 'notiz'],
  [/^#\/besuch\/([\w-]+)$/, viewVisit, 'klienten'],
  [/^#\/fristen$/, viewTasks, 'fristen'],
  [/^#\/mehr$/, viewMore, 'mehr'],
  [/^#\/fahrten$/, viewTrips, 'mehr']
];
function render() {
  const h = location.hash || '#/';
  for (const [re, fn, tab] of routes) {
    const m = h.match(re);
    if (m) {
      document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
      $('#backBtn').hidden = !/^#\/(klient|besuch|fahrten)/.test(h);
      fn(...m.slice(1));
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
$('#backBtn').addEventListener('click', () => history.length > 1 ? history.back() : (location.hash = '#/'));
const setTitle = t => { $('#title').textContent = t; document.title = t + ' · EV-Assistent'; };
const V = html => { $('#view').innerHTML = html; };

// ---------- Ansicht: Übersicht ----------
function taskRow(t, showClient = true) {
  const c = t.clientId ? clientById(t.clientId) : null;
  return `<div class="row">
    <button class="check" data-done="${t.id}" aria-label="Erledigt">✓</button>
    <div class="grow" data-edit-task="${t.id}" style="cursor:pointer">
      <div class="t">${showClient ? `<span class="muted">${esc(c ? c.code : 'Allg.')}</span> · ` : ''}${esc(t.title)}</div>
      <div class="s">${fmtShort(t.due)}${t.repeat !== 'none' ? ' · ' + REPEAT[t.repeat].label : ''}${t.calExported ? ' · 📅' : ''}</div>
    </div>
    ${dueBadge(t)}
  </div>`;
}
function bindTaskRows(root = document) {
  root.querySelectorAll('[data-done]').forEach(b => b.onclick = e => { e.stopPropagation(); completeTask(b.dataset.done); });
  root.querySelectorAll('[data-edit-task]').forEach(b => b.onclick = () => taskForm(S.tasks.find(t => t.id === b.dataset.editTask)));
}
function viewHome() {
  setTitle('Übersicht');
  const open = openTasks();
  const today = todayISO();
  const overdue = open.filter(t => t.due < today);
  const week = open.filter(t => t.due >= today && daysUntil(t.due) <= 7);
  const soon = open.filter(t => daysUntil(t.due) > 7 && (daysUntil(t.due) <= 30 || daysUntil(t.due) <= t.leadDays));
  const active = S.clients.filter(c => c.status !== 'abgeschlossen');
  const contactDue = active.filter(c => { const l = lastContact(c.id); return !l || daysUntil(l) < -S.settings.contactDays; });
  const backupOld = !S.settings.lastBackup || daysUntil(S.settings.lastBackup) < -30;

  let html = '';
  if (!S.clients.length) {
    html += `<div class="card"><b>Willkommen!</b><p class="small">Lege zuerst deine Klientinnen und Klienten mit Kennung an (K01, K02 …). Keine Klarnamen – die Zuordnung bleibt in deiner Schlüsseldatei.</p>
      <div class="btns"><button class="btn primary" id="quickSetup">K01, K02, K04, K05 anlegen</button><a class="btn" href="#/klienten">Selbst anlegen</a></div></div>`;
  }
  html += `<div class="kpis">
    <a class="kpi ${overdue.length ? 'bad' : 'ok'}" href="#/fristen"><b>${overdue.length}</b><span>überfällig</span></a>
    <a class="kpi ${week.length ? 'warn' : 'ok'}" href="#/fristen"><b>${week.length}</b><span>nächste 7 Tage</span></a>
    <a class="kpi ${contactDue.length ? 'warn' : 'ok'}" href="#/klienten"><b>${contactDue.length}</b><span>Kontakt fällig</span></a>
  </div>`;
  if (backupOld && S.clients.length) html += `<div class="warnbox">Letzte Sicherung: ${S.settings.lastBackup ? fmt(S.settings.lastBackup) : 'noch nie'}. <a href="#/mehr">Jetzt sichern</a> – die Daten liegen nur auf diesem Gerät.</div>`;
  const sec = (title, list) => `<h2>${title}</h2><div class="list">${list.length ? list.map(t => taskRow(t)).join('') : '<div class="empty">Nichts offen 👍</div>'}</div>`;
  if (overdue.length) html += sec('Überfällig', overdue);
  html += sec('Diese Woche', week);
  html += sec('Demnächst', soon);
  if (contactDue.length) {
    html += `<h2>Persönlicher Kontakt fällig</h2><div class="list">${contactDue.map(c => {
      const l = lastContact(c.id);
      return `<a class="row" href="#/klient/${c.id}"><span class="code">${esc(c.code)}</span><div class="grow"><div class="t">${esc(c.label || '')}</div><div class="s">${l ? 'Letzter Kontakt ' + fmt(l) + ` (vor ${-daysUntil(l)} T)` : 'Noch kein Kontakt erfasst'}</div></div><span class="chev">›</span></a>`;
    }).join('')}</div>`;
  }
  const recent = [...S.visits].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  if (recent.length) html += `<h2>Letzte Besuchsnotizen</h2><div class="list">${recent.map(visitRow).join('')}</div>`;
  V(html);
  bindTaskRows();
  const qs = $('#quickSetup');
  if (qs) qs.onclick = () => {
    [['K01', 'Pflegeheim'], ['K02', ''], ['K04', ''], ['K05', 'PBZ Mauer']].forEach(([code, label]) =>
      S.clients.push({ id: uid(), code, label, place: label, status: 'aktiv', notes: '', contacts: [], createdAt: todayISO() }));
    save(); toast('Klienten angelegt'); render();
  };
}
function visitRow(v) {
  return `<a class="row" href="#/besuch/${v.id}"><span class="code">${esc(clientCode(v.clientId))}</span><div class="grow"><div class="t">Besuch ${fmt(v.date)}</div><div class="s">${esc((v.note || Object.values(v.topics || {}).filter(Boolean).join(' · ')).slice(0, 90))}</div></div>${v.copiedAt ? '<span class="badge ok">kopiert</span>' : '<span class="badge grey">offen</span>'}</a>`;
}

// ---------- Ansicht: Klientenliste ----------
function viewClients() {
  setTitle('Klienten');
  const act = S.clients.filter(c => c.status !== 'abgeschlossen').sort((a, b) => a.code.localeCompare(b.code));
  const closed = S.clients.filter(c => c.status === 'abgeschlossen').sort((a, b) => a.code.localeCompare(b.code));
  const card = c => {
    const ot = S.tasks.filter(t => t.clientId === c.id && !t.done).sort((a, b) => a.due.localeCompare(b.due));
    const l = lastContact(c.id);
    const lc = l ? -daysUntil(l) : null;
    return `<a class="card ccard" href="#/klient/${c.id}">
      <div class="head"><span class="code">${esc(c.code)}</span><div><div class="t"><b>${esc(c.label || 'ohne Beschreibung')}</b></div><div class="small muted">${esc(c.place || '')}</div></div></div>
      <div class="meta">
        ${ot[0] ? dueBadge(ot[0]).replace('</span>', ' · ' + esc(ot[0].title.slice(0, 26)) + '</span>') : '<span class="badge ok">keine Fristen</span>'}
        ${c.status === 'abgeschlossen' ? '' : (lc === null ? '<span class="badge grey">kein Kontakt erfasst</span>' : `<span class="badge ${lc > S.settings.contactDays ? 'warn' : 'grey'}">Kontakt vor ${lc} T</span>`)}
      </div></a>`;
  };
  V(`<div class="btns" style="margin-top:0;margin-bottom:12px"><button class="btn primary" id="addClient">＋ Klient anlegen</button></div>
    <div class="clientgrid">${act.map(card).join('') || '<div class="empty">Noch keine Klienten.</div>'}</div>
    ${closed.length ? `<details style="margin-top:14px"><summary>Abgeschlossen (${closed.length})</summary><div class="clientgrid" style="margin-top:8px">${closed.map(card).join('')}</div></details>` : ''}`);
  $('#addClient').onclick = () => clientForm();
}
function clientForm(c) {
  const isNew = !c;
  c = c || { id: uid(), code: '', label: '', place: '', status: 'aktiv', notes: '', contacts: [], createdAt: todayISO() };
  const nextCode = 'K' + String(Math.max(0, ...S.clients.map(x => parseInt(x.code.replace(/\D/g, '')) || 0)) + 1).padStart(2, '0');
  openSheet(`<h3>${isNew ? 'Klient anlegen' : 'Klient bearbeiten'}</h3>
    <div class="note-hint">Nur Kennung und neutrale Stichworte – keine Namen, Geburtsdaten oder Versicherungsnummern.</div>
    <div class="two"><div><label>Kennung</label><input id="f_code" value="${esc(c.code || nextCode)}" autocapitalize="characters"></div>
    <div><label>Status</label><select id="f_status">${['aktiv', 'ruhend', 'abgeschlossen'].map(s => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>
    <label>Kurzbeschreibung (z. B. „Pflegeheim“, „Arbeitssuche“)</label><input id="f_label" value="${esc(c.label)}">
    <label>Wohnort / Einrichtung</label><input id="f_place" value="${esc(c.place)}" placeholder="z. B. PBZ Mauer">
    <label>Wirkungskreis / Notizen</label><textarea id="f_notes" placeholder="z. B. Vermögensverwaltung, Vertretung vor Behörden …">${esc(c.notes)}</textarea>
    <div class="btns"><button class="btn primary" id="f_save">Speichern</button><button class="btn" id="f_cancel">Abbrechen</button>
    ${isNew ? '' : '<button class="btn danger" id="f_del">Löschen</button>'}</div>`, el => {
    $('#f_cancel', el).onclick = closeSheet;
    $('#f_save', el).onclick = () => {
      const code = normCode($('#f_code', el).value);
      if (!code) { toast('Kennung fehlt'); return; }
      if (S.clients.some(x => x.code === code && x.id !== c.id)) { toast('Kennung existiert bereits'); return; }
      Object.assign(c, { code, status: $('#f_status', el).value, label: $('#f_label', el).value.trim(), place: $('#f_place', el).value.trim(), notes: $('#f_notes', el).value.trim() });
      if (isNew) S.clients.push(c);
      save(); closeSheet(); toast('Gespeichert');
      isNew ? (location.hash = '#/klient/' + c.id) : render();
    };
    const del = $('#f_del', el);
    if (del) del.onclick = () => {
      if (!confirm(`${c.code} mit allen Fristen, Notizen und Akteinträgen löschen?`)) return;
      S.clients = S.clients.filter(x => x.id !== c.id);
      S.tasks = S.tasks.filter(x => x.clientId !== c.id);
      S.visits = S.visits.filter(x => x.clientId !== c.id);
      S.log = S.log.filter(x => x.clientId !== c.id);
      save(); closeSheet(); location.hash = '#/klienten';
    };
  });
}

// ---------- Ansicht: Klienten-Dashboard ----------
function viewClient(id) {
  const c = clientById(id);
  if (!c) { location.hash = '#/klienten'; return; }
  setTitle(c.code + (c.label ? ' – ' + c.label : ''));
  const tasks = S.tasks.filter(t => t.clientId === id && !t.done).sort((a, b) => a.due.localeCompare(b.due));
  const visits = S.visits.filter(v => v.clientId === id).sort((a, b) => b.date.localeCompare(a.date));
  const log = S.log.filter(l => l.clientId === id).sort((a, b) => (b.date + (b.ts || '')).localeCompare(a.date + (a.ts || '')));
  const l = lastContact(id);
  const contacts = c.contacts || [];
  V(`<div class="card">
      <div class="head" style="display:flex;gap:12px;align-items:center"><span class="code" style="min-width:56px;height:56px;font-size:1.2rem">${esc(c.code)}</span>
      <div style="flex:1"><b>${esc(c.label || '')}</b><div class="small muted">${esc(c.place || '')} · ${esc(c.status)}</div>
      <div class="small">${l ? `Letzter Kontakt: ${fmt(l)} (vor ${-daysUntil(l)} Tagen)` : 'Noch kein Kontakt erfasst'}</div></div>
      <button class="btn small" id="editClient">Bearbeiten</button></div>
      ${c.notes ? `<div class="small muted" style="margin-top:8px;white-space:pre-wrap">${esc(c.notes)}</div>` : ''}
    </div>
    <div class="btns" style="margin-top:0">
      <a class="btn primary" href="#/notiz/${id}">＋ Besuchsnotiz</a>
      <button class="btn" id="addTask">＋ Frist</button>
      <button class="btn" id="addLog">＋ Akteintrag</button>
      <button class="btn" id="report">Bericht-Paket</button>
    </div>
    <h2>Fristen</h2>
    <div class="list">${tasks.map(t => taskRow(t, false)).join('') || '<div class="empty">Keine offenen Fristen. Tipp: „＋ Frist“ → Baustein wählen.</div>'}</div>
    ${tasks.length ? `<button class="btn small" id="calAll">📅 Alle Fristen von ${esc(c.code)} in den Kalender</button>` : ''}
    <h2>Besuchsnotizen</h2>
    <div class="list">${visits.map(visitRow).join('') || '<div class="empty">Noch keine Besuchsnotizen.</div>'}</div>
    <h2>Akteinträge</h2>
    <div class="list">${log.slice(0, 15).map(logItem).join('') || '<div class="empty">Noch keine Akteinträge.</div>'}</div>
    ${log.length > 15 ? `<div class="small muted">… und ${log.length - 15} ältere (im Bericht-Paket enthalten)</div>` : ''}
    <h2>Kontakte (Rollen, keine Namen nötig)</h2>
    <div class="list">${contacts.map((k, i) => `<div class="row"><div class="grow"><div class="t">${esc(k.role)}</div><div class="s">${[k.phone && `<a href="tel:${esc(k.phone)}">${esc(k.phone)}</a>`, k.email && `<a href="mailto:${esc(k.email)}">${esc(k.email)}</a>`, esc(k.note)].filter(Boolean).join(' · ')}</div></div><button class="btn small danger" data-delk="${i}">✕</button></div>`).join('') || '<div class="empty">z. B. Pflegeheim Station, Bezugsperson, Bank, Hausarzt</div>'}</div>
    <button class="btn small" id="addContact">＋ Kontakt</button>
    <h2>Erledigt</h2>
    <details><summary class="small">Erledigte Fristen anzeigen</summary><div class="list" style="margin-top:6px">${S.tasks.filter(t => t.clientId === id && t.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')).map(t => `<div class="row"><div class="grow"><div class="t">${esc(t.title)}</div><div class="s">fällig ${fmt(t.due)} · erledigt ${fmt(t.doneAt)}</div></div></div>`).join('') || '<div class="empty">–</div>'}</div></details>`);
  bindTaskRows();
  bindLogItems();
  $('#editClient').onclick = () => clientForm(c);
  $('#addTask').onclick = () => templatePicker(id);
  $('#addLog').onclick = () => logForm(null, id);
  $('#report').onclick = () => reportSheet(id);
  $('#addContact').onclick = () => contactForm(c);
  const ca = $('#calAll'); if (ca) ca.onclick = () => exportToCalendar(tasks);
  document.querySelectorAll('[data-delk]').forEach(b => b.onclick = () => {
    if (!confirm('Kontakt entfernen?')) return;
    c.contacts.splice(+b.dataset.delk, 1); save(); render();
  });
}
function contactForm(c) {
  openSheet(`<h3>Kontakt für ${esc(c.code)}</h3>
    <label>Rolle / Stelle</label><input id="k_role" placeholder="z. B. Pflegeheim Station 2, Bezugsperson, Hausarzt">
    <div class="two"><div><label>Telefon</label><input id="k_phone" type="tel"></div><div><label>E-Mail</label><input id="k_email" type="email"></div></div>
    <label>Notiz</label><input id="k_note">
    <div class="btns"><button class="btn primary" id="k_save">Speichern</button><button class="btn" id="k_cancel">Abbrechen</button></div>`, el => {
    $('#k_cancel', el).onclick = closeSheet;
    $('#k_save', el).onclick = () => {
      const role = $('#k_role', el).value.trim(); if (!role) { toast('Rolle fehlt'); return; }
      (c.contacts = c.contacts || []).push({ role, phone: $('#k_phone', el).value.trim(), email: $('#k_email', el).value.trim(), note: $('#k_note', el).value.trim() });
      save(); closeSheet(); render();
    };
  });
}

// ---------- Fristen ----------
function templatePicker(clientId) {
  openSheet(`<h3>Frist hinzufügen${clientId ? ' für ' + esc(clientCode(clientId)) : ''}</h3>
    <p class="small muted">Baustein wählen und danach Datum anpassen – oder frei eintragen.</p>
    <div class="list">${TEMPLATES.map((t, i) => `<a class="row" href="javascript:void 0" data-tpl="${i}"><div class="grow"><div class="t">${esc(t.title)}</div><div class="s">${REPEAT[t.repeat].label} · Vorwarnung ${t.leadDays} T</div></div><span class="chev">›</span></a>`).join('')}
    <a class="row" href="javascript:void 0" data-tpl="free"><div class="grow"><div class="t">Eigene Frist …</div></div><span class="chev">›</span></a></div>
    <div class="btns"><button class="btn" id="tp_cancel">Abbrechen</button></div>`, el => {
    $('#tp_cancel', el).onclick = closeSheet;
    el.querySelectorAll('[data-tpl]').forEach(a => a.onclick = () => {
      const tpl = a.dataset.tpl === 'free' ? { title: '', category: 'Sonstiges', repeat: 'none', leadDays: 7, note: '' } : TEMPLATES[+a.dataset.tpl];
      taskForm(null, { ...tpl, clientId });
    });
  });
}
function taskForm(t, preset = {}) {
  const isNew = !t;
  t = t || { id: uid(), clientId: preset.clientId || '', title: preset.title || '', category: preset.category || 'Sonstiges', due: addDays(todayISO(), 7), time: '', repeat: preset.repeat || 'none', leadDays: preset.leadDays ?? 7, note: preset.note || '', done: false };
  openSheet(`<h3>${isNew ? 'Neue Frist' : 'Frist bearbeiten'}</h3>
    <label>Klient</label><select id="t_client">${clientOptions(t.clientId)}</select>
    <label>Was ist zu tun?</label><input id="t_title" value="${esc(t.title)}" placeholder="z. B. Rezeptgebührenbefreiung verlängern">
    <div class="two"><div><label>Fällig am</label><input id="t_due" type="date" value="${t.due}"></div>
    <div><label>Uhrzeit (Kalender)</label><input id="t_time" type="time" value="${esc(t.time)}" placeholder="${S.settings.reminderTime}"></div></div>
    <div class="two"><div><label>Wiederholung</label><select id="t_repeat">${Object.entries(REPEAT).map(([k, v]) => `<option value="${k}" ${k === t.repeat ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
    <div><label>Vorwarnung (Tage vorher)</label><input id="t_lead" type="number" min="0" max="365" value="${t.leadDays}"></div></div>
    <label>Kategorie</label><select id="t_cat">${CATS.map(k => `<option ${k === t.category ? 'selected' : ''}>${k}</option>`).join('')}</select>
    <label>Notiz</label><textarea id="t_note">${esc(t.note)}</textarea>
    <div class="btns"><button class="btn primary" id="t_save">Speichern</button>
      <button class="btn" id="t_cal">Speichern + 📅 Kalender</button>
      <button class="btn" id="t_share">.ics teilen …</button>
      ${isNew ? '' : `<button class="btn" id="t_done">✓ Erledigt</button><button class="btn danger" id="t_del">Löschen</button>`}
      <button class="btn" id="t_cancel">Abbrechen</button></div>
    ${t.calExported ? `<p class="small muted">Zuletzt in den Kalender übernommen am ${fmt(t.calExported)}. Bei Änderungen den alten Kalendereintrag löschen und neu übernehmen.</p>` : ''}`, el => {
    const collect = () => {
      const title = $('#t_title', el).value.trim(); const due = $('#t_due', el).value;
      if (!title || !due) { toast('Titel und Datum ausfüllen'); return false; }
      Object.assign(t, { clientId: $('#t_client', el).value, title, due, time: $('#t_time', el).value, repeat: $('#t_repeat', el).value,
        leadDays: Math.max(0, parseInt($('#t_lead', el).value) || 0), category: $('#t_cat', el).value, note: $('#t_note', el).value.trim() });
      if (isNew) S.tasks.push(t);
      save(); return true;
    };
    $('#t_cancel', el).onclick = closeSheet;
    $('#t_save', el).onclick = () => { if (collect()) { closeSheet(); toast('Frist gespeichert'); render(); } };
    $('#t_cal', el).onclick = () => { if (collect()) { closeSheet(); exportToCalendar([t]); } };
    $('#t_share', el).onclick = () => { if (collect()) { t.calExported = todayISO(); save(); closeSheet(); shareOrDownload(`${t.clientId ? clientCode(t.clientId) : 'EV'}-${t.due}.ics`, buildIcs([t]), 'text/calendar'); render(); } };
    const d = $('#t_done', el); if (d) d.onclick = () => { closeSheet(); completeTask(t.id); };
    const x = $('#t_del', el); if (x) x.onclick = () => { if (confirm('Frist löschen?')) { S.tasks = S.tasks.filter(z => z.id !== t.id); save(); closeSheet(); render(); } };
  });
}
function completeTask(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  const code = t.clientId ? clientCode(t.clientId) : '';
  openSheet(`<h3>Erledigt: ${esc(t.title)}</h3>
    <label>Erledigt am</label><input id="c_date" type="date" value="${todayISO()}">
    <label>Akteintrag (Vorschlag – anpassen)</label>
    <textarea id="c_log">${esc(`${t.title} erledigt.`)}</textarea>
    ${t.repeat !== 'none' ? `<p class="small">Nächste Frist wird automatisch angelegt: <b>${fmt(REPEAT[t.repeat].next(t.due))}</b> (${REPEAT[t.repeat].label}).${t.calExported ? ' Der Kalender hat die Wiederholung bereits.' : ''}</p>` : ''}
    <div class="btns"><button class="btn primary" id="c_ok">Erledigt${code ? ' + Akteintrag' : ''}</button><button class="btn" id="c_nolog">Ohne Akteintrag</button><button class="btn" id="c_cancel">Abbrechen</button></div>`, el => {
    const finish = withLog => {
      const date = $('#c_date', el).value || todayISO();
      t.done = true; t.doneAt = date;
      if (t.repeat !== 'none') {
        const next = REPEAT[t.repeat].next(t.due);
        S.tasks.push({ ...t, id: uid(), due: next, done: false, doneAt: null, calExported: t.calExported ? 'Serie' : null });
      }
      if (withLog) S.log.push({ id: uid(), clientId: t.clientId || '', date, ts: new Date().toISOString(), type: t.category === 'Besuch' ? 'Besuch/Kontakt' : 'Erledigung', text: $('#c_log', el).value.trim() });
      save(); closeSheet(); toast('Erledigt'); render();
    };
    $('#c_ok', el).onclick = () => finish(true);
    $('#c_nolog', el).onclick = () => finish(false);
    $('#c_cancel', el).onclick = closeSheet;
  });
}
let taskFilter = 'offen';
function viewTasks() {
  setTitle('Fristen');
  let list = taskFilter === 'erledigt' ? S.tasks.filter(t => t.done).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')) : openTasks();
  if (taskFilter === '30') list = list.filter(t => daysUntil(t.due) <= 30);
  if (taskFilter === 'nocal') list = list.filter(t => !t.calExported);
  V(`<div class="seg">${[['offen', 'Alle offenen'], ['30', 'Nächste 30 Tage'], ['nocal', 'Nicht im Kalender'], ['erledigt', 'Erledigt']].map(([k, l]) => `<button data-f="${k}" class="${k === taskFilter ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="btns" style="margin-top:0;margin-bottom:10px"><button class="btn primary" id="addT">＋ Frist</button>
    ${taskFilter !== 'erledigt' && list.length ? `<button class="btn" id="calList">📅 Diese ${list.length} in den Kalender</button>` : ''}</div>
    <div class="list">${taskFilter === 'erledigt'
      ? list.map(t => `<div class="row"><div class="grow"><div class="t"><span class="muted">${esc(clientCode(t.clientId))}</span> · ${esc(t.title)}</div><div class="s">fällig ${fmt(t.due)} · erledigt ${fmt(t.doneAt)}</div></div><button class="btn small" data-undo="${t.id}">↺</button></div>`).join('') || '<div class="empty">–</div>'
      : list.map(t => taskRow(t)).join('') || '<div class="empty">Keine Fristen.</div>'}</div>`);
  document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { taskFilter = b.dataset.f; render(); });
  $('#addT').onclick = () => templatePicker('');
  const cl = $('#calList'); if (cl) cl.onclick = () => exportToCalendar(list);
  document.querySelectorAll('[data-undo]').forEach(b => b.onclick = () => { const t = S.tasks.find(x => x.id === b.dataset.undo); t.done = false; t.doneAt = null; save(); render(); });
  bindTaskRows();
}

// ---------- Akteinträge ----------
const LOGTYPES = ['Besuch/Kontakt', 'Telefonat', 'E-Mail', 'Schreiben/Brief', 'Behörde/Antrag', 'Bank/Finanzen', 'Gericht', 'Einrichtung', 'Erledigung', 'Sonstiges'];
function logItem(l) {
  return `<div class="logitem" data-log="${l.id}" style="cursor:pointer"><div class="s">${fmt(l.date)} · ${esc(l.type)}${l.minutes ? ' · ' + l.minutes + ' min' : ''}</div><div>${esc(l.text)}</div></div>`;
}
function bindLogItems() {
  document.querySelectorAll('[data-log]').forEach(el => el.onclick = () => logForm(S.log.find(l => l.id === el.dataset.log)));
}
function logForm(l, clientId) {
  const isNew = !l;
  l = l || { id: uid(), clientId: clientId || '', date: todayISO(), type: 'Telefonat', text: '', minutes: '' };
  openSheet(`<h3>${isNew ? 'Akteintrag' : 'Akteintrag bearbeiten'}</h3>
    <label>Klient</label><select id="l_client">${clientOptions(l.clientId)}</select>
    <div class="three"><div><label>Datum</label><input id="l_date" type="date" value="${l.date}"></div>
    <div><label>Art</label><select id="l_type">${LOGTYPES.map(t => `<option ${t === l.type ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div><label>Minuten</label><input id="l_min" type="number" min="0" value="${esc(l.minutes)}"></div></div>
    <label>Eintrag</label><textarea id="l_text" placeholder="Kurz und sachlich: Wer, was, Ergebnis, nächster Schritt">${esc(l.text)}</textarea>
    <div class="btns"><button class="btn primary" id="l_save">Speichern</button><button class="btn" id="l_cancel">Abbrechen</button>
    ${isNew ? '' : '<button class="btn" id="l_copy">Kopieren</button><button class="btn danger" id="l_del">Löschen</button>'}</div>`, el => {
    $('#l_cancel', el).onclick = closeSheet;
    $('#l_save', el).onclick = () => {
      const text = $('#l_text', el).value.trim(); if (!text) { toast('Text fehlt'); return; }
      Object.assign(l, { clientId: $('#l_client', el).value, date: $('#l_date', el).value || todayISO(), type: $('#l_type', el).value, minutes: $('#l_min', el).value, text });
      if (isNew) { l.ts = new Date().toISOString(); S.log.push(l); }
      save(); closeSheet(); toast('Akteintrag gespeichert'); render();
    };
    const cp = $('#l_copy', el); if (cp) cp.onclick = () => copyText(`${fmt(l.date)} – ${clientCode(l.clientId)} – ${l.type}: ${l.text}`);
    const d = $('#l_del', el); if (d) d.onclick = () => { if (confirm('Akteintrag löschen?')) { S.log = S.log.filter(x => x.id !== l.id); save(); closeSheet(); render(); } };
  });
}

// ---------- Besuchsnotiz ----------
const TOPICS = [
  ['befinden', 'Befinden & Stimmung'],
  ['gesundheit', 'Gesundheit, Medikamente, Ärzte'],
  ['wohnen', 'Wohnen / Einrichtung / Pflege'],
  ['finanzen', 'Finanzen, Taschengeld, Anschaffungen'],
  ['soziales', 'Soziale Kontakte, Beschäftigung, Freizeit'],
  ['wuensche', 'Wünsche & Anliegen der Person'],
  ['vereinbarungen', 'Vereinbarungen / nächste Schritte']
];
const draftKey = 'ev-assistent-draft';
let noteCollect = null;
['input', 'change'].forEach(ev => document.getElementById('view').addEventListener(ev, () => {
  if (noteCollect && /^#\/notiz/.test(location.hash) && document.getElementById('n_client')) localStorage.setItem(draftKey, JSON.stringify(noteCollect()));
}));
function viewNote(clientId) {
  setTitle('Besuchsnotiz');
  if (!S.clients.length) { V(`<div class="card">Bitte zuerst unter <a href="#/klienten">Klienten</a> eine Kennung anlegen.</div>`); return; }
  let draft = {};
  try { draft = JSON.parse(localStorage.getItem(draftKey) || '{}'); } catch {}
  const v = { clientId: clientId || draft.clientId || '', date: draft.date || todayISO(), time: draft.time || '', place: draft.place || '', duration: draft.duration || '', km: draft.km || '', topics: draft.topics || {}, note: draft.note || '' };
  if (clientId && draft.clientId && draft.clientId !== clientId) { Object.assign(v, { topics: {}, note: '', place: '', duration: '', km: '' }); }
  V(`<div class="note-hint">Stichworte genügen – auch per Diktat (Mikrofon auf der Tastatur). Danach „Für Claude kopieren“ und im Projekt einfügen. <b>Keine Klarnamen</b>, auch nicht von Angehörigen – Rollen verwenden (z. B. „Bezugsperson“, „Bruder“).</div>
    <div class="card">
      <label>Klient</label><select id="n_client">${clientOptions(v.clientId, false).replace('<option', '<option value="" disabled ' + (v.clientId ? '' : 'selected') + '>Bitte wählen</option><option')}</select>
      <div class="two"><div><label>Datum</label><input id="n_date" type="date" value="${v.date}"></div><div><label>Uhrzeit</label><input id="n_time" type="time" value="${esc(v.time)}"></div></div>
      <label>Ort</label><input id="n_place" value="${esc(v.place)}" placeholder="z. B. Einrichtung, Wohnung, telefonisch">
      <label>Dauer (Minuten)</label><input id="n_dur" type="number" min="0" value="${esc(v.duration)}"><input id="n_km" type="hidden" value="${esc(v.km)}">
    </div>
    <div class="card">${TOPICS.map(([k, l]) => `<label>${l}</label><textarea data-topic="${k}" rows="2">${esc(v.topics[k] || '')}</textarea>`).join('')}
      <label>Sonstige Notizen</label><textarea id="n_note">${esc(v.note)}</textarea>
      <label><input type="checkbox" id="n_task" style="width:auto"> Nächsten Besuch als Frist anlegen (in 4 Wochen)</label>
    </div>
    <div class="btns"><button class="btn primary" id="n_save">Speichern & für Claude kopieren</button><button class="btn" id="n_saveonly">Nur speichern</button><button class="btn danger" id="n_clear">Verwerfen</button></div>`);
  const collect = () => {
    const topics = {}; document.querySelectorAll('[data-topic]').forEach(t => topics[t.dataset.topic] = t.value.trim());
    return { clientId: $('#n_client').value, date: $('#n_date').value, time: $('#n_time').value, place: $('#n_place').value.trim(), duration: $('#n_dur').value, km: $('#n_km').value, topics, note: $('#n_note').value.trim() };
  };
  // Entwurf automatisch sichern (falls Telefon klingelt / App geschlossen wird)
  noteCollect = collect;
  const store = () => {
    const d = collect();
    if (!d.clientId) { toast('Bitte Klient wählen'); return null; }
    const visit = { id: uid(), ...d, createdAt: new Date().toISOString() };
    S.visits.push(visit);
    if ($('#n_task').checked) S.tasks.push({ id: uid(), clientId: d.clientId, title: 'Persönlicher Kontakt / Besuch', category: 'Besuch', due: addDays(d.date, 28), time: '', repeat: 'none', leadDays: 3, note: '', done: false });
    // offene Besuchs-Frist dieses Klienten automatisch erledigen
    const due = S.tasks.find(t => t.clientId === d.clientId && !t.done && t.category === 'Besuch' && daysUntil(t.due) <= 10);
    if (due) { due.done = true; due.doneAt = d.date; if (due.repeat !== 'none') S.tasks.push({ ...due, id: uid(), due: REPEAT[due.repeat].next(due.due), done: false, doneAt: null, calExported: due.calExported ? 'Serie' : null }); }
    S.log.push({ id: uid(), clientId: d.clientId, date: d.date, ts: new Date().toISOString(), type: 'Besuch/Kontakt', minutes: d.duration, text: `Persönlicher Besuch${d.place ? ' (' + d.place + ')' : ''}${d.duration ? ', ca. ' + d.duration + ' min' : ''}. Besuchsprotokoll folgt.` });
    save(); localStorage.removeItem(draftKey); return visit;
  };
  $('#n_save').onclick = async () => { const v = store(); if (!v) return; await copyText(visitPrompt(v), 'Kopiert – jetzt in Claude einfügen'); v.copiedAt = todayISO(); save(); location.hash = '#/besuch/' + v.id; };
  $('#n_saveonly').onclick = () => { const v = store(); if (!v) return; toast('Gespeichert'); location.hash = '#/besuch/' + v.id; };
  $('#n_clear').onclick = () => { if (confirm('Entwurf verwerfen?')) { localStorage.removeItem(draftKey); render(); } };
}
function visitPrompt(v) {
  const c = clientById(v.clientId) || {};
  const lines = [
    `Bitte erstelle aus meinen Notizen ein Besuchsprotokoll für ${c.code || '?'} im gewohnten Aufbau.`,
    `Sachlich, verständlich, wertschätzend – nichts dazuerfinden, fehlende Angaben offen lassen. Bitte schlag auch einen Akteintrag vor.`,
    ``,
    `Klient: ${c.code || '?'}${c.label ? ' (' + c.label + ')' : ''}`,
    `Datum: ${fmt(v.date)}${v.time ? ', ' + v.time + ' Uhr' : ''}`,
    v.place ? `Ort: ${v.place}` : null,
    v.duration ? `Dauer: ca. ${v.duration} Minuten` : null,
    ``
  ].filter(x => x !== null);
  TOPICS.forEach(([k, l]) => { if (v.topics && v.topics[k]) lines.push(`${l}:\n${v.topics[k]}\n`); });
  if (v.note) lines.push(`Sonstiges:\n${v.note}\n`);
  return lines.join('\n').trim();
}
function viewVisit(id) {
  const v = S.visits.find(x => x.id === id);
  if (!v) { location.hash = '#/'; return; }
  setTitle(`Besuch ${clientCode(v.clientId)} · ${fmt(v.date)}`);
  const txt = visitPrompt(v);
  V(`<div class="card"><div class="pre">${esc(txt)}</div>
    <div class="btns"><button class="btn primary" id="v_copy">Für Claude kopieren</button>
    <button class="btn" id="v_share">Teilen …</button>
    <a class="btn" href="#/klient/${v.clientId}">Zum Klienten</a>
    <button class="btn danger" id="v_del">Löschen</button></div>
    ${v.copiedAt ? `<p class="small muted">Zuletzt kopiert am ${fmt(v.copiedAt)}.</p>` : ''}</div>
    <p class="small muted">Tipp: In Claude im Projekt „Erwachsenenvertretung“ einfügen – dort gelten die Regeln (nur Kennungen, nichts dazuerfinden) automatisch.</p>`);
  $('#v_copy').onclick = async () => { await copyText(txt, 'Kopiert – jetzt in Claude einfügen'); v.copiedAt = todayISO(); save(); };
  $('#v_share').onclick = async () => { if (navigator.share) { try { await navigator.share({ text: txt }); v.copiedAt = todayISO(); save(); } catch {} } else copyText(txt); };
  $('#v_del').onclick = () => { if (confirm('Besuchsnotiz löschen?')) { S.visits = S.visits.filter(x => x.id !== id); save(); history.back(); } };
}

// ---------- Bericht-Paket (für Lebenssituationsbericht) ----------
function reportSheet(clientId) {
  const c = clientById(clientId);
  const y = new Date().getFullYear();
  openSheet(`<h3>Bericht-Paket ${esc(c.code)}</h3>
    <p class="small muted">Sammelt alle Besuchsnotizen und Akteinträge eines Zeitraums – als Grundlage für den Lebenssituationsbericht in Claude.</p>
    <div class="seg"><button data-p="${y - 1}-08-01">ab 01.08.</button><button data-p="${y - 1}-06-01">ab 01.06.</button><button data-p="${addMonths(todayISO(), -12)}">letzte 12 Monate</button></div>
    <div class="two"><div><label>Von</label><input type="date" id="r_from" value="${addMonths(todayISO(), -12)}"></div><div><label>Bis</label><input type="date" id="r_to" value="${todayISO()}"></div></div>
    <div class="btns"><button class="btn primary" id="r_copy">Kopieren</button><button class="btn" id="r_cancel">Schließen</button></div>`, el => {
    el.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { $('#r_from', el).value = b.dataset.p; $('#r_to', el).value = addMonths(b.dataset.p, 12) > todayISO() ? todayISO() : addDays(addMonths(b.dataset.p, 12), -1); });
    $('#r_cancel', el).onclick = closeSheet;
    $('#r_copy', el).onclick = () => {
      const from = $('#r_from', el).value, to = $('#r_to', el).value;
      const inR = d => d >= from && d <= to;
      const vs = S.visits.filter(v => v.clientId === clientId && inR(v.date)).sort((a, b) => a.date.localeCompare(b.date));
      const ls = S.log.filter(l => l.clientId === clientId && inR(l.date)).sort((a, b) => a.date.localeCompare(b.date));
      const txt = [
        `Bitte unterstütze mich beim Lebenssituationsbericht für ${c.code} (Zeitraum ${fmt(from)} bis ${fmt(to)}). Aufbau und Überschriften des Vorjahresberichts beibehalten, nichts dazuerfinden.`,
        ``, `Anzahl persönlicher Besuche im Zeitraum: ${vs.length}`, ``,
        `=== Akteinträge ===`, ...ls.map(l => `${fmt(l.date)} – ${l.type}: ${l.text}`), ``,
        `=== Besuchsnotizen ===`, ...vs.map(v => '--- ' + fmt(v.date) + ' ---\n' + visitPrompt(v).split('\n').slice(3).join('\n'))
      ].join('\n');
      copyText(txt, 'Bericht-Paket kopiert'); closeSheet();
    };
  });
}

// ---------- Fahrtenbuch ----------
function viewTrips() {
  setTitle('Fahrten & Aufwand');
  const years = [...new Set(S.visits.map(v => v.date.slice(0, 4)))].sort().reverse();
  const y = viewTrips.year || years[0] || String(new Date().getFullYear());
  const vs = S.visits.filter(v => v.date.startsWith(y)).sort((a, b) => a.date.localeCompare(b.date));
  const km = vs.reduce((s, v) => s + (parseFloat(v.km) || 0), 0);
  const min = vs.reduce((s, v) => s + (parseInt(v.duration) || 0), 0);
  const csv = ['Datum;Klient;Ort;Dauer (min);km', ...vs.map(v => [fmt(v.date), clientCode(v.clientId), (v.place || '').replace(/;/g, ','), v.duration || '', String(v.km || '').replace('.', ',')].join(';'))].join('\n');
  V(`<div class="seg">${(years.length ? years : [y]).map(x => `<button data-y="${x}" class="${x === y ? 'on' : ''}">${x}</button>`).join('')}</div>
    <div class="kpis"><div class="kpi"><b>${vs.length}</b><span>Besuche</span></div><div class="kpi"><b>${km.toLocaleString('de-AT')}</b><span>km</span></div><div class="kpi"><b>${Math.round(min / 6) / 10}</b><span>Stunden</span></div></div>
    <p class="small muted">Kilometergeld-Schätzung: ${(km * S.settings.kmRate).toLocaleString('de-AT', { style: 'currency', currency: 'EUR' })} (Satz ${S.settings.kmRate.toLocaleString('de-AT')} €/km, unter „Mehr“ änderbar). Ob und wie abgerechnet wird, bitte mit dem Verein klären.</p>
    <div class="list">${vs.map(v => `<a class="row" href="#/besuch/${v.id}"><span class="code">${esc(clientCode(v.clientId))}</span><div class="grow"><div class="t">${fmt(v.date)}</div><div class="s">${esc(v.place || '')}${v.duration ? ' · ' + v.duration + ' min' : ''}</div></div><span>${v.km ? v.km + ' km' : ''}</span></a>`).join('') || '<div class="empty">Keine Besuche in diesem Jahr.</div>'}</div>
    <div class="btns"><button class="btn" id="tr_csv">Als Tabelle (CSV) exportieren</button></div>`);
  document.querySelectorAll('[data-y]').forEach(b => b.onclick = () => { viewTrips.year = b.dataset.y; render(); });
  $('#tr_csv').onclick = () => shareOrDownload(`EV-Fahrten-${y}.csv`, '\ufeff' + csv, 'text/csv');
}

// ---------- Sicherung (optional verschlüsselt) ----------
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function makeBackup(pass) {
  const data = JSON.stringify(S);
  if (!pass) return data;
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(data));
  return JSON.stringify({ evEncrypted: 1, salt: b64(salt), iv: b64(iv), data: b64(ct) });
}
async function readBackup(text) {
  const obj = JSON.parse(text);
  if (!obj.evEncrypted) return obj;
  const pass = prompt('Passwort der Sicherung:');
  if (!pass) throw new Error('abgebrochen');
  const key = await deriveKey(pass, unb64(obj.salt));
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(obj.iv) }, key, unb64(obj.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { throw new Error('Passwort falsch'); }
}

// ---------- Mehr / Einstellungen ----------
function viewMore() {
  setTitle('Mehr');
  const st = S.settings;
  V(`<h2>Werkzeuge</h2>
    <div class="list">
      <a class="row" href="javascript:void 0" id="m_log"><div class="grow"><div class="t">Akteintrag schnell erfassen</div><div class="s">Telefonat, Schreiben, Bank …</div></div><span class="chev">›</span></a>
      <a class="row" href="javascript:void 0" id="m_calall"><div class="grow"><div class="t">Alle offenen Fristen in den Kalender</div><div class="s">${openTasks().filter(t => !t.calExported).length} noch nicht übernommen</div></div><span class="chev">›</span></a>
    </div>
    <h2>Sicherung & Übertragen (Handy ↔ PC)</h2>
    <div class="card">
      <p class="small">Die Daten liegen nur auf diesem Gerät. Mit einer Sicherungsdatei kannst du sie aufheben oder auf ein anderes Gerät übertragen (z. B. per AirDrop oder iCloud Drive).
      Letzte Sicherung: <b>${st.lastBackup ? fmt(st.lastBackup) : 'noch nie'}</b></p>
      <label>Passwort für die Sicherung (empfohlen, leer = unverschlüsselt)</label><input id="m_pass" type="password" autocomplete="new-password">
      <div class="btns"><button class="btn primary" id="m_backup">Sicherung erstellen</button><label class="btn" style="margin:0">Sicherung einspielen<input type="file" id="m_restore" accept=".json,.evbackup,application/json" hidden></label></div>
    </div>
    <h2>Einstellungen</h2>
    <div class="card">
      <label>Name des Kalenders (zur Erinnerung beim Hinzufügen)</label><input id="s_cal" value="${esc(st.calendarName)}">
      <div class="three"><div><label>Standard-Uhrzeit</label><input id="s_time" type="time" value="${esc(st.reminderTime)}"></div>
      <div><label>Kontakt-Warnung ab Tagen</label><input id="s_days" type="number" min="1" value="${st.contactDays}"></div>
      <div><label>€ pro km</label><input id="s_km" type="number" step="0.01" min="0" value="${st.kmRate}"></div></div>
      <div class="btns"><button class="btn primary" id="s_save">Speichern</button></div>
    </div>
    <h2>Hilfe</h2>
    <div class="card small">
      <details><summary>App aufs iPhone holen</summary><p>In Safari öffnen → Teilen-Symbol → „Zum Home-Bildschirm“. Danach läuft die App auch ohne Internet.</p></details>
      <details><summary>Kalender „${esc(st.calendarName)}“</summary><p>„📅 Kalender“ öffnet den iPhone-Kalender mit dem Termin. Dort beim Hinzufügen den Kalender <b>${esc(st.calendarName)}</b> wählen. Wiederkehrende Fristen werden als Serie eingetragen – nur einmal übernehmen. Die Vorwarnung wird als Hinweis am Termin mitgegeben.</p></details>
      <details><summary>Datenschutz</summary><p>Keine Klarnamen, Geburtsdaten oder Versicherungsnummern eintragen – nur Kennungen und Rollen. Es gibt keinen Server: nichts verlässt das Gerät, außer du kopierst, teilst oder sicherst es selbst.</p></details>
    </div>
    <h2>Gefahrenzone</h2>
    <button class="btn danger" id="m_wipe">Alle Daten auf diesem Gerät löschen</button>
    <p class="small muted" style="margin-top:16px">EV-Assistent · Version 1.1</p>`);
  $('#m_log').onclick = () => logForm(null, '');
  $('#m_calall').onclick = () => exportToCalendar(openTasks().filter(t => !t.calExported));
  $('#m_backup').onclick = async () => {
    const pass = $('#m_pass').value;
    const content = await makeBackup(pass);
    S.settings.lastBackup = todayISO(); save();
    await shareOrDownload(`EV-Sicherung-${todayISO()}${pass ? '.evbackup' : '.json'}`, content, 'application/json');
    render();
  };
  $('#m_restore').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = await readBackup(await f.text());
      if (!data || !Array.isArray(data.clients)) throw new Error('Keine gültige Sicherung');
      if (data.evImport) {
        // Ergänzende Übernahme: nur Klienten, deren Kennung noch nicht existiert
        const neu = data.clients.filter(c => !S.clients.some(x => x.code === c.code));
        const ids = new Set(neu.map(c => c.id));
        const tasks = (data.tasks || []).filter(t => ids.has(t.clientId));
        const skipped = data.clients.length - neu.length;
        if (!confirm(`${neu.length} Klienten mit ${tasks.length} Fristen übernehmen?${skipped ? ` ${skipped} Kennung(en) gibt es schon, die bleiben unverändert.` : ''} Bestehende Daten bleiben erhalten.`)) return;
        S.clients.push(...neu); S.tasks.push(...tasks);
        S.log.push(...(data.log || []).filter(l => ids.has(l.clientId)));
        save(); toast('Übernommen'); location.hash = '#/klienten'; render(); return;
      }
      if (!confirm(`Sicherung mit ${data.clients.length} Klienten, ${data.tasks.length} Fristen und ${data.visits.length} Besuchsnotizen einspielen? Die Daten auf diesem Gerät werden ersetzt.`)) return;
      const def = DEFAULTS(); S = { ...def, ...data, settings: { ...def.settings, ...data.settings } }; save(); toast('Sicherung eingespielt'); location.hash = '#/';
    } catch (err) { alert('Einspielen fehlgeschlagen: ' + err.message); }
  };
  $('#s_save').onclick = () => {
    Object.assign(S.settings, { calendarName: $('#s_cal').value.trim() || 'ERWACHSENEN-VERTRETUNG', reminderTime: $('#s_time').value || '09:00', contactDays: parseInt($('#s_days').value) || 30, kmRate: parseFloat($('#s_km').value) || 0 });
    save(); toast('Gespeichert');
  };
  $('#m_wipe').onclick = () => {
    if (prompt('Zum Bestätigen LÖSCHEN eintippen') !== 'LÖSCHEN') return;
    localStorage.removeItem(KEY); localStorage.removeItem(draftKey); S = DEFAULTS(); location.hash = '#/'; render();
  };
}

// ---------- Start ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
