/* Admin: Client info page. Each card's Edit/Add button opens a form in the card and saves to the project.
   - Name, phone, email and job address live on the project itself (the same record as Edit people & setup).
   - Everything else is kept in the project's "info" section, which the server only gives to admins (clients never get it). */
(function () {
  var P = null, rec = null, info = {}, editing = {};
  // Written on the page for the Rusk kitchen before saving existed. Shown for that project only, until each card is first saved.
  var RUSK = {
    household: { prefers: 'Text', best: 'Weekday mornings', home: 'One dog (friendly, keep gate closed)' },
    access: { parking: 'Driveway OK; dumpster on right side', hours: '8 AM–5 PM, no Sundays', hoa: 'Approval not needed (interior only)', utilities: 'Water shutoff in garage; panel in laundry room', protect: 'Existing oak floors stay — cover full path' },
    vendors: [['Cabinets', 'Rosario “Rosie” Lyons · Lowe’s Holly Springs', 'Quote requested'], ['Countertops', 'Cary Granite', 'Appointment to schedule'], ['Tile supply', 'Traditions in Tile', 'After tile appointment'],
      ['Tile install', 'Parker’s Precision Tile', 'Bid in'], ['Paint', 'Residential Painting Services', 'Bid in'], ['Range hood', 'Hoodsly', 'Order at contract']].map(function (v, i) { return { id: 'r' + i, trade: v[0], who: v[1], status: v[2] }; })
  };
  var HOUSE = [['name', 'Primary contact'], ['phone', 'Phone'], ['prefers', 'Prefers', ['', 'Text', 'Call', 'Email']], ['email', 'Email'], ['address', 'Job address'], ['others', 'Other decision-makers'], ['best', 'Best times'], ['home', 'Kids / pets']];
  var ACCESS = [['entry', 'Entry'], ['code', 'Door / lockbox code'], ['parking', 'Parking'], ['hours', 'Work hours'], ['hoa', 'HOA'], ['utilities', 'Utilities'], ['protect', 'Protect']];
  var ON_PROJECT = ['name', 'phone', 'email', 'address'];

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function first(n) { return String(n || '').trim().split(' ')[0]; }
  function myName() { return first(String(P.me && (P.me.name || P.me.email) || 'Ashley').split('@')[0]).replace(/^./, function (c) { return c.toUpperCase(); }); }
  function saved(section, empty) { return info[section] || (P.project === 'rusk' && RUSK[section]) || empty; }

  function household() {
    var h = Object.assign({}, saved('household', {}));
    if (rec) {
      var c = (rec.clients || [])[0] || {};
      h.name = c.name || ''; h.phone = c.phone || ''; h.email = c.email || ''; h.address = rec.address || '';
      if (h.others === undefined) h.others = (rec.clients || []).slice(1).map(function (x) { return x.name; }).filter(Boolean).join(', ');
    }
    return h;
  }

  /* ---------- showing ---------- */
  function rows(fields, v) {
    return fields.filter(function (f) { return f[0] !== 'prefers'; }).map(function (f) {
      var t = v[f[0]] ? esc(v[f[0]]) : '<span class="ci-none">Not added</span>';
      if (f[0] === 'phone' && v.prefers) t += ' <span class="ci-tag">Prefers ' + esc(v.prefers.toLowerCase()) + '</span>';
      if (f[0] === 'code' && v.code) t = '<span class="ci-hide">••••</span> <button class="ci-reveal" type="button">Show</button>';
      return '<dt>' + f[1] + '</dt><dd>' + t + '</dd>';
    }).join('');
  }
  function drawHead() {
    var h = household(), who = first(h.name) || 'client', q = [];
    var all = rec ? (rec.clients || []).map(function (c) { return c.name; }).filter(Boolean).join(' & ') : h.name;
    var meta = (P.doc && P.doc.meta) || {}, title = (rec && rec.name) || meta.name || '';
    $('ci-name').textContent = all || title || 'Client info';
    $('ci-sub').textContent = [title, h.address, (rec && rec.phase) || meta.phase].filter(Boolean).join(' · ');
    if (h.phone) q.push(['sms:' + h.phone.replace(/[^\d+]/g, ''), 'Text ' + who]);
    if (h.email) q.push(['mailto:' + h.email, 'Email ' + who]);
    if (h.address) q.push(['https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(h.address), 'Directions']);
    $('ci-quick').innerHTML = q.map(function (x) { return '<a class="ci-btn" href="' + esc(x[0]) + '"' + (x[0].indexOf('http') === 0 ? ' target="_blank" rel="noopener"' : '') + '>' + esc(x[1]) + '</a>'; }).join('');
  }
  function drawHouse() { $('ci-house').innerHTML = rows(HOUSE, household()); }
  function drawAccess() { $('ci-access').innerHTML = rows(ACCESS, saved('access', {})); }
  function drawVendors() {
    var v = saved('vendors', []);
    $('ci-vendors').innerHTML = v.length ? v.map(function (x) {
      return '<li data-id="' + esc(x.id) + '"><b>' + esc(x.trade) + '</b><span>' + esc(x.who) + '</span><i>' + esc(x.status) + '</i><div><button class="ab-x" type="button" data-edit>Edit</button> <button class="ab-x" type="button" data-del>Remove</button></div></li>';
    }).join('') : '<li class="ap-empty">No vendors yet.</li>';
  }
  function drawSizes() {
    var v = info.measures || [];
    $('ci-sizes').innerHTML = v.length ? v.map(function (x) {
      return '<li data-id="' + esc(x.id) + '"><b>' + esc(x.what) + '</b><span>' + esc(x.size) + '</span><i>' + esc(x.from) + '</i><div><button class="ab-x" type="button" data-edit>Edit</button> <button class="ab-x" type="button" data-del>Remove</button></div></li>';
    }).join('') : '<li class="ap-empty">None yet. Add floors, countertops, tile areas or room sizes.</li>';
  }
  function drawNotes() {
    var n = info.notes || [];
    $('ci-notes').innerHTML = n.length ? n.map(function (x) {
      return '<li data-id="' + esc(x.id) + '"><span class="ci-who">' + esc(x.by) + ' &middot; ' + new Date(x.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '</span> <button class="ab-x" type="button" data-del>Delete</button><p>' + esc(x.text) + '</p></li>';
    }).join('') : '<li class="ap-empty">No notes yet.</li>';
  }

  /* ---------- project & money, files & links, activity: read from what the other pages saved ---------- */
  function money(n) { n = Number(n) || 0; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function day(d) { return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }
  function page(p) { return 'admin-' + p + '.html?project=' + encodeURIComponent(P.project); }
  function safe(u) { return /^(https?:\/\/|\/api\/portal\/)/i.test(u || '') ? u : ''; }
  function out(u, t) { return '<a class="ci-link" href="' + esc(u) + '"' + (/^admin-/.test(u) ? '' : ' target="_blank" rel="noopener"') + '>' + t + '</a>'; }
  function drawMoney() {
    var d = P.doc || {}, est = d.estimate, req = d.estimateRequests || {}, con = d.contract, inv = d.invoices || [], cos = (d.upgrades && d.upgrades.cos) || [], r = [];
    var sum = ((est && est.items) || []).filter(function (x) { return !x.removed && !x.heading; }).reduce(function (t, x) { return t + (Number(x.price) || 0); }, 0);
    var state = !est ? '' : req.approved ? 'Approved ' + (req.approved.at ? day(req.approved.at) : '') : est.status === 'shared' ? 'Shared, not approved yet' : 'Draft';
    var total = sum || (rec && rec.total) || 0;
    r.push(['Estimate', (total ? '<b>' + money(total) + '</b>' : 'Not started') + (state ? ' <span class="ci-tag' + (req.approved ? ' ok' : '') + '">' + state + '</span>' : '') + ' ' + out(page('estimate'), 'Open') + (est && safe(est.qbLink) ? ' ' + out(est.qbLink, 'QuickBooks') : '')]);
    r.push(['Contract', (d.contractSignature ? 'Signed ' + esc(d.contractSignature.date || '') : con && con.status === 'sent' ? 'Sent, not signed yet' : con ? 'Draft' : 'Not started') + (con && con.f && Number(con.f.total) ? ' &middot; ' + money(con.f.total) : '') + ' ' + out(page('contract'), 'Open')]);
    inv.forEach(function (x) { r.push([x.title, money(x.amount) + ' <span class="ci-tag' + (x.status === 'paid' ? ' ok' : '') + '">' + (x.status === 'paid' ? 'Paid' : x.status === 'sent' ? 'Due' + (x.due ? ' ' + esc(x.due) : '') : 'Not sent') + '</span>']); });
    r.push(['Billing', (inv.length ? '<b>' + money(inv.filter(function (x) { return x.status === 'paid'; }).reduce(function (t, x) { return t + (Number(x.amount) || 0); }, 0)) + '</b> paid so far' : 'No invoices added yet') + ' ' + out(page('invoices'), 'Open')]);
    r.push(['Client upgrades so far', cos.length ? '<b>+' + money(cos.reduce(function (t, x) { return t + (Number(x.amt) || 0); }, 0)) + '</b> &middot; ' + cos.map(function (x) { return esc(x.title); }).join(', ') : 'None']);
    var start = (d.dates || []).filter(function (x) { return x.sop === 'start' && x.date; })[0];
    r.push(['Target start', (start ? day(start.date + 'T12:00:00') + (start.approx && !start.pinned ? ' (approx.)' : '') : 'Not set') + ' ' + out(page('dates'), 'Key dates')]);
    $('ci-money').innerHTML = r.map(function (x) { return '<dt>' + esc(x[0]) + '</dt><dd>' + x[1] + '</dd>'; }).join('');
  }
  function drawLinks() {
    var d = P.doc || {}, est = d.estimate || {}, a = [], seen = {};
    var drive = rec && rec.drive ? (/^https?:/i.test(rec.drive) ? rec.drive : 'https://' + rec.drive) : '';
    if (drive) a.push([drive, 'Drive project folder', 'Google Drive']);
    if (est.qbLink) a.push([est.qbLink, 'QuickBooks estimate', 'QuickBooks']);
    if (est.pdf) a.push([est.pdf.url, est.pdf.name, 'Estimate page']);
    (est.plans || []).forEach(function (f) { a.push([f.url, f.name, 'Plans']); });
    (d.files || []).forEach(function (f) { a.push([f.url, f.name, f.folder || 'Files']); });
    a = a.filter(function (x) { if (!safe(x[0]) || seen[x[2] === 'Plans' ? x[1] : x[0]]) return false; seen[x[0]] = seen[x[1]] = 1; return true; });
    function row(u, n, w, id) { return '<li' + (id ? ' data-id="' + esc(id) + '"' : '') + '><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(n) + '</a><span>' + esc(w) + (id ? ' <button class="ab-x" type="button" data-edit>Edit</button> <button class="ab-x" type="button" data-del>Remove</button>' : '') + '</span></li>'; }
    var html = a.map(function (x) { return row(x[0], x[1], x[2]); }).concat((info.links || []).filter(function (x) { return safe(x.url); }).map(function (x) { return row(x.url, x.name, x.note, x.id); })).join('');
    $('ci-links').innerHTML = html || '<li class="ap-empty">No files or links yet.</li>';
  }
  // Older things (before activity was logged one by one) come from what was saved: picks, messages, signatures, emails.
  var showAll = false;
  function drawActivity() {
    var d = P.doc || {}, log = d.activity || [], a = [], done = {}, m;
    function add(at, text, dayOnly) { var t = +new Date(at); if (t) a.push({ t: t, text: text, dayOnly: dayOnly }); }
    log.forEach(function (x) { if (x.board) done[x.board] = 1; add(x.at, '<b>' + esc(first(x.who)) + '</b> &middot; ' + esc(x.text)); });
    var who = '<b>' + esc(first(household().name) || 'Client') + '</b> &middot; ', when = d.choiceDates || {}, up = {};
    ((d.upgrades && d.upgrades.cos) || []).forEach(function (x) { up[x.board] = x.amt; });
    (d.boards || []).forEach(function (b) {
      if (done[b.id] || !when[b.id]) return;
      var picks = window.SRPicks(b, (d.choices || {})[b.id]); if (!picks.length) return;
      var t = new Date(when[b.id] + ', ' + new Date().getFullYear() + ' 12:00'); if (t - Date.now() > 2 * 864e5) t.setFullYear(t.getFullYear() - 1); // saved without a year
      add(t, who + 'Chose ' + esc(b.name) + ': ' + picks.map(function (p) { return esc((b.many ? p.qty + ' x ' : '') + (p.o.name || 'Option ' + p.o.letter)); }).join(', ') + (up[b.id] ? ' (upgrade +' + money(up[b.id]) + ')' : ''), true);
    });
    (d.messages || []).forEach(function (x) { add(x.at, '<b>' + esc(first(x.name)) + '</b> &middot; ' + (x.from !== 'client' ? 'Sent a message' : x.link ? 'Suggested a link' : 'Sent a message') + (x.topic ? ' (' + esc(x.topic) + ')' : '')); });
    (d.emailLog || []).forEach(function (x) { if (x.sent) add(x.at, '<b>' + esc(first(String(x.by || '').split('@')[0]).replace(/^./, function (c) { return c.toUpperCase(); })) + '</b> &middot; Emailed: ' + esc(x.subject)); });
    ((rec && rec.clients) || []).forEach(function (c) { if (c.firstLogin) add(c.firstLogin, '<b>' + esc(first(c.name || c.email)) + '</b> &middot; Signed in for the first time'); });
    if ((m = (d.estimateRequests || {}).approved)) add(m.at, '<b>' + esc(first(m.name)) + '</b> &middot; Approved the estimate');
    if ((m = d.contractSignature)) add(m.at, '<b>' + esc(first(m.name)) + '</b> &middot; Signed the contract');
    a.sort(function (x, y) { return y.t - x.t; });
    $('ci-activity').innerHTML = (showAll ? a : a.slice(0, 15)).map(function (x) {
      return '<li><b>' + day(x.t) + (x.dayOnly ? '' : ', ' + new Date(x.t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) + '</b> ' + x.text + '</li>';
    }).join('') || '<li class="ap-empty">Nothing yet.</li>';
    $('ci-activity-all').hidden = showAll || a.length <= 15;
  }
  function drawRest() { drawMoney(); drawLinks(); drawActivity(); }

  /* ---------- saving ---------- */
  // Reads the latest copy first and changes just one card, so Ashley and Greg don't overwrite each other's cards.
  function saveInfo(section, change) {
    return P.api('project/' + P.project).then(function (doc) {
      var latest = doc.info || {}; info = latest;
      var next = Object.assign({}, latest); next[section] = change(saved(section, section !== 'household' && section !== 'access' ? [] : {}));
      return P.api('project/' + P.project + '/info', { method: 'PUT', body: JSON.stringify(next) }).then(function () { info = next; });
    });
  }
  function loadProject() {
    return P.api('projects').then(function (j) { rec = (j.projects || []).filter(function (x) { return x.id === P.project; })[0] || null; });
  }
  function saveHouse(v) {
    var extra = {}; Object.keys(v).forEach(function (k) { if (!rec || ON_PROJECT.indexOf(k) < 0) extra[k] = v[k]; });
    var was = household(), people = rec && ON_PROJECT.some(function (k) { return v[k] !== (was[k] || ''); });
    return (people ? loadProject().then(function () {
      var list = (rec.clients || []).slice(); list[0] = Object.assign({}, list[0], { name: v.name, phone: v.phone, email: v.email });
      return P.api('projects', { method: 'POST', body: JSON.stringify(Object.assign({}, rec, { address: v.address, clients: list })) });
    }).then(loadProject) : Promise.resolve()).then(function () { return saveInfo('household', function (h) { return Object.assign({}, h, extra); }); });
  }

  /* ---------- the form inside a card ---------- */
  // Puts a form in place of `body`. save(values) returns a promise; the form stays open with what was typed if it fails.
  function openForm(key, body, fields, values, save, o) {
    if (editing[key]) return; editing[key] = true;
    var btn = o.btn, f = document.createElement('form'); f.className = 'ci-form'; f.noValidate = true;
    f.innerHTML = fields.map(function (x) {
      var v = values[x[0]] || '';
      return '<label>' + x[1] + (x[2] ? '<select name="' + x[0] + '">' + x[2].map(function (t) { return '<option value="' + t + '"' + (t === v ? ' selected' : '') + '>' + (t || 'No preference') + '</option>'; }).join('') + '</select>'
        : '<input type="text" name="' + x[0] + '" maxlength="' + (x[0] === 'name' ? 100 : x[0] === 'phone' ? 40 : x[0] === 'email' ? 150 : x[0] === 'url' ? 1000 : 200) + '" autocomplete="off"' + (x[0] === 'phone' ? ' inputmode="tel"' : x[0] === 'email' ? ' inputmode="email"' : '') + ' value="' + esc(v) + '">') + '</label>';
    }).join('') + (o.hint ? '<p class="ci-src">' + o.hint + '</p>' : '') + '<p class="ci-err" role="alert" hidden></p><div><button class="sr-btn" type="submit">Save</button> <button class="sr-btn ghost" type="button">Cancel</button></div>';
    body.after(f); body.hidden = !o.keep; btn.hidden = true;
    function close() { f.remove(); body.hidden = false; btn.hidden = false; editing[key] = false; }
    function fail(t) { var e = f.querySelector('.ci-err'); e.textContent = t; e.hidden = false; }
    f.querySelector('button[type=button]').onclick = close;
    f.onsubmit = function (e) {
      e.preventDefault();
      var v = {}; fields.forEach(function (x) { v[x[0]] = f.elements[x[0]].value.trim(); });
      var bad = o.check && o.check(v); if (bad) { fail(bad); return; }
      var s = f.querySelector('[type=submit]'); s.disabled = true; s.textContent = 'Saving…';
      save(v).then(function () { close(); o.done(); }).catch(function (x) { console.warn(x); s.disabled = false; s.textContent = 'Save'; fail('That didn’t save. Check your connection and try again.'); });
    };
    f.elements[fields[0][0]].focus();
  }
  function vendorForm(x) {
    openForm('vendors', $('ci-vendors'), [['trade', 'Trade'], ['who', 'Who'], ['status', 'Where it stands']], x || {}, function (v) {
      return saveInfo('vendors', function (list) {
        return x ? list.map(function (y) { return y.id === x.id ? Object.assign({}, y, v) : y; }) : list.concat([Object.assign({ id: uid() }, v)]);
      });
    }, { btn: $('ci-vendor-add'), keep: !x, check: function (v) { return v.trade || v.who ? '' : 'Add a trade or a name.'; }, done: drawVendors });
  }
  function sizeForm(x) {
    openForm('measures', $('ci-sizes'), [['what', 'What (kitchen floor, hall bath tile)'], ['size', 'Size (142 sq ft, 11\u20324\u2033 x 9\u20328\u2033)'], ['from', 'Where it came from (plan, site survey)']], x || {}, function (v) {
      return saveInfo('measures', function (list) { return x ? list.map(function (y) { return y.id === x.id ? Object.assign({}, y, v) : y; }) : list.concat([Object.assign({ id: uid() }, v)]); });
    }, { btn: $('ci-size-add'), keep: !x, check: function (v) { return v.what && v.size ? '' : 'Add what was measured and its size.'; }, done: drawSizes });
  }
  function linkForm(x) {
    openForm('links', $('ci-links'), [['name', 'Name'], ['url', 'Link'], ['note', 'Note']], x || {}, function (v) {
      if (!/^https?:\/\//i.test(v.url)) v.url = 'https://' + v.url;
      return saveInfo('links', function (list) { return x ? list.map(function (y) { return y.id === x.id ? Object.assign({}, y, v) : y; }) : list.concat([Object.assign({ id: uid() }, v)]); });
    }, { btn: $('ci-link-add'), keep: !x, done: drawLinks, check: function (v) {
      if (!v.name || !v.url) return 'Add a name and a link.';
      return /\s/.test(v.url) || /^(?!https?:)[a-z][a-z0-9+.-]*:(?!\d)/i.test(v.url) || !/\./.test(v.url) ? 'Check the link. It should start with https://' : '';
    } });
  }
  function remove(section, e, draw, label) {
    var li = e.target.closest('[data-id]'); if (!li || !confirm(label)) return;
    var id = li.dataset.id;
    saveInfo(section, function (list) { return list.filter(function (x) { return x.id !== id; }); }).then(draw).catch(function () { alert('That didn’t save. Check your connection and try again.'); });
  }

  function wire() {
    $('ci-house-edit').onclick = function () {
      openForm('house', $('ci-house'), HOUSE, household(), saveHouse, { btn: this,
        hint: rec ? 'The email here is also who can sign in to the portal. Changing it doesn’t send an invite.' : '',
        check: function (v) { return !v.name ? 'Add the primary contact’s name.' : v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email) ? 'Check the email address.' : ''; },
        done: function () { drawHouse(); drawHead(); document.dispatchEvent(new Event('sr-client-saved')); } });
    };
    $('ci-access-edit').onclick = function () {
      openForm('access', $('ci-access'), ACCESS, saved('access', {}), function (v) { return saveInfo('access', function () { return v; }); }, { btn: this, done: drawAccess });
    };
    $('ci-access').onclick = function (e) {
      var b = e.target.closest('.ci-reveal'); if (!b) return;
      var on = b.textContent === 'Hide'; b.previousElementSibling.textContent = on ? '••••' : saved('access', {}).code; b.textContent = on ? 'Show' : 'Hide';
    };
    $('ci-vendor-add').onclick = function () { vendorForm(null); };
    $('ci-vendors').onclick = function (e) {
      if (e.target.closest('[data-del]')) return remove('vendors', e, drawVendors, 'Remove this vendor?');
      if (e.target.closest('[data-edit]')) { var id = e.target.closest('[data-id]').dataset.id; vendorForm(saved('vendors', []).filter(function (x) { return x.id === id; })[0]); }
    };
    $('ci-size-add').onclick = function () { sizeForm(null); };
    $('ci-sizes').onclick = function (e) {
      if (e.target.closest('[data-del]')) return remove('measures', e, drawSizes, 'Remove this measurement?');
      if (e.target.closest('[data-edit]')) { var id = e.target.closest('[data-id]').dataset.id; sizeForm((info.measures || []).filter(function (x) { return x.id === id; })[0]); }
    };
    $('ci-link-add').onclick = function () { linkForm(null); };
    $('ci-links').onclick = function (e) {
      if (e.target.closest('[data-del]')) return remove('links', e, drawLinks, 'Remove this link?');
      if (e.target.closest('[data-edit]')) { var id = e.target.closest('[data-id]').dataset.id; linkForm((info.links || []).filter(function (x) { return x.id === id; })[0]); }
    };
    $('ci-activity-all').onclick = function () { showAll = true; drawActivity(); };
    $('ci-notes').onclick = function (e) { if (e.target.closest('[data-del]')) remove('notes', e, drawNotes, 'Delete this note?'); };
    $('ci-note-add').onclick = function () {
      var b = this, t = $('ci-note'), text = t.value.trim(); if (!text) { t.focus(); return; }
      b.disabled = true; $('ci-note-err').hidden = true;
      saveInfo('notes', function (n) { return [{ id: uid(), by: myName(), at: new Date().toISOString(), text: text }].concat(n); })
        .then(function () { t.value = ''; drawNotes(); }).catch(function () { $('ci-note-err').hidden = false; }).then(function () { b.disabled = false; });
    };
  }

  function start() {
    P = window.SRPortal;
    if (!P || P.mode !== 'live') return;
    info = (P.doc && P.doc.info) || {};
    loadProject().then(function () {
      drawHead(); drawHouse(); drawAccess(); drawVendors(); drawSizes(); drawNotes(); drawRest(); wire();
      document.querySelectorAll('.ci-wait').forEach(function (b) { b.disabled = false; });
    }).catch(function () { $('ci-house').innerHTML = '<dd class="ci-err">Couldn’t load the client’s details. Refresh the page to try again.</dd>'; });
  }
  if (window.SRPortal) start(); else document.addEventListener('sr-portal-ready', start);
})();
