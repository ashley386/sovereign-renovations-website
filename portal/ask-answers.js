/* Works out answers for the admin "Ask about any project" box (ask.js draws it).
   There is no AI here and nothing leaves the portal: it reads what's saved, spots which project and which kind of
   question it is, and lists what it finds with a link to the page it came from. When it can't tell, it says so and
   shows the closest matches. SRAsk.answer(question, data, { project, now }) -> { heard, notes, groups, matches, need } */
(function (root) {
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function set(s) { var o = Object.create(null); s.split(/\s+/).forEach(function (w) { if (w) o[w] = 1; }); return o; }

  /* ---------- words ---------- */
  // Words in a project's name that don't tell one project from another
  var GENERIC = set('kitchen bath bathroom bathrooms kitchens baths primary hall powder room rental house home remodel renovation project projects master guest suite laundry the and of add on');
  // Names that are also everyday words only count as a name when written with a capital
  var COMMON = set('will may mark bill art rich sue hope joy grace price park hill stone wood wells glass white brown green black gray grey young best long short case page day rose lane banks fields brooks cook baker carpenter painter summers winters frost snow bell ball ford marsh');
  var STOP = set('a an the and or of to for in on at by from with about into as is are was were be been being am do does did done has have had having can could would should will shall may might must i me my we us our you your he him his she her hers they them their theirs it its this that these those there here what whats which who whos whom whose when whens where wheres why how hows any anything all every everything each some something much many more most other so if then than but not no yes yet still already just now ever get gets got getting give show tell find look see know let lets please thanks thank hey hi ok okay need needs needed left else also up out off over s t d ll re ve m go going want wants like right currently current latest last next new far over been client clients customer customers homeowner homeowners job jobs project projects greg ashley portal info information details detail list right say hasnt havent hadnt isnt arent wasnt werent didnt doesnt dont wont cant im ive theyve theyre id until since before after while because lead leads send sent follow followup followed ghosted upcoming soon');
  var SYN = { fridge: ['refrigerator'], refrigerator: ['fridge'], hardware: ['knob', 'pull'], knob: ['hardware'], pull: ['hardware'], handle: ['hardware', 'pull'], counter: ['countertop'], countertop: ['counter', 'quartz', 'granite'], stove: ['range'], range: ['stove', 'hood'], lighting: ['light', 'sconce', 'pendant'], light: ['lighting', 'sconce', 'pendant'], floor: ['flooring', 'lvp'], flooring: ['floor', 'lvp'], cabinet: ['cabinetry'], cabinetry: ['cabinet'], cab: ['cabinet'], cabs: ['cabinet'], loo: ['toilet'], toilet: ['commode'], tap: ['faucet'], paint: ['color'], walkthrough: ['walk'] };

  function norm(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/'s\b/g, '').replace(/'/g, '').replace(/[^a-z0-9$%.@]+/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim(); }
  function stem(w) { return w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 4 && /(sh|ch|x|ss)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w; }
  function words(s) { var n = norm(s); return n ? n.split(' ') : []; }
  function has(text, w) { // does any word of the text start with this word?
    var t = ' ' + norm(text) + ' ', opts = [stem(w)].concat(SYN[stem(w)] || []);
    return opts.some(function (o) { return t.indexOf(' ' + o) >= 0; });
  }
  function hitsAll(text, ws) { return ws.length > 0 && ws.every(function (w) { return has(text, w); }); }
  function hitsAny(text, ws) { return ws.some(function (w) { return has(text, w); }); }
  function pickBy(list, ws, textOf) { // everything matching all the words; failing that, any of them
    if (!ws.length) return [];
    var a = list.filter(function (x) { return hitsAll(textOf(x), ws); }), own = ws.filter(function (w) { return !GENERIC[w]; });
    ws = own.length ? own : ws; // "hall bath tile": the tile matters more than the room
    return a.length ? a : list.filter(function (x) { return hitsAny(textOf(x), ws); });
  }
  function near(a, b, max) { // typing slips: one letter wrong, missing, extra or swapped (two for long words)
    if (Math.abs(a.length - b.length) > max) return false;
    var p2 = null, p = [], c, i, j;
    for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) {
      c = [i];
      for (j = 1; j <= b.length; j++) {
        c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1);
      }
      p2 = p; p = c;
    }
    return p[b.length] <= max;
  }

  /* ---------- dates and money ---------- */
  function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function addDays(iso, n) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); }
  function nice(iso, today) {
    var p = String(iso || '').slice(0, 10).split('-'); if (p.length !== 3 || !+p[0]) return '';
    var d = new Date(+p[0], +p[1] - 1, +p[2], 12);
    return DOW[d.getDay()] + ', ' + MON[d.getMonth()] + ' ' + d.getDate() + (today && p[0] !== today.slice(0, 4) ? ', ' + p[0] : '');
  }
  // Saved times ("2027-01-05T19:00:00Z") are shown as the day it was here
  function localDay(at) { if (!at) return ''; if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at; var d = new Date(at); return isNaN(d) ? '' : d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  function clock(hm) { var p = String(hm || '').split(':'); if (p.length < 2) return ''; var h = +p[0]; return (h % 12 || 12) + (p[1] === '00' ? '' : ':' + p[1]) + (h < 12 ? ' AM' : ' PM'); }
  function money(n) { n = Math.round((Number(n) || 0) * 100) / 100; return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function sum(list, f) { return list.reduce(function (t, x) { return t + (Number(f(x)) || 0); }, 0); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function arr(v) { return Array.isArray(v) ? v.filter(Boolean) : []; }
  function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; }

  function windowOf(s, today) {
    var d = new Date(today + 'T12:00:00'), dow = d.getDay(), m;
    if (/\btoday\b|\btonight\b/.test(s)) return { from: today, to: today, label: 'today' };
    if (/\btomorrow\b/.test(s)) return { from: addDays(today, 1), to: addDays(today, 1), label: 'tomorrow' };
    if (/\bnext week\b/.test(s)) { var mon = addDays(today, (8 - dow) % 7 || 7); return { from: mon, to: addDays(mon, 6), label: 'next week (' + nice(mon) + ' to ' + nice(addDays(mon, 6)) + ')' }; }
    if (/\bthis week\b|\bthe week\b/.test(s)) return { from: today, to: addDays(today, 7), label: 'the next 7 days' };
    if (/\bnext month\b/.test(s)) { var a = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12), b = new Date(d.getFullYear(), d.getMonth() + 2, 0, 12); return { from: ymd(a), to: ymd(b), label: 'in ' + MONTHS[a.getMonth()].replace(/^./, up) }; }
    if (/\bthis month\b/.test(s)) return { from: today, to: ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)), label: 'the rest of this month' };
    for (var i = 0; i < 12; i++) {
      if (!new RegExp('\\b' + (i === 4 ? '(in|for|during|by) may' : MONTHS[i]) + '\\b').test(s)) continue;
      var y = d.getFullYear() + (i < d.getMonth() ? 1 : 0); m = new Date(y, i + 1, 0, 12);
      return { from: ymd(new Date(y, i, 1, 12)), to: ymd(m), label: 'in ' + MONTHS[i].replace(/^./, up) + ' ' + y };
    }
    return null;
  }
  function up(c) { return c.toUpperCase(); }

  /* ---------- reading a project ---------- */
  function D(p) { return p.doc || {}; }
  function link(p, page) { return 'admin-' + page + '.html?project=' + encodeURIComponent(p.id); }
  function boards(p) { return arr(D(p).boards).filter(function (b) { return b.status === undefined || b.status === 'sent'; }); }
  function picks(b, c) { // same rules as SRPicks in project-nav.js
    var o = arr(b.options);
    if (b.many && c && typeof c === 'object') return o.filter(function (x) { return Number(c[x.id]) > 0; }).map(function (x) { return { o: x, qty: Math.min(999, Math.round(Number(c[x.id]))) || 1 }; });
    var x = o.filter(function (y) { return y.id === c; })[0] || (typeof c === 'number' ? o[c] : null);
    return x ? [{ o: x, qty: Number(x.qty) || 1 }] : [];
  }
  function picked(p, b) { return picks(b, (D(p).choices || {})[b.id]); }
  function unpicked(p) { return boards(p).filter(function (b) { return !picked(p, b).length; }); }
  function orders(p) { // same rules as the Orders page
    var o = D(p).orders || {}, st = o.items || {}, out = [];
    arr(D(p).boards).forEach(function (b) {
      if (b.status !== 'sent') return;
      var ps = picked(p, b);
      if (b.many) {
        arr(b.options).forEach(function (x) {
          var s = st[b.id + ':' + x.id] || {}, k = ps.filter(function (y) { return y.o.id === x.id; })[0], started = !!(s.status && s.status !== 'todo');
          if (k || started) out.push(orow(b, x, s, s.qty != null ? s.qty : k && k.qty, started && (!k || !!(s.choice && s.choice !== x.id + 'x' + k.qty))));
        });
      } else if (ps[0]) { var s = st[b.id] || {}; out.push(orow(b, ps[0].o, s, s.qty != null ? s.qty : ps[0].o.qty, !!(s.choice && s.choice !== ps[0].o.id && s.status && s.status !== 'todo'))); }
    });
    return out.concat(arr(o.extra).map(function (x) { return Object.assign({}, x, { status: x.status || 'todo', qty: Number(x.qty) || 1, cost: Number(x.cost) || 0 }); }));
  }
  function orow(b, x, s, qty, changed) {
    return { item: b.name || '', group: b.group || '', choice: x.name || '', details: x.details || '', vendor: s.vendor != null ? s.vendor : x.vendor || '', qty: Number(qty) || 1, cost: Number(s.cost != null ? s.cost : x.cost) || 0,
      status: s.status || 'todo', orderNo: s.orderNo || '', orderedAt: s.orderedAt || '', receivedAt: s.receivedAt || '', note: s.note || '', changed: changed };
  }
  function dates(p) { return arr(D(p).dates).slice().sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : 1; }); }
  function startOf(p) {
    var d = dates(p);
    return d.filter(function (x) { return x.sop === 'start' && x.date; })[0] || d.filter(function (x) { return x.date && /construction start|demo/i.test(x.what || ''); })[0] || null;
  }
  function est(p) {
    var e = D(p).estimate; if (!e) return null;
    var r = D(p).estimateRequests || {}, items = arr(e.items).filter(function (x) { return !x.removed && !x.heading; });
    return { items: items, total: sum(items, function (x) { return x.price; }), shared: e.status === 'shared', approved: r.approved || null, asks: items.filter(function (x) { return ((r.items || {})[x.id] || {}).remove; }) };
  }
  function invoices(p, status) { return arr(D(p).invoices).filter(function (x) { return !status || (x.status || 'draft') === status; }); }
  function cos(p) { return arr((D(p).upgrades || {}).cos); }
  function first(p) { var c = arr(p.clients)[0]; return c && c.name ? c.name.split(' ')[0] : 'the client'; }
  function who(p) { return arr(p.clients).map(function (c) { return c.name; }).filter(Boolean).join(' & ') || p.who || ''; }

  function L(t, s, hot) { return { t: t, s: s || '', hot: !!hot }; }
  function G(p, lines, page, label) { return { title: p.name, lines: lines, href: p.setup ? link(p, page) : 'admin-home.html', link: p.setup ? label : 'All projects' }; }

  /* ---------- measurements ---------- */
  // Site survey and consult form answers that are sizes: field -> what it is
  var SIZES = { 'measure.size': 'Room size', 'measure.ceiling': 'Ceiling height', 'shower.size': 'Shower size', 'shower.wallSf': 'Shower wall tile sq ft', 'shower.tubSf': 'Tub surround tile sq ft', 'shower.glass': 'Shower glass', 'btile.floorSf': 'Floor sq ft', 'btile.accentSf': 'Accent wall / backsplash tile sq ft',
    'bfix.vanity': 'Vanity space', 'bfix.mirror': 'Mirror size', 'kcab.runs': 'Cabinet wall runs', 'kcab.island': 'Island size', 'ktops.topSf': 'Countertop sq ft', 'ktops.bsSf': 'Backsplash sq ft', 'kfloor.floorSf': 'Floor sq ft', 'scope.size': 'Room size', 'tops.topSf': 'Countertop sq ft', 'tops.bsSf': 'Backsplash sq ft', 'vanity.width': 'Vanity width' };
  var AREA = /(\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*\/?\s*(?:ft|feet|foot)\b\.?|sqft\b|sf\b|square\s+(?:ft|feet|foot|footage)\b)/i;
  function feet(s) { // 11'4" -> 11.33, 10 -> 10
    var m = /^\s*(\d+(?:\.\d+)?)\s*(?:'|ft\b\.?|feet\b)?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|''|in\b\.?|inches\b)?)?\s*$/i.exec(String(s).replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"'));
    return m && !/^\s*\d+(\.\d+)?\s*("|in)/i.test(String(s).replace(/[\u201d\u2033]/g, '"')) ? +m[1] + (m[2] ? +m[2] / 12 : 0) : 0;
  }
  function roomArea(v) { var p = String(v).replace(/\s*\([^)]*\)\s*$/, '').replace(/,\s*[^,x]*\bceilings?\s*$/i, '').split(/\s*(?:x|\u00d7|by)\s*/i); if (p.length !== 2) return 0; var a = feet(p[0]), b = feet(p[1]); return a >= 3 && b >= 3 && a <= 40 && b <= 40 ? Math.round(a * b) : 0; }
  function leadOf(p, c) { return p.lead || c.leads.filter(function (l) { return l.project === p.id; })[0]; }
  function formSizes(form, src) { // answers are "<room id>.<section>.<field>", or "<section>.<field>" on older visits
    var a = (form && form.answers) || {}, out = [];
    Object.keys(a).forEach(function (k) {
      var m = /^(?:([^.]+)\.)?([^.]+\.[^.]+)$/.exec(k), v = a[k]; if (!m || !SIZES[m[2]] || !v || typeof v === 'object') return;
      var room = m[1] ? a['room.' + m[1]] : null; if (m[1] && room === '') return; // a room taken off the visit
      out.push({ room: (room && (room.name || room.type)) || (form.room && !/ \+ /.test(form.room) ? form.room : ''), what: SIZES[m[2]], v: String(v).trim(), src: src });
    });
    return out;
  }
  function sizes(p, c) {
    var d = D(p), l = leadOf(p, c), x = (l && c.extra[l.id]) || {}, out = arr((d.info || {}).measures).map(function (m) { return { room: '', what: m.what, v: m.size, src: m.from ? 'Measurements, from ' + m.from : 'Measurements' }; });
    out = out.concat(formSizes(x.survey, 'site survey')); if (!x.survey || !out.length) out = out.concat(formSizes(x.consult, 'consult form, rough'));
    arr((d.estimate || {}).items).forEach(function (i) { if (i.removed) return; String(i.text || '').split(/\n/).concat(i.title || '').forEach(function (line) { if (AREA.test(line)) out.push({ room: '', what: 'Estimate, ' + (i.title || 'line'), v: '\u201c' + clip(line, 160) + '\u201d', src: 'estimate', text: line }); }); });
    boards(p).forEach(function (b) { if (AREA.test(b.note || '')) out.push({ room: '', what: 'Selection, ' + b.name, v: '\u201c' + clip(b.note, 160) + '\u201d', src: 'selection board note', text: b.group }); picked(p, b).forEach(function (k) { if (AREA.test(k.o.details || '') || (k.qty > 1 && /tile|floor|counter|backsplash|stone/i.test(b.name + ' ' + (b.group || '')))) out.push({ room: '', what: 'Selection, ' + b.name, v: AREA.test(k.o.details || '') ? clip(k.o.details, 120) : 'quantity ' + k.qty, src: AREA.test(k.o.details || '') ? 'selections' : 'selections, unit not saved', text: b.group }); }); });
    return out;
  }
  function sizeLine(m) { var v = m.v; if (/sq ft$/.test(m.what) && /^[\d,.]+$/.test(v)) return L([m.room, m.what.replace(/ sq ft$/, '')].filter(Boolean).join(', ') + ': ' + v + ' sq ft', 'from the ' + m.src); return L([m.room, m.what].filter(Boolean).join(', ') + ': ' + v, m.src === 'Measurements' || /^Measurements/.test(m.src) ? m.src : 'from the ' + m.src); }

  /* ---------- one answer per kind of question: (project, context) -> group or null ---------- */
  function dateLine(x, t) { return L((x.date ? nice(x.date, t) : 'Date to be decided') + ': ' + x.what, [x.time, x.who, x.approx && !x.pinned ? 'approximate' : '', x.note].filter(Boolean).join(' · ')); }
  function pickLine(p, b, cost) {
    var ps = picked(p, b);
    if (!ps.length) return L(b.name + ': not picked yet', b.due ? 'Due ' + nice(b.due) : '', true);
    return L(b.name + ': ' + ps.map(function (x) { return (b.many || x.qty > 1 ? x.qty + ' x ' : '') + (x.o.name || 'Option ' + (x.o.letter || '')); }).join(', '),
      [ps.length === 1 ? clip(ps[0].o.details, 120) : '', ps.length === 1 ? ps[0].o.vendor : '', cost ? 'our cost ' + money(sum(ps, function (x) { return (Number(x.o.cost) || 0) * x.qty; })) : ''].filter(Boolean).join(' · '));
  }
  function orderLine(r, t) {
    var st = { todo: 'to order', ordered: 'ordered' + (r.orderedAt ? ' ' + nice(localDay(r.orderedAt), t) : ''), received: 'received' + (r.receivedAt ? ' ' + nice(localDay(r.receivedAt), t) : '') }[r.status] || r.status;
    return L([r.item, r.choice].filter(Boolean).join(': ') + ' (' + st + ')', [r.qty > 1 ? 'qty ' + r.qty : '', r.vendor, r.cost ? money(r.cost * r.qty) : '', r.orderNo ? 'order # ' + r.orderNo : '', r.changed ? 'the client changed this after it was ordered' : '', r.note].filter(Boolean).join(' · '), r.changed);
  }
  function invLine(x) { return L((x.title || 'Invoice') + ': ' + money(x.amount) + ' (' + ({ paid: 'paid', sent: 'due' }[x.status] || 'not sent yet') + ')', [x.num ? '# ' + x.num : '', x.due && x.status !== 'paid' ? 'due ' + (/^\d{4}-\d\d-\d\d$/.test(x.due) ? nice(x.due) : x.due) : '', x.note].filter(Boolean).join(' · '), x.status === 'sent'); }
  function orderText(r) { return [r.item, r.group, r.choice, r.details, r.vendor, r.note].join(' '); }
  function boardText(p, b) { return [b.name, b.group].concat(picked(p, b).map(function (x) { return x.o.name + ' ' + (x.o.details || '') + ' ' + (x.o.vendor || ''); })).join(' '); }

  var A = {
    start: function (p, c) {
      var s = startOf(p); if (s) return G(p, [L((c.all ? '' : 'Construction start: ') + nice(s.date, c.t), [s.approx && !s.pinned ? 'approximate' : '', s.date < c.t ? 'this date has passed' : ''].filter(Boolean).join(' · '))], 'dates', 'Key dates');
      return G(p, [L('No start date saved')], 'dates', 'Key dates');
    },
    finish: function (p, c) {
      var d = dates(p).filter(function (x) { return x.sop === 'walk' || /walk.?through|finish|completion|complete\b/i.test(x.what || ''); });
      return G(p, d.length ? d.map(function (x) { return dateLine(x, c.t); }) : [L('No finish or walk-through date saved')], 'dates', 'Key dates');
    },
    dates: function (p, c) {
      var d = dates(p), w = c.win;
      if (w) d = d.filter(function (x) { return x.date && x.date >= w.from && x.date <= w.to; });
      else if (c.topic.length) { d = pickBy(d, c.topic, function (x) { return x.what + ' ' + (x.note || ''); }); if (!d.length) return null; }
      else d = d.filter(function (x) { return !x.date || x.date >= c.t; });
      var b = c.topic.length && !w ? [] : unpicked(p).filter(function (x) { return x.due && (w ? x.due >= w.from && x.due <= w.to : x.due >= c.t); });
      var lines = d.map(function (x) { return { k: x.date || '9999', l: dateLine(x, c.t) }; }).concat(b.map(function (x) { return { k: x.due, l: L(nice(x.due, c.t) + ': ' + x.name + ' selection due', 'not picked yet') }; }))
        .concat(c.cal.filter(function (e) { return e.project === p.id && inWin(e.date, e.endDate, c) && (w || !c.topic.length || hitsAny(calTitle(e), c.topic)); }).map(function (e) { return { k: e.date, l: calLine(e, c.t) }; }));
      lines.sort(function (a, z) { return a.k < z.k ? -1 : a.k > z.k ? 1 : 0; });
      if (lines.length) return G(p, lines.map(function (x) { return x.l; }), 'dates', 'Key dates');
      return c.all || c.topic.length ? null : G(p, [L(w ? 'Nothing on the schedule ' + w.label : 'No dates coming up')], 'dates', 'Key dates');
    },
    invoices: function (p, c) {
      var v = invoices(p), due = invoices(p, 'sent'), paid = invoices(p, 'paid');
      if (c.unpaid && c.all) return due.length ? G(p, due.map(invLine), 'invoices', 'Billing') : null;
      if (!v.length) return c.all ? null : G(p, [L('No invoices added yet')], 'invoices', 'Billing');
      var top = [L(money(sum(paid, amt)) + ' paid so far' + (due.length ? ', ' + money(sum(due, amt)) + ' still due' : ', nothing due right now'), '', due.length > 0)];
      if (c.when) dates(p).filter(function (x) { return x.date && /pay|deposit|invoice/i.test(x.what || ''); }).forEach(function (x) { top.push(dateLine(x, c.t)); });
      return G(p, top.concat((c.unpaid && due.length ? due : v).map(invLine)), 'invoices', 'Billing');
    },
    contract: function (p, c) {
      var k = D(p).contract, s = D(p).contractSignature;
      if (c.unsigned && (s || !k || k.status !== 'sent')) return c.all ? null : A.contract(p, Object.assign({}, c, { unsigned: false }));
      var total = k && k.f && Number(k.f.total) ? money(k.f.total) + (s || k.status === 'sent' ? '' : ' in the draft') : '';
      return G(p, [s ? L('Signed by ' + s.name + ' on ' + (nice(s.date, c.t) || s.stamp || 'a date not saved'), total) : k && k.status === 'sent' ? L('Sent, not signed yet', total, true) : L(k ? 'Draft, not sent yet' : 'Not started', total)], 'contract', 'Contract');
    },
    upgrades: function (p, c) {
      var u = cos(p); if (!u.length) return c.all ? null : G(p, [L('No upgrades chosen')], 'contract', 'Contract');
      return G(p, [L('+' + money(sum(u, function (x) { return x.amt; })) + ' in upgrades')].concat(u.map(function (x) { return L(x.title + ': +' + money(x.amt), [x.choice, x.date].filter(Boolean).join(' · ')); })), 'contract', 'Contract');
    },
    orders: function (p, c) {
      var r = orders(p), want = c.ordered; if (c.topic.length) { r = pickBy(r, c.topic, orderText); if (!r.length) return c.all ? null : notPicked(p, c) || G(p, [L('Nothing on the Orders page for ' + c.topic.join(' '))], 'orders', 'Orders'); }
      if (want && !(c.topic.length && !c.all)) r = r.filter(function (x) { return want === 'todo' ? x.status === 'todo' : want === 'received' ? x.status === 'received' : x.status !== 'todo' && (want !== 'way' || x.status === 'ordered'); });
      var wait = want === 'todo' && !c.topic.length ? unpicked(p).length : 0, extra = wait ? [L(plural(wait, 'selection') + ' still not picked, so not ready to order', '', false)] : [];
      if (!r.length) return c.all && !wait ? null : G(p, [L({ todo: 'Nothing waiting to be ordered', received: 'Nothing marked received', way: 'Nothing on order right now', ordered: 'Nothing marked ordered yet' }[want] || 'Nothing on the Orders page yet')].concat(extra), 'orders', 'Orders');
      var rank = { todo: 0, ordered: 1, received: 2 }; r.sort(function (a, b) { return (rank[a.status] || 0) - (rank[b.status] || 0); });
      var tot = want === 'todo' && r.length > 1 ? [L(r.length + ' to order, about ' + money(sum(r, function (x) { return x.cost * x.qty; })), 'at our cost', true)] : [];
      return G(p, tot.concat(r.map(function (x) { return orderLine(x, c.t); }), extra), 'orders', 'Orders');
    },
    selections: function (p, c) {
      var b = boards(p); if (c.topic.length) { b = pickBy(b, c.topic, function (x) { return boardText(p, x); }); if (!b.length) return c.all ? null : G(p, [L('No selection board matches “' + c.topic.join(' ') + '”')], 'boards', 'Selections'); }
      if (!b.length) return c.all ? null : G(p, [L('No selection boards sent yet')], 'boards', 'Selections');
      var open = b.filter(function (x) { return !picked(p, x).length; }), done = b.filter(function (x) { return picked(p, x).length; });
      if (c.missing) return open.length ? G(p, [L(open.length + ' of ' + b.length + ' not picked yet', '', true)].concat(open.map(function (x) { return L(x.name, x.due ? 'due ' + nice(x.due, c.t) + (x.due < c.t ? ', overdue' : '') : ''); })), 'boards', 'Selections') : c.all ? null : G(p, [L(b.length === 1 ? pickLine(p, b[0]).t : 'All ' + b.length + ' are picked')], 'boards', 'Selections');
      if (c.all && !c.topic.length) return G(p, [L(done.length + ' of ' + b.length + ' picked')], 'boards', 'Selections');
      return G(p, (b.length > 1 && !c.topic.length ? [L(done.length + ' of ' + b.length + ' picked')] : []).concat(done.concat(open).map(function (x) { return pickLine(p, x, c.cost); })), 'boards', 'Selections');
    },
    money: function (p, c) {
      var e = est(p), k = D(p).contract, lines = [];
      if (c.topic.length) {
        var it = e ? pickBy(e.items, c.topic, function (x) { return (x.title || '') + ' ' + (x.text || ''); }) : [], b = pickBy(boards(p), c.topic, function (x) { return boardText(p, x); });
        lines = it.map(function (x) { return L('Estimate line, ' + (x.title || clip(x.text, 60)) + ': ' + (x.price != null ? money(x.price) : 'no price'), x.title ? clip(x.text, 140) : ''); }).concat(b.map(function (x) { return pickLine(p, x, true); }));
        return lines.length ? G(p, lines, it.length ? 'estimate' : 'boards', it.length ? 'Estimate' : 'Selections') : c.all ? null : G(p, [L('Nothing priced for “' + c.topic.join(' ') + '”')], 'estimate', 'Estimate');
      }
      if (e && e.total) lines.push(L('Estimate: ' + money(e.total), e.approved ? 'approved by ' + e.approved.name + (e.approved.at ? ' ' + nice(localDay(e.approved.at), c.t) : '') : e.shared ? 'shared, not approved yet' : 'draft'));
      else if (e) lines.push(L('Estimate: started, no prices yet'));
      if (k && k.f && Number(k.f.total)) lines.push(L('Contract: ' + money(k.f.total), D(p).contractSignature ? 'signed' : k.status === 'sent' ? 'sent, not signed' : 'draft'));
      if (!lines.length && Number(p.total)) lines.push(L('Total from project setup: ' + money(p.total)));
      if (!lines.length) return c.all ? null : G(p, [L('No estimate or contract total saved')], 'estimate', 'Estimate');
      if (cos(p).length) lines.push(L('Upgrades: +' + money(sum(cos(p), function (x) { return x.amt; }))));
      if (invoices(p).length) lines.push(L('Paid: ' + money(sum(invoices(p, 'paid'), amt)), invoices(p, 'sent').length ? money(sum(invoices(p, 'sent'), amt)) + ' due' : ''));
      return G(p, lines, 'estimate', 'Estimate');
    },
    waiting: function (p, c) {
      if (!p.setup) return p.flags.length ? G(p, p.flags.map(function (f) { return L(f); }), '', '') : null;
      var n = first(p), them = [], us = [], u = unpicked(p), k = D(p).contract, e = est(p), due = invoices(p, 'sent'), m = arr(D(p).messages), lastM = m[m.length - 1], todo = orders(p).filter(function (r) { return r.status === 'todo'; });
      if (u.length) them.push(plural(u.length, 'selection') + ' to pick: ' + clip(u.map(function (b) { return b.name; }).join(', '), 160));
      if (k && k.status === 'sent' && !D(p).contractSignature) them.push('Contract to sign');
      if (e && e.shared && !e.approved) them.push('Estimate to approve');
      if (due.length) them.push(money(sum(due, amt)) + ' to pay on ' + plural(due.length, 'invoice'));
      if (todo.length) us.push(plural(todo.length, 'item') + ' to order: ' + clip(todo.map(function (r) { return r.item || r.choice; }).join(', '), 160));
      if (e && e.asks.length) us.push(plural(e.asks.length, 'take-off request') + ' on the estimate');
      if (e && e.approved && !D(p).contractSignature && !(k && k.status === 'sent')) us.push('Estimate is approved, contract to send');
      if (lastM && lastM.from === 'client') us.push('Message to answer: “' + clip(lastM.text, 90) + '”');
      if (c.all && !them.length && !us.length) return null;
      var lines = them.map(function (x) { return L('Waiting on ' + n + ': ' + x); }).concat(us.map(function (x) { return L('Waiting on us: ' + x, '', true); }));
      if (!c.all) arr((D(p).info || {}).vendors).forEach(function (v) { if (v.status) lines.push(L([v.trade, v.who].filter(Boolean).join(', ') + ': ' + v.status, 'vendor')); });
      return G(p, lines.length ? lines : [L('Nothing is waiting right now')], 'project', 'Open project');
    },
    status: function (p, c) {
      if (!p.setup) return G(p, [L(p.phase || (p.hold ? 'On hold' : 'No phase saved'), 'No portal set up yet, so this is only what’s on the dashboard card')].concat(p.flags.map(function (f) { return L(f); })), '', '');
      var s = startOf(p), next = dates(p).filter(function (d) { return d.date && d.date >= c.t && d !== s; })[0], lines = [L('Phase: ' + (p.phase || 'not set'), [who(p), p.address].filter(Boolean).join(' · '))];
      if (c.all) return G(p, [L(p.phase || 'No phase set')], 'project', 'Open project');
      if (s) lines.push(L('Construction start: ' + nice(s.date, c.t), s.approx && !s.pinned ? 'approximate' : ''));
      if (next) lines.push(L('Next up: ' + next.what + ', ' + nice(next.date, c.t)));
      var b = boards(p); if (b.length) lines.push(L('Selections: ' + (b.length - unpicked(p).length) + ' of ' + b.length + ' picked'));
      var m = A.money(p, Object.assign({}, c, { topic: [] })); if (m) lines = lines.concat(m.lines.filter(function (x) { return !/^No estimate/.test(x.t); }));
      var w = A.waiting(p, c); if (w) lines = lines.concat(w.lines);
      return G(p, lines, 'project', 'Open project');
    },
    messages: function (p, c) {
      var m = arr(D(p).messages); if (c.topic.length) m = pickBy(m, c.topic, function (x) { return x.text + ' ' + (x.topic || ''); });
      if (!m.length) return c.all ? null : G(p, [L(c.topic.length ? 'No messages about “' + c.topic.join(' ') + '”' : 'No messages yet')], 'messages', 'Messages');
      if (c.all) { var x = m[m.length - 1]; if (x.from !== 'client' && !c.topic.length) return null; m = [x]; }
      return G(p, m.slice(-5).reverse().map(function (x) { return L((x.name || '').split(' ')[0] + ', ' + nice(localDay(x.at), c.t) + ': “' + clip(x.text, 240) + '”', x.topic || ''); }), 'messages', 'Messages');
    },
    notes: function (p, c) {
      var n = arr((D(p).info || {}).notes); if (c.topic.length) n = pickBy(n, c.topic, function (x) { return x.text; });
      if (n.length) return G(p, n.slice(0, 8).map(function (x) { return L(x.text, [x.by, nice(localDay(x.at), c.t)].filter(Boolean).join(' · ')); }), 'client', 'Client info');
      return c.all ? null : G(p, [L('No notes on Client info' + (c.topic.length ? ' about “' + c.topic.join(' ') + '”' : ''))], 'client', 'Client info');
    },
    vendors: function (p, c) {
      var v = arr((D(p).info || {}).vendors); if (c.topic.length) v = pickBy(v, c.topic, function (x) { return [x.trade, x.who].join(' '); });
      if (v.length) return G(p, v.map(function (x) { return L([x.trade, x.who].filter(Boolean).join(': '), x.status); }), 'client', 'Client info');
      return c.all ? null : G(p, [L('No vendors saved' + (c.topic.length ? ' for “' + c.topic.join(' ') + '”' : ''))], 'client', 'Client info');
    },
    contact: function (p, c) {
      var h = (D(p).info || {}).household || {}, lines = [];
      arr(p.clients).forEach(function (x) { if (x.name || x.phone || x.email) lines.push(L([x.name, x.phone].filter(Boolean).join(': ') || x.email, x.name || x.phone ? x.email : '')); });
      if (p.address) lines.push(L('Address: ' + p.address));
      if (h.prefers) lines.push(L('Prefers: ' + h.prefers, h.best || ''));
      return lines.length ? G(p, lines, 'client', 'Client info') : c.all ? null : G(p, [L('No phone, email or address saved')], 'client', 'Client info');
    },
    access: function (p, c) {
      var i = D(p).info || {}, a = Object.assign({}, i.access, { home: (i.household || {}).home });
      var F = [['code', 'Door / lockbox code', /\bcode|lock ?box|key\b|get in/], ['entry', 'Entry', /entry|enter|get in|lock ?box|key\b/], ['parking', 'Parking', /park|dumpster/], ['hours', 'Work hours', /hours/], ['hoa', 'HOA', /\bhoa\b/], ['utilities', 'Utilities', /utilit|shut ?off|breaker|panel/], ['protect', 'Protect', /protect/], ['home', 'Kids / pets', /\bpets?\b|\bdogs?\b|\bcats?\b|\bkids?\b/]];
      var f = F.filter(function (x) { return x[2].test(c.s); }), got = f.filter(function (x) { return a[x[0]]; });
      if (c.all && !got.length) return null;
      return G(p, got.length ? got.map(function (x) { return L(x[1] + ': ' + a[x[0]]); }) : [L('No ' + f.map(function (x) { return x[1].toLowerCase(); }).join(' or ') + ' saved')], 'client', 'Client info');
    },
    size: function (p, c) {
      var all = sizes(p, c), ws = c.topic, text = function (m) { return [p.name, m.room, m.what, m.text].join(' '); }, area = /sq|square|footage|area/.test(c.s), floor = ws.some(function (w) { return /^floor/.test(w); });
      var got = ws.length ? all.filter(function (m) { return hitsAll(text(m), ws); }) : all.filter(function (m) { return !area || AREA.test(m.v) || /sq ft/.test(m.what) || m.what === 'Room size'; }), lines = got.map(sizeLine);
      if (floor && !got.some(function (m) { return !/^selections/.test(m.src); })) { // no floor number: work it out from the room's size
        var rooms = ws.filter(function (w) { return !/^floor/.test(w); });
        all.filter(function (m) { return m.what === 'Room size' && roomArea(m.v) && (!rooms.length || hitsAll(text(m), rooms)); }).forEach(function (m) { lines.unshift(L((m.room ? m.room + ' floor' : 'Floor') + ': about ' + roomArea(m.v) + ' sq ft', 'worked out from the room size, ' + m.v + ', in the ' + m.src + '. It’s the whole room, before cabinets or a tub')); });
        all.filter(function (m) { return m.what === 'Room size' && !roomArea(m.v) && got.indexOf(m) < 0 && (!rooms.length || hitsAll(text(m), rooms)); }).forEach(function (m) { lines.push(sizeLine(m)); }); // too wordy to multiply out: show it as written
      }
      if (lines.length) return G(p, lines, 'client', 'Client info');
      if (c.all) return null;
      var b = ws.length ? pickBy(boards(p), ws, function (x) { return boardText(p, x); }).filter(function (x) { return picked(p, x).length; }) : [];
      return G(p, [L('No ' + (ws.length ? ws.join(' ') + ' ' : '') + (area ? 'square footage' : 'size') + ' saved for this job', p.lead ? 'Add it on the lead’s consult or site survey form' : 'Add it under Measurements on Client info, or in the site survey')].concat(b.map(function (x) { return pickLine(p, x); })), 'client', 'Client info');
    },
    files: function (p, c) {
      var d = D(p), f = arr(d.files).concat(arr((d.estimate || {}).plans).map(function (x) { return Object.assign({ folder: 'Plans' }, x); }), arr(d.clientFiles).map(function (x) { return Object.assign({ folder: 'From the client' }, x); }), arr((d.info || {}).links).map(function (x) { return { name: x.name, folder: x.note || 'Link' }; }));
      if (c.topic.length) f = pickBy(f, c.topic, function (x) { return x.name + ' ' + (x.folder || '') + ' ' + (x.note || ''); });
      if (!f.length) return c.all ? null : G(p, [L('No files found' + (c.topic.length ? ' for “' + c.topic.join(' ') + '”' : ''))], 'files', 'Files');
      return G(p, f.slice(0, 12).map(function (x) { return L(x.name, x.folder || ''); }), 'files', 'Files');
    }
  };
  function amt(x) { return x.amount; }
  function notPicked(p, c) { var b = pickBy(boards(p), c.topic, function (x) { return x.name + ' ' + (x.group || ''); }).filter(function (x) { return !picked(p, x).length; }); return b.length ? G(p, b.map(function (x) { return L(x.name + ': not picked yet, so not ordered', x.due ? 'due ' + nice(x.due, c.t) : '', true); }), 'boards', 'Selections') : null; }
  function inWin(a, b, c) { if (!a) return false; b = b && b > a ? b : a; return c.win ? a <= c.win.to && b >= c.win.from : b >= c.t; }
  var CAL = { build: 'Build phase', 'ct-template': 'Countertop template', 'ct-install': 'Countertop installation', 'glass-template': 'Glass template', 'glass-install': 'Glass installation', 'tile-install': 'Tile installation' };
  function calTitle(e) { return [CAL[e.type], e.title].filter(Boolean).join(': ') || 'Work calendar entry'; }
  function calLine(e, t) { return L(nice(e.date, t) + (e.endDate && e.endDate > e.date ? ' to ' + nice(e.endDate, t) : '') + ': ' + calTitle(e), ['work calendar', !e.allDay && e.start ? clock(e.start) : '', e.location, e.status === 'confirmed' ? '' : 'tentative', clip(e.notes, 120)].filter(Boolean).join(' · ')); }

  /* ---------- leads ---------- */
  var LSTAT = { new: 'New, needs contact', contacted: 'Followed up', consult: 'Consult scheduled', owe: 'Owe them a ballpark', ballpark: 'Ballpark sent, waiting on them', followed: 'Ballpark followed up', signed: 'Agreement signed, waiting on deposit', paid: 'Deposit paid, set up the project', project: 'Now a project', lost: 'Not a fit', ghosted: 'Ghosted, closed' };
  function leadOpen(l) { return ['project', 'lost', 'ghosted'].indexOf(l.status) < 0; }
  function when(v, t) { v = String(v || ''); return nice(v, t) + (v.length > 10 ? ' at ' + clock(v.slice(11, 16)) : ''); }
  function leadGroup(l, c, brief) {
    var x = c.extra[l.id] || {}, lines = [L(LSTAT[l.status] || l.status, l.next ? 'Next: ' + l.next.text + ', due ' + nice(l.next.due, c.t) + (l.next.due < c.t ? ' (overdue)' : '') : '', l.next && l.next.due <= c.t)];
    if (!brief) {
      if (l.consult) lines.push(L('Consult: ' + when(l.consult, c.t)));
      if (l.phone || l.email) lines.push(L([l.phone, l.email].filter(Boolean).join(' · ')));
      if (l.address) lines.push(L(l.address));
      if (x.page && (x.page.low || x.page.high)) lines.push(L('Ballpark: ' + [x.page.low, x.page.high].filter(Boolean).map(money).join(' to '), x.page.type || ''));
      if (l.message) lines.push(L('They wrote: “' + clip(l.message, 240) + '”'));
      ['consult', 'survey'].forEach(function (k) { var n = x[k] && x[k].notes; if (n && n.summary) lines.push(L((k === 'survey' ? 'Site survey: ' : 'Consult notes: ') + clip(n.summary, 400))); });
      arr(l.notes).slice(-3).reverse().forEach(function (n) { lines.push(L(clip(n.text, 200), 'note, ' + nice(localDay(n.at), c.t))); });
    }
    return { title: (l.name || l.email || 'Website lead') + ' (lead)', lines: lines, href: 'admin-lead.html?lead=' + encodeURIComponent(l.id), link: 'Lead page' };
  }

  /* ---------- plain search, for when there's no direct answer ---------- */
  function flat(v) { return Array.isArray(v) ? v.map(flat).join(', ') : v && typeof v === 'object' ? Object.keys(v).filter(function (k) { return !/^(id|at|by)$/.test(k); }).map(function (k) { return flat(v[k]); }).join(', ') : String(v == null ? '' : v); }
  function everything(data, c) {
    var out = [];
    function add(where, text, more, href, keys) { if (text) out.push({ where: where, text: String(text), more: String(more || ''), href: href, keys: keys || '' }); }
    data.projects.forEach(function (p) {
      var d = D(p), n = p.name;
      add(n, 'Project: ' + n, [p.type, p.phase, who(p), p.address, p.flags.join(' ')].join(' '), p.setup ? link(p, 'project') : 'admin-home.html');
      if (!p.setup) return;
      arr(d.boards).forEach(function (b) {
        var ps = picked(p, b); add(n + ' · Selections', b.name + (ps.length ? ': ' + ps.map(function (x) { return x.o.name; }).join(', ') : ''), [b.group, b.note, ps.map(function (x) { return x.o.details; }).join(' ')].join(' '), link(p, 'boards'));
        arr(b.options).forEach(function (o) { if (!ps.some(function (x) { return x.o === o; })) add(n + ' · Selections', b.name + ', option not picked: ' + (o.name || ''), [o.details, o.vendor].join(' '), link(p, 'boards')); });
      });
      orders(p).forEach(function (r) { add(n + ' · Orders', orderLine(r, c.t).t, [orderText(r), r.orderNo].join(' '), link(p, 'orders')); });
      dates(p).forEach(function (x) { add(n + ' · Key dates', dateLine(x, c.t).t, x.note, link(p, 'dates')); });
      arr(d.clientDates).forEach(function (x) { add(n + ' · Dates to work around', x.what + ', ' + nice(x.from, c.t) + (x.to && x.to !== x.from ? ' to ' + nice(x.to, c.t) : ''), x.note, link(p, 'dates')); });
      arr((d.estimate || {}).items).forEach(function (x) { if (!x.removed) add(n + ' · Estimate', (x.title || clip(x.text, 80)) + (x.price != null ? ': ' + money(x.price) : ''), x.text, link(p, 'estimate')); });
      var er = d.estimateRequests || {}; Object.keys(er.items || {}).forEach(function (k) { if (er.items[k] && er.items[k].note) add(n + ' · Estimate note', er.items[k].note, '', link(p, 'estimate')); });
      add(n + ' · Estimate note', er.general, '', link(p, 'estimate')); add(n + ' · Design notes', er.design && flat([er.design.change, er.design.colors, er.design.explore].filter(Boolean)), '', link(p, 'design'));
      invoices(p).forEach(function (x) { add(n + ' · Billing', invLine(x).t, x.note, link(p, 'invoices')); });
      arr(d.changeOrders).forEach(function (x) { add(n + ' · Change orders', clip(flat(x), 160), '', link(p, 'contract')); });
      arr(d.messages).forEach(function (x) { add(n + ' · Messages', (x.name || '').split(' ')[0] + ': ' + x.text, x.topic, link(p, 'messages')); });
      arr(d.files).concat(arr(d.clientFiles)).forEach(function (x) { add(n + ' · Files', x.name, [x.folder, x.note].join(' '), link(p, 'files')); });
      var i = d.info || {}; arr(i.notes).forEach(function (x) { add(n + ' · Notes', x.text, x.by, link(p, 'client')); });
      arr(i.vendors).forEach(function (x) { add(n + ' · Vendors', [x.trade, x.who, x.status].filter(Boolean).join(', '), '', link(p, 'client')); });
      arr(i.measures).forEach(function (x) { add(n + ' · Measurements', x.what + ': ' + x.size, x.from, link(p, 'client')); });
      Object.keys(i.access || {}).forEach(function (k) { if (k !== 'code') add(n + ' · Access', i.access[k], k, link(p, 'client')); }); // a door code only shows when it's asked for
      add(n + ' · Client info', flat(i.household), 'kids pets', link(p, 'client'));
    });
    data.leads.forEach(function (l) {
      var href = 'admin-lead.html?lead=' + encodeURIComponent(l.id), n = (l.name || 'Lead') + ' · Lead', x = c.extra[l.id] || {};
      add(n, (l.name || l.email) + ': ' + (LSTAT[l.status] || l.status), [l.address, l.email, l.phone].join(' '), href); add(n, l.message, '', href);
      arr(l.notes).forEach(function (y) { add(n + ' notes', y.text, '', href); });
      ['consult', 'survey'].forEach(function (k) {
        var f = x[k]; if (!f) return; var h = k + '.html?lead=' + encodeURIComponent(l.id), w = (l.name || 'Lead') + (k === 'survey' ? ' · Site survey' : ' · Consult notes');
        if (f.notes) { add(w, f.notes.summary, '', h); add(w, f.notes.family, '', h); Object.keys(f.notes.sections || {}).forEach(function (s) { add(w, f.notes.sections[s], s, h); }); }
        Object.keys(f.answers || {}).forEach(function (s) { var v = flat(f.answers[s]), key = s.split('.').slice(-2).join('.'); if (v && !/^room\./.test(s)) add(w, (SIZES[key] || key.split('.').pop().replace(/([A-Z])/g, ' $1').replace(/^./, up)) + ': ' + v, '', h, key.replace(/\./g, ' ')); });
      });
    });
    data.contacts.forEach(function (x) { add('Contacts', [x.name, x.company, x.trade].filter(Boolean).join(', '), [x.phone, x.email, x.address, x.notes].join(' '), 'admin-contacts.html'); });
    c.cal.forEach(function (e) { add('Work calendar', calLine(e, c.t).t, [e.notes, e.location].join(' '), 'admin-home.html#wc'); });
    return out;
  }
  function search(all, ws, ids) {
    if (!ws.length) return [];
    var seen = {};
    return all.map(function (x) {
      var a = 0, b = 0; ws.forEach(function (w) { if (has(x.text, w)) { a++; b += 2; } else if (has(x.more + ' ' + x.where + ' ' + x.keys, w)) { a++; b += 1; } });
      return { x: x, n: a, s: a * 10 + b + (ids && ids.some(function (n) { return x.where.indexOf(n) === 0; }) ? 5 : 0) };
    }).filter(function (r) { return r.n > 0 && (ws.length < 3 || r.n > 1); }).sort(function (a, b) { return b.s - a.s; })
      .filter(function (r) { var k = r.x.where + r.x.text; if (seen[k]) return false; return (seen[k] = 1); })
      .slice(0, 8).map(function (r) {
        var t = r.x.text, w = ws.filter(function (y) { return has(r.x.more, y); })[0];
        return { where: r.x.where, text: clip(around(t, ws), 180), more: !ws.some(function (y) { return has(t, y); }) && w ? clip(around(r.x.more.trim(), ws), 140) : '', href: r.x.href };
      });
  }
  function around(t, ws) { // start long text near the word that matched
    t = String(t).replace(/\s+/g, ' '); if (t.length < 180) return t;
    var i = -1; ws.forEach(function (w) { var k = t.toLowerCase().indexOf(stem(w)); if (k >= 0 && (i < 0 || k < i)) i = k; });
    return i > 90 ? '…' + t.slice(t.indexOf(' ', i - 60) + 1) : t;
  }

  /* ---------- the question ---------- */
  // Kind, how to spot it, its heading, and the words that belong to the question itself (so they aren't taken for a topic).
  var KINDS = [
    ['size', /\bsq\b|\bsqft\b|\bsf\b|\bsquare ?(f|ft|feet|foot|footage)\b|\bsquarefoot|\bsquarefeet\b|\bfootage\b|\bdimensions?\b|\bmeasure|\bhow (big|large|wide|tall|long|high|deep) (is|are|was)\b|\bceiling height\b|^(?!.*\b(pick|chose|choose|order|select)).*\bsizes?\b/, 'Measurements', 'sq ft sqft sf square feet foot footage squarefootage squarefoot squarefeet dimension measurement measure measured size big large wide tall long high deep area room total specific many space'],
    ['access', /\bcode\b|\block ?box\b|\bparking\b|\bpark\b|\bdumpster\b|\bhoa\b|\bwork hours\b|\bpets?\b|\bdogs?\b|\bcats?\b|\bkids?\b|\bshut ?off\b|\bbreaker\b|\bget in\b|\butilities\b/, 'Access & site', 'code lock box lockbox parking park dumpster hoa work hour pet dog cat kid shut off shutoff breaker utility door gate key'],
    ['invoices', /\binvoic|\bunpaid\b|\bpaid\b|\bpay\b|\bpays\b|\bpayments?\b|\bowes?\b|\bowed\b|\bbalance\b|\bpast due\b|\bbilling\b|\bbills?\b|\bdeposits?\b|\bcollect/, 'Billing', 'invoice invoiced unpaid paid pay payment owe owed balance past due billing bill deposit collect collected money outstanding open sent'],
    ['contract', /\bcontracts?\b|\bsigned\b|\bsign\b|\bagreement\b/, 'Contract', 'contract signed sign agreement sent back'],
    ['upgrades', /\bupgrades?\b|\bchange orders?\b|\bover budget\b|\bover (the|their) allowance\b/, 'Upgrades', 'upgrade change order over budget allowance chosen chose total'],
    ['waiting', /\bwaiting\b|\bholding\b|\bhold(ing)? up\b|\bstuck\b|\battention\b|\bneeds? to happen\b|\bto ?do\b|\bnext steps?\b|\bwhats? left\b|\bbehind\b/, 'What’s waiting', 'waiting wait holding hold stuck attention happen todo to do next step behind thing'],
    ['orders', /\border(s|ed|ing)?\b|\breceived?\b|\barriv|\bdeliver|\bon the way\b|\bcome in\b|\bcame in\b|\bcoming in\b|\bbacksorder/, 'Orders', 'order ordered ordering receive received arrive arrived arriving delivery delivered deliver way come came coming item thing stuff material placed'],
    ['messages', /\bmessag|\bsaid\b|\bsay\b|\bsays\b|\bwrote\b|\bwrite\b|\bheard?\b|\brepl(y|ied)\b|\basked\b|\bsuggest/, 'Messages', 'message messaged said say wrote write hear heard reply replied asked ask suggest suggested suggestion back'],
    ['selections', /\bpick(s|ed|ing)?\b|\bchoose|\bchose|\bchoices?\b|\bchoosing\b|\bselect|\bdecid|\bboards?\b|\bwhat (color|kind|type|style|brand|size)\b/, 'Selections', 'pick picked picking choose chose chosen choice choosing select selected selection decide decided board color kind type style brand size made make making finish'],
    ['start', /\bstart(s|ing|ed)?\b|\bbegin|\bdemo\b|\bkick ?off\b|\bbreak ground\b/, 'Start date', 'start starting started begin beginning demo kickoff kick construction date day break ground approximate work'],
    ['finish', /\bfinish(ed|ing)?\b|\bend date\b|\bwrap(ping)? up\b|\bcompletion\b|\bwalk ?through\b/, 'Finish', 'finish finished finishing end date wrap completion walkthrough walk through final day'],
    ['files', /\bfiles?\b|\bplans?\b|\bdrawings?\b|\brenderings?\b|\bphotos?\b|\bpictures?\b|\bpdfs?\b/, 'Files', 'file upload uploaded saved'],
    ['money', /\bestimate|\bhow much\b|\bcosts?\b|\bprices?\b|\bpriced\b|\btotals?\b|\bbudget\b|\bquote|\bworth\b/, 'Estimate & totals', 'estimate estimated cost price priced total budget quote worth much approved approve whole amount'],
    ['vendors', /\bvendors?\b|\bsubs?\b|\bsubcontractors?\b|\binstallers?\b|\bcontractors?\b|\bwhos? (is )?(doing|installing|making|does|did|painting|supplying)\b|\bplumber\b|\belectrician\b|\bpainter\b|\btile guy\b|\btiler\b/, 'Vendors', 'vendor sub subcontractor installer contractor doing install installing making guy'],
    ['contact', /\bphone\b|\bnumber\b|\bcell\b|\bemail\b|\be mail\b|\baddress\b|\breach\b|\bcontact\b|\bcall\b|\btext\b|\blive\b/, 'Contact info', 'phone number cell email mail address reach contact call text live best way where'],
    ['dates', /\bthis week\b|\bnext week\b|\bcoming up\b|\bupcoming\b|\bschedul|\bcalendar\b|\btoday\b|\btomorrow\b|\bthis month\b|\bnext month\b|\bappointments?\b|\bappts?\b|\bdates?\b|\bdue\b|\bwhens?\b|\b(january|february|march|april|june|july|august|september|october|november|december)\b|\b(in|during) may\b/, 'Dates', 'week month coming upcoming schedule scheduled calendar today tomorrow appointment appt date day due happening planned plan set time meeting overdue january february march april june july august september october november december'],
    ['notes', /\bnotes?\b|\bsurvey\b/, 'Notes', 'note survey consult written'],
    ['status', /\bstatus\b|\bwhere are we\b|\bwhere (is|s|are)\b|\bwheres\b|\bphases?\b|\bstage\b|\bgoing on\b|\bupdate\b|\bcatch me up\b|\bsummary\b|\boverview\b|\bhow (is|s|are)\b|\bhows\b|\bprogress\b|\b(open|active|current) projects\b|\bprojects\b|\bjobs\b/, 'Status', 'status phase stage update catch summary overview progress open active stand standing happening thing doing coming along design construction closed hidden working']
  ];
  var KVOC = {}; KINDS.forEach(function (k) { KVOC[k[0]] = set(k[3]); });
  var LEADQ = /\bleads?\b|\bconsult|\bballparks?\b|\bfollow(ed)? ?up|\bghosted\b/;
  var FIX = 'invoice unpaid payment balance deposit contract signed agreement upgrade waiting order ordered received arrived delivered delivery message selection selections picked choose chosen start finish estimate address phone number schedule upcoming appointment status phase vendor countertop cabinet cabinets backsplash hardware faucet lighting flooring vanity shower toilet plumber electrician painter consult ballpark project parking lockbox calendar week month footage square measurement floor'.split(' ');

  function answer(question, data, opt) {
    opt = opt || {};
    var t = opt.now || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    var q = String(question || '').trim(), raw = words(q), notes = [];
    if (!raw.length) return { heard: '', notes: [], groups: [], matches: [], need: [] };

    // Names: each project's own words, then leads and contacts
    var caps = {}; (q.replace(/[\u2018\u2019]/g, "'").match(/[A-Za-z][A-Za-z'-]*/g) || []).forEach(function (w, i) { if (i && /^[A-Z]/.test(w)) words(w).forEach(function (x) { caps[x] = 1; }); });
    function nameWords(list) { var o = {}; words(list.join(' ')).forEach(function (w) { if (w.length > 1 && !/^\d/.test(w) && !GENERIC[w] && !STOP[w]) o[w] = 1; }); return o; }
    data.projects.forEach(function (p) { p._n = nameWords([p.name, p.id.replace(/-/g, ' '), who(p)]); });
    data.leads.forEach(function (l) { l._n = nameWords([l.name]); });
    function isName(w, o) { return !!o[w] && (!COMMON[w] || caps[w]); }

    // Fix typing slips against names and the words this box knows
    var known = {}; data.projects.concat(data.leads).forEach(function (x) { Object.keys(x._n).forEach(function (w) { known[w] = 2; }); });
    data.contacts.forEach(function (x) { words([x.name, x.company, x.trade].join(' ')).forEach(function (w) { known[w] = known[w] || 1; }); });
    var all = null, corpus = null;
    function inData(w) { if (!corpus) { all = everything(data, base); corpus = norm(all.map(function (x) { return x.text + ' ' + x.more; }).join(' ')); } return (' ' + corpus).indexOf(' ' + stem(w)) >= 0; }
    var base = { t: t, extra: data.extra || {}, leads: data.leads, cal: arr((data.calendar || {}).entries) };
    var ws = raw.map(function (w) {
      if (w.length < 4 || STOP[w] || GENERIC[w] || known[w] || known[stem(w)] || FIX.indexOf(w) >= 0 || FIX.indexOf(stem(w)) >= 0 || KINDS.some(function (k) { return KVOC[k[0]][w] || KVOC[k[0]][stem(w)]; }) || MONTHS.indexOf(w) >= 0) return w;
      var max = w.length >= 8 ? 2 : 1, hit = Object.keys(known).filter(function (n) { return known[n] === 2 && n.length > 3 && !COMMON[n] && n[0] === w[0] && near(w, n, max); })[0];
      if (!hit && !inData(w)) hit = FIX.filter(function (n) { return n.length > 4 && n[0] === w[0] && near(w, n, 1); })[0];
      if (hit) notes.push('Read “' + w + '” as “' + hit + '”.');
      return hit || w;
    });
    var s = ws.join(' ');

    var named = data.projects.filter(function (p) { return ws.some(function (w) { return isName(w, p._n); }); });
    if (named.length > 1) { // "Rusk kitchen": keep the ones that match the most words
      var score = function (p) { var n = ' ' + norm(p.name) + ' '; return ws.filter(function (w) { return isName(w, p._n) || (GENERIC[w] && w !== 'project' && n.indexOf(' ' + w) >= 0); }).length; }, best = Math.max.apply(null, named.map(score));
      if (best > 1) named = named.filter(function (p) { return score(p) === best; });
    }
    var leads = data.leads.filter(function (l) { return ws.some(function (w) { return isName(w, l._n); }); });
    if (leads.length > 1) { var ls = function (l) { return ws.filter(function (w) { return l._n[w]; }).length; }, lb = Math.max.apply(null, leads.map(ls)); leads = leads.filter(function (l) { return ls(l) === lb; }); }
    var isLeadQ = LEADQ.test(s);
    var nameSet = {}; named.concat(leads).forEach(function (x) { Object.keys(x._n).forEach(function (w) { if (isName(w, x._n)) nameSet[w] = 1; }); });

    var everyone = /\b(all|any|every|everyone|anyone|anybody|which|projects|jobs|whos)\b/.test(s) || (/\bwho\b/.test(s) && !/\bwho (is|s)? ?(doing|installing|making)\b/.test(s));
    var here = opt.project && !named.length && !leads.length && !everyone && data.projects.filter(function (p) { return p.id === opt.project; });
    if (here && here.length) named = here;
    var open = data.projects.filter(function (p) { return !p.closed && !p.hidden && !p.hold; }), scope = named.length ? named : open, isAll = !named.length;
    if (isAll) { // "bathroom projects", "projects in construction"
      var type = /\bkitchens?\b/.test(s) ? 'kitchen' : /\bbath(room)?s?\b/.test(s) ? 'bath' : '', ph = /\bin construction\b|\bconstruction (projects|jobs|phase)\b/.test(s) ? /^\s*0?[5-9]/ : /\b(in|the) design\b|\bdesign (projects|jobs|phase)\b/.test(s) ? /^\s*0?[1-3]/ : null;
      if (type) { scope = scope.filter(function (p) { return norm(p.name + ' ' + p.type).indexOf(type) >= 0; }); if (!leads.length) notes.push('Looking at ' + type + ' projects.'); }
      if (ph) scope = scope.filter(function (p) { return ph.test(p.phase || ''); });
    }

    var content = ws.filter(function (w) { return !STOP[w] && !nameSet[w] && !(w.length < 2) && !(isAll && GENERIC[w]); });
    var kind = null; KINDS.some(function (k) { if (k[1].test(s)) { kind = k; return true; } return false; });
    function topicFor(k) { var v = KVOC[k]; return content.filter(function (w) { return !v[w] && !v[stem(w)] && !(GENERIC[w] && (!/^(bath|bathroom|kitchen|hall|primary|powder|master|guest|laundry)$/.test(w) || (named.length === 1 && has(named[0].name, w)))) && !(windowOf(s, t) && /^(week|month|today|tomorrow|tonight)$/.test(w)); }); }
    var c = Object.assign({}, base, { s: s, all: scope.length !== 1 || isAll, win: windowOf(s, t), when: /\bwhens?\b|\bwhat (day|date)\b/.test(s),
      missing: /\b(not|hasnt|havent|hasn|haven|unpicked|missing|still|left|yet|need|needs|waiting|overdue|remaining|undecided)\b/.test(s) && !/^(what|which) .*\bdid\b/.test(s), cost: /\bhow much\b|\bcosts?\b|\bprices?\b/.test(s),
      unpaid: /\bunpaid\b|\bowes?\b|\bowed\b|\bdue\b|\boutstanding\b|\bnot paid\b|\b(hasnt|havent) paid\b|\bopen invoices?\b|\bstill\b|\bbalance\b/.test(s),
      unsigned: /\bunsigned\b|\bnot signed\b|\b(hasnt|havent) signed\b|\bstill\b|\bwaiting\b/.test(s),
      ordered: /\bon the way\b|\bon order\b|\b(hasnt|havent|not) (arrived|come|been (delivered|received))\b/.test(s) ? 'way' : /\breceived?\b|\barrived\b|\bdelivered\b|\bcame in\b/.test(s) ? 'received' : /\bneeds?\b|\bstill\b|\bto order\b|\bto be ordered\b|\bnot\b|\bhavent\b|\bhasnt\b|\bleft\b|\bready to order\b/.test(s) ? 'todo' : /\bordered\b/.test(s) ? 'ordered' : '' });
    var groups = [], heard = '', need = [];
    function run(k, topic) { return scope.filter(function (p) { return p.setup || k === 'status' || k === 'waiting'; }).map(function (p) { return A[k](p, Object.assign({}, c, { topic: topic })); }).filter(Boolean); }
    function label(k) { return k + ' · ' + (isAll ? (scope === open ? 'all open projects' : plural(scope.length, 'project')) : named.length > 1 ? plural(named.length, 'project') : named[0].name); }

    // Leads: asked about by name, or in general
    if (leads.length && (!named.length || isLeadQ)) {
      need = leads.slice(0, 5).filter(function (l) { return !base.extra[l.id] && (l.pageKey || l.consultForm || l.surveyForm); }).map(function (l) { return l.id; });
      groups = leads.slice(0, 5).map(function (l) {
        if (!kind || kind[0] !== 'size') return leadGroup(l, c);
        var g = A.size({ id: '', name: l.name, doc: {}, lead: l }, Object.assign({}, c, { all: false, topic: topicFor('size') })); // sizes from the lead's own consult and survey
        return Object.assign(g, { title: l.name + ' (lead)', href: 'admin-lead.html?lead=' + encodeURIComponent(l.id), link: 'Lead page' });
      }); heard = (kind && kind[0] === 'size' ? 'Measurements · ' : 'Lead · ') + leads.slice(0, 5).map(function (l) { return l.name; }).join(', ');
    } else if (isLeadQ && !named.length) {
      var ol = data.leads.filter(leadOpen);
      if (/\bconsult/.test(s)) ol = ol.filter(function (l) { return l.status === 'consult' || (l.consult && l.consult.slice(0, 10) >= t); }).sort(function (a, b) { return String(a.consult) < String(b.consult) ? -1 : 1; });
      else if (/\bowe\b|\bballpark/.test(s)) ol = ol.filter(function (l) { return (/\bowe|\bneed|\bto send\b/.test(s) ? ['owe'] : ['owe', 'ballpark', 'followed']).indexOf(l.status) >= 0; });
      else if (/follow/.test(s)) ol = ol.filter(function (l) { return l.next && l.next.due <= t; });
      else if (/\bnew\b/.test(s)) ol = ol.filter(function (l) { return l.status === 'new'; });
      if (!/\bconsult/.test(s)) ol.sort(function (a, b) { return ((a.next || {}).due || '9') < ((b.next || {}).due || '9') ? -1 : 1; });
      heard = 'Leads · ' + plural(ol.length, 'match', 'matches');
      groups = ol.slice(0, 15).map(function (l) { var g = leadGroup(l, c, true); if (l.consult && /\bconsult/.test(s)) g.lines.unshift(L('Consult: ' + when(l.consult, t))); return g; });
      if (!ol.length) groups = [{ title: 'Leads', lines: [L(/follow/.test(s) ? 'No follow-ups are due today' : 'No open leads match that')], href: 'admin-home.html#leads', link: 'Leads' }];
    }

    // Someone in Contacts: "Rosie's number", "who does our glass"
    if (!groups.length && kind && (kind[0] === 'contact' || kind[0] === 'vendors')) {
      var ct = topicFor(kind[0]), people = ct.length ? data.contacts.filter(function (x) { return hitsAll([x.name, x.company, x.trade].join(' '), ct) && !(named.length && x.type === 'client'); }) : [];
      if (people.length && !(kind[0] === 'vendors' && !isAll && run('vendors', ct).some(function (g) { return !/^No vendors/.test(g.lines[0].t); }))) {
        heard = 'Contacts · ' + ct.join(' ');
        groups = people.slice(0, 8).map(function (x) { return { title: x.company || x.name, lines: [L([x.company ? x.name : '', x.phone].filter(Boolean).join(': ') || x.email || 'No phone saved', [x.trade, x.phone || x.company ? x.email : '', x.address].filter(Boolean).join(' · '))], href: 'admin-contacts.html', link: 'Contacts' }; });
      }
    }

    var topic = [], unknown = content.filter(function (w) { return w.length > 2 && !KINDS.some(function (k) { return KVOC[k[0]][w] || KVOC[k[0]][stem(w)]; }) && !GENERIC[w] && !/^\d+$/.test(w) && !(kind && kind[0] === 'size' && (FIX.indexOf(w) >= 0 || FIX.indexOf(stem(w)) >= 0)) && !inData(w); });
    if (unknown.length) notes.unshift('I don’t see “' + unknown.join(' ') + '” saved anywhere in the portal' + '.');
    var advice = /^(why|should|how (do|should|can|would|to))\b/.test(s);

    if (!groups.length && !advice) {
      var k = kind && kind[0];
      topic = k ? topicFor(k) : content;
      var sure = topic.filter(function (w) { return unknown.indexOf(w) < 0; });
      if (sure.length || !/^(selections|orders|money|size|files|messages|notes|vendors)$/.test(k)) topic = sure; // a thing nobody saved gets 'none of that', not everything else
      // "When is the tile appointment": look for that date first, whatever else the question mentions
      if (c.when && !/\bdid\b|\bwas\b/.test(s)) {
        var dt = content.filter(function (w) { return !/^(when|date|day|due|happen|happening|scheduled|set|planned)$/.test(w); });
        if (dt.length) { var found = scope.filter(function (p) { return p.setup; }).map(function (p) { var h = dates(p).filter(function (x) { return hitsAll(x.what + ' ' + (x.note || ''), dt); }).map(function (x) { return dateLine(x, t); }).concat(c.cal.filter(function (e) { return e.project === p.id && hitsAll(calTitle(e), dt); }).map(function (e) { return calLine(e, t); })); return h.length ? G(p, h, 'dates', 'Key dates') : null; }).filter(Boolean);
          if (found.length && k !== 'start') { groups = found; heard = label('Dates'); } }
      }
      if (!groups.length && k) {
        if (k === 'size') need = scope.map(function (p) { return leadOf(p, c); }).filter(function (l) { return l && !base.extra[l.id] && (l.surveyForm || l.consultForm); }).map(function (l) { return l.id; });
        groups = run(k, topic); heard = label(kind[2]);
        if (k === 'dates' && isAll) {
          var loose = c.cal.filter(function (e) { return !data.projects.some(function (p) { return p.setup && p.id === e.project; }) && inWin(e.date, e.endDate, c) && (!topic.length || hitsAny(calTitle(e), topic)); }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (e) { return calLine(e, t); });
          var co = topic.length ? [] : data.leads.filter(function (l) { return leadOpen(l) && l.consult && inWin(l.consult.slice(0, 10), '', c); }).map(function (l) { return L(when(l.consult, t) + ': consult with ' + l.name, l.address || ''); });
          if ((loose.length || co.length) && scope === open) groups.push({ title: 'Work calendar & consults', lines: loose.concat(co), href: 'admin-home.html#wc', link: 'Work calendar' });
          if (c.win) heard = 'Dates · ' + c.win.label;
        }
        if (!groups.length && isAll && !topic.length) groups = [{ title: 'All open projects', lines: [L({ invoices: c.unpaid ? 'No unpaid invoices' : 'No invoices added yet', orders: c.ordered === 'todo' ? 'Nothing waiting to be ordered' : 'Nothing on the Orders pages matches that', contract: c.unsigned ? 'No contracts are waiting for a signature' : 'No contracts yet', selections: c.missing ? 'Every selection sent is picked' : 'No selection boards yet', upgrades: 'No upgrades chosen', waiting: 'Nothing is waiting right now', size: 'No measurements saved for that on any open project', dates: 'Nothing on the schedule ' + (c.win ? c.win.label : 'coming up') }[k] || 'Nothing saved for that')], href: 'admin-home.html', link: 'All projects' }];
      }
      // Just a name, or a name and a thing: "Rusk", "Rusk vanity"
      if (!groups.length && !k && !isAll) {
        if (!topic.length) { groups = run('status', []); heard = label('Status'); }
        else { var g2 = scope.filter(function (p) { return p.setup && pickBy(boards(p), topic, function (b) { return boardText(p, b); }).length; }); if (g2.length) { scope = g2; groups = run('selections', topic); heard = label('Selections'); } }
      }
      // Only when a kind that covers every project was asked: say which ones couldn't be checked
      var noPortal = isAll && groups.length && k && k !== 'status' && k !== 'waiting' ? scope.filter(function (p) { return !p.setup; }) : [];
      if (noPortal.length) notes.push('Not checked, because they have no portal yet: ' + noPortal.map(function (p) { return p.name; }).join(', ') + '.');
      if (!isAll && !groups.length && named.every(function (p) { return !p.setup; })) { groups = run('status', []); heard = label('Status'); if (k && k !== 'status') groups.forEach(function (g) { g.lines.unshift(L('Nothing saved for that yet')); }); }
      else if (!isAll && k && k !== 'status' && k !== 'waiting' && named.some(function (p) { return !p.setup; })) groups = groups.concat(named.filter(function (p) { return !p.setup; }).map(function (p) { var g = A.status(p, c); g.lines.unshift(L('Nothing saved for that yet')); return g; }));
    }

    // Closest matches: always when there was no answer, and alongside one when the question named something specific
    var find = content.filter(function (w) { return unknown.indexOf(w) < 0; }), matches = [];
    if (!groups.length) {
      var strong = find.filter(function (w) { return !KINDS.some(function (x) { return KVOC[x[0]][w]; }); });
      if (!all) inData('x');
      matches = search(all, strong.length || unknown.length ? strong : find.length ? find : Object.keys(nameSet), named.map(function (p) { return p.name; }));
      need = need.concat(data.leads.filter(function (l) { return (l.consultForm || l.surveyForm) && !base.extra[l.id]; }).map(function (l) { return l.id; }));
      heard = matches.length ? 'I can’t answer that one directly. Closest matches:' : 'I couldn’t find an answer to that in the portal.';
    }
    if (!groups.length && !matches.length && !isAll) { groups = run('status', []); heard = 'I couldn’t find that for ' + named.map(function (p) { return p.name; }).join(', ') + '. Here’s where the job stands:'; }
    if (unknown.length && groups.length && isAll && !leads.length) notes[0] = notes[0].replace(/\.$/, ', so this looks at every open project.');
    return { heard: heard, direct: groups.length > 0, notes: notes, groups: groups, matches: matches, need: need };
  }

  root.SRAsk = { answer: answer };
})(typeof window !== 'undefined' ? window : globalThis);
