/* Work calendar on the admin dashboard.
   Shows lead consultations (from the Leads pipeline) and Ashley's own work entries.
   Nothing goes to Google Calendar on its own: each entry has an "Add to Google Calendar" button that opens
   Google Calendar pre-filled, and she clicks Save there. Entries are saved in the company record
   ('sr-work-calendar' -> workCalendar), which only Ashley and Greg can read. */
(function () {
  var KEY = 'sr-work-calendar', TZ = 'America/New_York', CONSULT_MIN = 90;
  var sec = document.getElementById('wc');
  if (!sec) return;
  var leads = [], projects = [], showPast = false, editing = null;
  var TYPES = [['', 'Appointment / task'], ['build', 'Build phase (on site)'], ['ct-template', 'Countertop template'], ['ct-install', 'Countertop installation'],
    ['glass-template', 'Glass template'], ['glass-install', 'Glass installation'], ['tile-install', 'Tile installation']];
  function typeLabel(t) { var m = TYPES.filter(function (x) { return x[0] === t; })[0]; return m && t ? m[1].replace(' (on site)', '') : ''; }
  function projName(id) { var p = projects.filter(function (q) { return q.id === id; })[0]; return p ? p.name : ''; }
  var month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);

  function load() { try { var v = JSON.parse(localStorage.getItem(KEY)); if (v && typeof v === 'object') return { entries: v.entries || [], sent: v.sent || {}, invite: v.invite || '' }; } catch (e) {} return { entries: [], sent: {}, invite: '' }; }
  function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {} draw(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(v) { if (!v) return null; var s = String(v).trim().replace(' ', 'T'); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00'; var d = new Date(s); return isNaN(d) ? null : d; }
  function hm(d) { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }
  function dayLabel(d) {
    var t = new Date(); t.setHours(0, 0, 0, 0); var x = new Date(d); x.setHours(0, 0, 0, 0);
    var diff = Math.round((x - t) / 864e5), base = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    return diff === 0 ? 'Today &middot; ' + base : diff === 1 ? 'Tomorrow &middot; ' + base : base;
  }

  // Everything on the calendar, as one list: consults from leads + her own entries.
  function items() {
    var d = load(), out = [];
    leads.forEach(function (l) {
      var s = parse(l.consult); if (!s || ['lost', 'ghosted', 'project'].indexOf(l.status) >= 0) return;
      var hasTime = String(l.consult).length > 10, e = new Date(s.getTime() + CONSULT_MIN * 6e4);
      out.push({ kind: 'consult', id: 'consult:' + l.id + ':' + l.consult, title: 'Consultation: ' + (l.name || 'Lead'), start: s, end: e, allDay: !hasTime,
        confirmed: true, location: l.address || '', notes: [l.phone ? 'Phone: ' + l.phone : '', l.message ? 'Their note: ' + l.message : ''].filter(Boolean).join('\n'), lead: l.id });
    });
    d.entries.forEach(function (x) {
      var s = parse(x.date + (x.allDay ? '' : 'T' + (x.start || '09:00'))); if (!s) return;
      var last = x.endDate && x.endDate > x.date ? x.endDate : x.date;
      var e = x.allDay ? parse(last) : parse(last + 'T' + (x.end || x.start || '10:00')); if (!x.allDay && (!e || e <= s)) e = new Date(s.getTime() + 36e5);
      var pn = projName(x.project) || x.projectName || '';
      out.push({ kind: 'mine', build: x.type === 'build', project: pn, id: x.id, typeLabel: typeLabel(x.type), title: x.title || (x.type === 'build' ? (pn ? pn + ' build' : 'Build') : x.type ? (pn ? pn + ' \u00b7 ' : '') + typeLabel(x.type) : 'Work entry'), start: s, end: e, multi: last !== x.date, allDay: !!x.allDay, confirmed: x.status === 'confirmed', location: x.location || '', notes: x.notes || '', raw: x });
    });
    return out.sort(function (a, b) { return a.start - b.start; });
  }

  function gcalStamp(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00'; }
  function guests() { return load().invite.split(/[,;\s]+/).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }); }
  function gcalLink(it) {
    var dates, g = guests();
    if (it.allDay) { var n = new Date(it.end); n.setDate(n.getDate() + 1); dates = ymd(it.start).replace(/-/g, '') + '/' + ymd(n).replace(/-/g, ''); }
    else dates = gcalStamp(it.start) + '/' + gcalStamp(it.end);
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(it.title) + '&dates=' + dates +
      (it.allDay ? '' : '&ctz=' + encodeURIComponent(TZ)) + '&details=' + encodeURIComponent(it.notes || '') + '&location=' + encodeURIComponent(it.location || '') + (g.length ? '&add=' + encodeURIComponent(g.join(',')) : '');
  }

  function form(x) {
    x = Object.assign({ date: ymd(new Date()), start: '09:00', end: '10:00' }, x || {});
    return '<form class="wc-form" id="wc-form"><div class="wc-grid">' +
      '<label>Type<select name="type">' + TYPES.map(function (t) { return '<option value="' + t[0] + '"' + ((x.type || '') === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('') + '</select></label>' +
      '<label>Project<select name="project"><option value="">None</option>' + projects.map(function (p) { return '<option value="' + esc(p.id) + '"' + (x.project === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="wc-wide">What<input name="title" placeholder="Tile selection with Nina, site visit, countertop template&hellip; (can be blank for the job types above)" value="' + esc(x.title) + '"></label>' +
      '<label>Start date<input type="date" name="date" required value="' + esc(x.date) + '"></label>' +
      '<label>End date<input type="date" name="endDate" value="' + esc(x.endDate || x.date) + '"></label>' +
      '<label class="wc-check"><input type="checkbox" name="allDay"' + (x.allDay ? ' checked' : '') + '> All day</label>' +
      '<label class="wc-time">Starts<input type="time" name="start" value="' + esc(x.start || '') + '"></label>' +
      '<label class="wc-time">Ends<input type="time" name="end" value="' + esc(x.end || '') + '"></label>' +
      '<label class="wc-wide">Where<input name="location" placeholder="Address or place (optional)" value="' + esc(x.location) + '"></label>' +
      '<label class="wc-check wc-wide"><input type="checkbox" name="confirmed"' + (x.status === 'confirmed' ? ' checked' : '') + '> Confirmed <span class="wc-hint">Leave unchecked while it&rsquo;s still tentative or in planning</span></label>' +
      '<label class="wc-wide">Notes<textarea name="notes" rows="2" placeholder="Optional">' + esc(x.notes) + '</textarea></label>' +
      '</div><div class="wc-form-act"><button class="sr-btn" type="submit">' + (x.id ? 'Save changes' : 'Add to work calendar') + '</button><button class="sr-btn ghost" type="button" data-wc="cancel">Cancel</button>' +
      '<span class="ci-src">Saves here only. It goes to Google Calendar only when you click its button.</span></div></form>';
  }

  function monthGrid(all) {
    var first = new Date(month), y = first.getFullYear(), m = first.getMonth(), todayK = ymd(new Date());
    var startCell = new Date(y, m, 1 - first.getDay()), byDay = {};
    all.forEach(function (it) { var c = new Date(it.start); c.setHours(0, 0, 0, 0); var stop = new Date(it.end); for (var g = 0; g < 62 && c <= stop; g++) { var k = ymd(c); (byDay[k] = byDay[k] || []).push(it); c.setDate(c.getDate() + 1); } });
    var h = '<div class="wc-month"><div class="wc-mhead"><button type="button" class="wc-nav" data-wc="prev" aria-label="Previous month">&lsaquo;</button>' +
      '<b>' + first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) + '</b>' +
      '<button type="button" class="wc-nav" data-wc="next" aria-label="Next month">&rsaquo;</button><button type="button" class="wc-link" data-wc="today">Today</button>' +
      '<span class="wc-legend"><i class="consult"></i>Consult <i class="build"></i>Build <i class="mine"></i>Confirmed <i class="tent"></i>Tentative</span></div>' +
      '<div class="wc-grid7">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (n) { return '<span class="wc-dow">' + n + '</span>'; }).join('');
    for (var i = 0; i < 42; i++) {
      var c = new Date(startCell.getFullYear(), startCell.getMonth(), startCell.getDate() + i), k = ymd(c), list = byDay[k] || [];
      if (i === 35 && c.getMonth() !== m) break;
      h += '<div class="wc-cell' + (c.getMonth() !== m ? ' out' : '') + (k === todayK ? ' today' : '') + '" data-wc="day" data-date="' + k + '" title="Add something on ' + esc(c.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + '">' +
        '<span class="wc-dnum">' + c.getDate() + '</span>' +
        list.slice(0, 3).map(function (it) {
          return '<button type="button" class="wc-chip ' + (it.kind === 'consult' ? 'consult' : !it.confirmed ? 'tent' + (it.build ? ' build' : '') : it.build ? 'build' : 'mine') + '" data-wc="chip" data-id="' + esc(it.id) + '" title="' + esc(it.title) + '">' +
            (it.allDay ? '' : '<em>' + hm(it.start).replace(':00', '').replace(' ', '').toLowerCase() + '</em> ') + esc(it.title.replace(/^Consultation: /, '')) + '</button>';
        }).join('') + (list.length > 3 ? '<span class="wc-more">+' + (list.length - 3) + ' more</span>' : '') + '</div>';
    }
    return h + '</div><p class="wc-tip">Click a day to add something on it.</p></div>';
  }

  function draw() {
    var d = load(), all = items(), today = new Date(); today.setHours(0, 0, 0, 0);
    var list = all.filter(function (it) { return showPast ? it.end < today : it.end >= today; });
    if (showPast) list.reverse();
    var past = all.filter(function (it) { return it.end < today; }).length;
    var html = '<div class="ab-card-head"><h2>Work calendar</h2><div class="wc-head"><span class="ci-src">Consults from your leads, plus your own entries</span>' +
      '<button class="ab-mini" type="button" data-wc="add">+ Add entry</button></div></div>' +
      '<label class="wc-invite">Always invite <input type="text" id="wc-invite" placeholder="Email, or several separated by commas" value="' + esc(d.invite) + '"></label>' +
      '<p class="wc-invite-note">Added as guests when you click Add to Google Calendar. Google asks whether to send them the invitation when you save.</p>';
    html += monthGrid(all);
    if (editing) html += form(editing === 'new' ? null : editing);
    html += '<h3 class="wc-sub">' + (showPast ? 'Earlier' : 'Coming up') + '</h3>';
    if (!list.length) html += '<p class="wc-empty">' + (showPast ? 'Nothing earlier.' : 'Nothing coming up. Consults show here once a lead has a consult date, and your own entries once you add them.') + '</p>';
    var lastDay = '';
    list.forEach(function (it) {
      var k = ymd(it.start); if (k !== lastDay) { html += '<h3 class="wc-day">' + dayLabel(it.start) + '</h3>'; lastDay = k; }
      var sent = d.sent[it.id];
      html += '<div class="wc-item ' + it.kind + (it.build ? ' build' : '') + (it.confirmed ? '' : ' tent') + '" id="wc-' + esc(it.id).replace(/[^\w-]/g, '') + '"><div class="wc-time-col">' + (it.multi ? (it.allDay ? 'All day' : hm(it.start)) + '<small>through ' + it.end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (it.allDay ? '' : ', ' + hm(it.end)) + '</small>' : it.allDay ? 'All day' : hm(it.start) + '<small>' + hm(it.end) + '</small>') + '</div>' +
        '<div class="wc-main"><span class="wc-tag">' + (it.kind === 'consult' ? 'Consult' : (it.typeLabel ? esc(it.typeLabel) + ' &middot; ' : '') + (it.confirmed ? 'Confirmed' : 'Tentative &middot; planning')) + (it.project && it.kind === 'mine' && !it.build && it.title.indexOf(it.project) < 0 ? ' &middot; ' + esc(it.project) : '') + '</span><b>' + esc(it.title) + '</b>' +
        (it.location ? '<span class="wc-loc">' + esc(it.location) + '</span>' : '') + (it.notes && it.kind === 'mine' ? '<p class="wc-notes">' + esc(it.notes) + '</p>' : '') + '</div>' +
        '<div class="wc-act">' +
        (!it.confirmed ? '<button type="button" class="ab-mini ghost" data-wc="confirm" data-id="' + esc(it.id) + '">Confirm</button>' :
         sent ? '<span class="wc-sent">&#10003; Added to Google ' + esc(new Date(sent).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + '</span><button type="button" class="wc-link" data-wc="unsent" data-id="' + esc(it.id) + '">Undo</button>'
              : '<a class="ab-mini ghost wc-g" target="_blank" rel="noopener" href="' + esc(gcalLink(it)) + '" data-wc="gcal" data-id="' + esc(it.id) + '">Add to Google Calendar</a>') +
        (it.kind === 'mine' ? (it.confirmed && !sent ? '<button type="button" class="wc-link" data-wc="tentative" data-id="' + esc(it.id) + '">Back to tentative</button>' : '') + '<button type="button" class="wc-link" data-wc="edit" data-id="' + esc(it.id) + '">Edit</button><button type="button" class="wc-link" data-wc="del" data-id="' + esc(it.id) + '">Delete</button>'
                            : '<a class="wc-link" href="admin-lead.html?lead=' + encodeURIComponent(it.lead) + '">Lead</a>') +
        '</div></div>';
    });
    if (past || showPast) html += '<button type="button" class="wc-link wc-past" data-wc="past">' + (showPast ? '&larr; Back to upcoming' : 'Show earlier (' + past + ')') + '</button>';
    sec.innerHTML = html;
    var inv = document.getElementById('wc-invite');
    if (inv) inv.addEventListener('change', function () { var dd = load(); dd.invite = inv.value.trim(); save(dd); });
    var f = document.getElementById('wc-form');
    if (f) {
      var tog = function () { f.querySelectorAll('.wc-time').forEach(function (l) { l.hidden = f.allDay.checked; }); };
      f.allDay.addEventListener('change', tog); tog();
      f.type.addEventListener('change', function () { if (f.type.value === 'build') { f.allDay.checked = true; tog(); if (f.endDate.value <= f.date.value) f.endDate.focus(); } });
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var x = editing && editing.id ? editing : { id: uid() };
        ['title', 'date', 'endDate', 'start', 'end', 'location', 'notes'].forEach(function (k) { x[k] = f[k].value.trim(); }); x.allDay = f.allDay.checked; x.type = f.type.value; x.project = f.project.value; x.projectName = projName(x.project);
        if (!x.endDate || x.endDate < x.date) x.endDate = x.date;
        x.status = f.confirmed.checked ? 'confirmed' : 'tentative';
        var dd = load(), i = dd.entries.findIndex(function (y) { return y.id === x.id; });
        if (i >= 0) { dd.entries[i] = x; var old = Object.keys(dd.sent).filter(function (k) { return k === x.id; }); old.forEach(function (k) { delete dd.sent[k]; }); } else dd.entries.push(x);
        editing = null; save(dd);
      });
      f.title.focus();
    }
  }

  sec.addEventListener('click', function (e) {
    var b = e.target.closest('[data-wc]'); if (!b) return;
    var act = b.dataset.wc, id = b.dataset.id, d = load();
    if (act === 'gcal') { d.sent[id] = new Date().toISOString(); setTimeout(function () { save(d); }, 50); return; }   // link opens Google Calendar in a new tab
    e.preventDefault();
    if (act === 'chip') {
      e.stopPropagation();
      var it = items().filter(function (z) { return z.id === id; })[0]; if (!it) return;
      if (it.kind === 'mine') { editing = Object.assign({}, it.raw); draw(); var fm = document.getElementById('wc-form'); if (fm) fm.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      else { var row = document.getElementById('wc-' + id.replace(/[^\w-]/g, '')); if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' }); else location.href = 'admin-lead.html?lead=' + encodeURIComponent(it.lead); }
      return;
    }
    if (act === 'day') { editing = { date: b.dataset.date }; draw(); var fd = document.getElementById('wc-form'); if (fd) fd.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (act === 'prev' || act === 'next') { month.setMonth(month.getMonth() + (act === 'next' ? 1 : -1)); draw(); return; }
    if (act === 'today') { month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0); draw(); return; }
    if (act === 'confirm' || act === 'tentative') { var en = d.entries.filter(function (z) { return z.id === id; })[0]; if (en) { en.status = act === 'confirm' ? 'confirmed' : 'tentative'; save(d); } return; }
    if (act === 'add') { editing = 'new'; draw(); }
    else if (act === 'cancel') { editing = null; draw(); }
    else if (act === 'past') { showPast = !showPast; draw(); }
    else if (act === 'unsent') { delete d.sent[id]; save(d); }
    else if (act === 'edit') { editing = Object.assign({}, d.entries.find(function (x) { return x.id === id; })); draw(); sec.scrollIntoView({ behavior: 'smooth' }); }
    else if (act === 'del') {
      var x = d.entries.find(function (y) { return y.id === id; }); if (!x) return;
      if (!confirm('Delete "' + (x.title || 'this entry') + '" from your work calendar? If you already added it to Google Calendar, it stays there.')) return;
      d.entries = d.entries.filter(function (y) { return y.id !== id; }); delete d.sent[id]; save(d);
    }
  });

  function start() {
    var P = window.SRPortal;
    if (P && P.mode === 'live') P.api('projects').then(function (j) { projects = (j.projects || []).filter(function (q) { return q.id && q.id !== 'company'; }); draw(); }).catch(function () {});
    if (P && P.mode === 'live') P.api('leads').then(function (j) { leads = j.leads || []; draw(); }).catch(draw);
    draw();
  }
  if (window.SRPortal) start(); else document.addEventListener('sr-portal-ready', start);
  draw();
})();
