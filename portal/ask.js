/* "Ask about any project": the search box on the All projects page, and a Search button on every other admin page.
   Reads what's saved in the portal (same admin-only requests the pages use) and lets ask-answers.js work out the answer.
   Free: no AI, nothing leaves the portal, and it never changes anything. */
(function () {
  var home = document.getElementById('ask-home'), data = null, loadedAt = 0, loading = null, turn = 0;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function P() { var p = window.SRPortal; return p && p.mode === 'live' ? p : null; }
  // The project this page is about (not on pages about everything)
  function here() { return /admin-(home|library|photos|contacts|lead|setup)(\.html)?$/.test(location.pathname) || !P() ? '' : P().project; }

  var css = document.createElement('style');
  css.textContent =
    '.ask{background:#fff;border:1px solid var(--sr-ink);padding:22px 24px;margin:0 0 26px;text-align:left}.ask h2{font-size:26px;margin:0 0 4px}.ask .ask-s{font-size:14px;color:#6f6a60;margin:0 0 14px}' +
    '.ask form{display:flex;gap:10px;margin:0}.ask input{flex:1;min-width:0;width:auto;margin:0;border:1px solid var(--sr-rule);padding:12px 14px;font:16px var(--sr-sans);color:var(--sr-ink);background:#fff}.ask input:focus-visible,.ask button:focus-visible,.ask a:focus-visible{outline:2px solid var(--sr-gold);outline-offset:2px}' +
    '.ask form .sr-btn{cursor:pointer}.ask-c{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.ask-c button{border:1px solid var(--sr-rule);background:var(--sr-cream);padding:7px 12px;font:13px var(--sr-sans);color:var(--sr-ink);cursor:pointer}.ask-c button:hover{border-color:var(--sr-ink)}' +
    '.ask-a:not(:empty){border-top:1px solid var(--sr-rule);border-bottom:1px solid var(--sr-rule);margin:18px 0;padding:14px 0}.ask .ask-h{font-size:13px;color:#6f6a60;margin:0 0 6px}.ask .ask-n{font-size:14px;color:#8a6a3c;margin:0 0 6px}' +
    '.ask-g{padding:10px 0 12px;border-bottom:1px solid var(--sr-rule)}.ask-g:last-child{border-bottom:0;padding-bottom:0}.ask-gh{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.ask-g h3{font-family:var(--sr-serif);font-weight:400;font-size:19px;margin:0;color:var(--sr-ink)}.ask-g a{font-size:13px;color:#8a6a3c;white-space:nowrap}' +
    '.ask ul{list-style:none;margin:4px 0 0;padding:0}.ask li{font-size:16px;line-height:1.45;color:var(--sr-ink);padding:3px 0;overflow-wrap:anywhere}.ask li small{display:block;font-size:13px;color:#6f6a60}.ask li.hot::before{content:"\\25CF  ";color:var(--sr-gold)}.ask .ask-g a.ask-m{white-space:normal;font-size:16px;color:var(--sr-ink)}' +
    '.ask-open{border:1px solid var(--sr-ink);background:#fff;color:var(--sr-ink);padding:9px 14px;font:12px var(--sr-sans);letter-spacing:.12em;text-transform:uppercase;cursor:pointer;white-space:nowrap}.ask-open:hover{background:var(--sr-ink);color:var(--sr-cream)}' +
    '.ask-over{position:fixed;inset:0;background:rgba(24,22,17,.55);z-index:950;overflow:auto;padding:60px 16px}.ask-over[hidden]{display:none}.ask-over .ask{max-width:820px;margin:0 auto;position:relative}.ask-x{position:absolute;top:10px;right:10px;border:0;background:none;font-size:26px;line-height:1;width:44px;height:44px;cursor:pointer;color:var(--sr-ink)}' +
    '@media (max-width:640px){.ask{padding:18px 16px}.ask form .sr-btn{padding-left:16px;padding-right:16px}.ask-over{padding:16px 10px 90px}.pt-title{min-width:0}}';
  document.head.appendChild(css);

  /* ---------- what's saved ---------- */
  function pool(list, n, fn) { // a few requests at a time
    var i = 0; function next() { if (i >= list.length) return Promise.resolve(); var x = list[i++]; return fn(x).then(next); }
    return Promise.all(Array.apply(null, { length: n }).map(next));
  }
  // Projects that only have a card on the All projects page (no portal yet)
  function cards() {
    return fetch('admin-home.html', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.text() : Promise.reject(new Error('home ' + r.status)); }).then(function (h) {
      return Array.prototype.map.call(new DOMParser().parseFromString(h, 'text/html').querySelectorAll('.ah-projects .ah-proj[data-id]'), function (c) {
        function txt(q) { var e = c.querySelector(q); return e ? e.textContent.trim().replace(/^—$/, '') : ''; }
        return { id: c.dataset.id, name: txt('h2'), who: txt('.ah-who'), type: txt('.ah-type'), phase: txt('.ah-ph') === 'Open project' ? '' : txt('.ah-ph'), hold: c.classList.contains('hold'),
          flags: Array.prototype.map.call(c.querySelectorAll('.ah-flags li'), function (l) { return l.textContent.trim(); }).filter(function (f) { return f !== 'Details to add'; }) };
      });
    });
  }
  function load() {
    if (data && Date.now() - loadedAt < 60000) return Promise.resolve(data);
    if (loading) return loading;
    var api = P().api, d = { projects: [], leads: [], contacts: [], calendar: {}, extra: {}, failed: [] };
    function soft(what, p) { return p.catch(function (e) { console.warn('ask: ' + what, e); d.failed.push(what); return null; }); }
    loading = Promise.all([api('projects'), soft('leads', api('leads')), soft('contacts and calendar', api('project/company')), soft('dashboard cards', cards())]).then(function (r) {
      var co = r[2] || {}, state = co.projectStatus || {}, by = {};
      (r[0].projects || []).forEach(function (p) { by[p.id] = Object.assign({}, p, { setup: true, flags: [] }); });
      (r[3] || []).forEach(function (c) { if (!by[c.id]) by[c.id] = Object.assign({ clients: [] }, c); });
      d.projects = Object.keys(by).map(function (k) { var p = by[k]; p.closed = state[k] === 'closed'; p.hidden = state[k] === 'hidden'; return p; });
      d.leads = (r[1] && r[1].leads) || []; d.contacts = co.contacts || []; d.calendar = co.workCalendar || {};
      return pool(d.projects.filter(function (p) { return p.setup || p.id === 'rusk'; }), 5, function (p) {
        return soft(p.name, api('project/' + encodeURIComponent(p.id))).then(function (doc) {
          if (!doc) { p.failed = true; return; }
          p.doc = doc; var m = doc.meta || {};
          if (!p.setup && Object.keys(doc).length > 1) { p.setup = true; p.clients = m.clients || []; p.phase = m.phase || p.phase; p.address = m.address || ''; p.total = m.total; }
        });
      });
    }).then(function () { data = d; loadedAt = Date.now(); loading = null; return d; }, function (e) { loading = null; throw e; });
    return loading;
  }
  // Lead pages, consult and survey notes are only fetched when a question needs them
  function more(d, ids) {
    return pool(ids.slice(0, 40), 5, function (id) {
      var l = d.leads.filter(function (x) { return x.id === id; })[0] || {}, x = {}, api = P().api, base = 'leads/' + encodeURIComponent(id) + '/';
      function part(on, path, put) { return on ? api(base + path).then(put).catch(function (e) { console.warn('ask: ' + path, e); if (d.failed.indexOf('some lead notes') < 0) d.failed.push('some lead notes'); }) : Promise.resolve(); }
      return Promise.all([part(l.pageKey, 'page', function (r) { x.page = r.page; }), part(l.consultForm, 'consult', function (r) { x.consult = r.consult; }), part(l.surveyForm, 'survey', function (r) { x.survey = r.consult; })]).then(function () { d.extra[id] = x; });
    });
  }

  /* ---------- the box ---------- */
  var ids = 0;
  function make(el, where) {
    var id = 'ask-' + (++ids), HOME = ['What’s coming up this week?', 'What still needs to be ordered?', 'Who has an unpaid invoice?', 'What are we waiting on?', 'Which leads need a follow-up?'],
      JOB = ['Where are we on this job?', 'What still needs to be ordered?', 'What did they pick?', 'What’s the floor square footage?', 'When does it start?'];
    el.innerHTML = '<section class="ask" aria-labelledby="' + id + '">' + (where === 'home' ? '' : '<button type="button" class="ask-x" aria-label="Close">&times;</button>') + '<h2 id="' + id + '">Ask about any project</h2><p class="ask-s">Type a question or a few words, with the project’s name. It looks through everything saved in the portal.</p>' +
      '<form><input type="text" enterkeyhint="search" autocomplete="off" maxlength="200" aria-labelledby="' + id + '" placeholder="Ask or search"><button class="sr-btn" type="submit">Ask</button></form><div class="ask-a" aria-live="polite"></div><div class="ask-c"></div></section>';
    var f = el.querySelector('form'), inp = el.querySelector('input'), out = el.querySelector('.ask-a');
    el.querySelector('.ask-c').innerHTML = (where === 'home' ? HOME : here() ? JOB : HOME).map(function (t) { return '<button type="button">' + esc(t) + '</button>'; }).join('');
    el.querySelector('.ask-c').onclick = function (e) { var b = e.target.closest('button'); if (b) { inp.value = b.textContent; go(); } };
    f.onsubmit = function (e) { e.preventDefault(); go(); };
    function go() {
      var q = inp.value.trim(), my = ++turn; if (!q) { inp.focus(); return; }
      if (!P()) { out.innerHTML = '<p class="ask-n">Sign in to the portal to search.</p>'; return; }
      out.innerHTML = '<p class="ask-h">Looking&hellip;</p>';
      load().then(function (d) {
        var o = { project: here() }, r = window.SRAsk.answer(q, d, o);
        return r.need.length ? more(d, r.need).then(function () { return [window.SRAsk.answer(q, d, o), d]; }) : [r, d];
      }).then(function (x) { if (my === turn) out.innerHTML = draw(x[0], x[1]); })
        .catch(function (e) { console.warn(e); if (my === turn) out.innerHTML = '<p class="ask-n">That didn’t load. Check your connection and try again.</p>'; });
    }
    return inp;
  }
  function draw(r, d) {
    var notes = r.notes.slice(); if (d.failed.length) notes.push('Couldn’t load: ' + d.failed.join(', ') + '. This answer may be missing something.');
    return '<p class="ask-h">' + esc(r.heard) + '</p>' + notes.map(function (n) { return '<p class="ask-n">' + esc(n) + '</p>'; }).join('') +
      r.groups.map(function (g) {
        return '<div class="ask-g"><div class="ask-gh"><h3>' + esc(g.title) + '</h3><a href="' + esc(g.href) + '">' + esc(g.link) + ' &rarr;</a></div><ul>' + g.lines.map(function (l) { return '<li' + (l.hot ? ' class="hot"' : '') + '>' + esc(l.t) + (l.s ? '<small>' + esc(l.s) + '</small>' : '') + '</li>'; }).join('') + '</ul></div>';
      }).join('') +
      r.matches.map(function (m) { return '<div class="ask-g"><p class="ask-h">' + esc(m.where) + '</p><a class="ask-m" href="' + esc(m.href) + '">' + esc(m.text) + '</a>' + (m.more ? '<ul><li><small>' + esc(m.more) + '</small></li></ul>' : '') + '</div>'; }).join('');
  }

  function start() {
    if (home) { make(home, 'home'); return; }
    var bar = document.querySelector('.pt-bar .pt-user') || document.querySelector('.pt-bar-in'); if (!bar || document.querySelector('.ask-open')) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'ask-open'; b.textContent = 'Search'; bar.insertBefore(b, bar.firstChild);
    var over = null, inp;
    function close() { over.hidden = true; b.focus(); }
    b.onclick = function () {
      if (!over) {
        over = document.createElement('div'); over.className = 'ask-over'; over.setAttribute('role', 'dialog'); over.setAttribute('aria-modal', 'true'); over.setAttribute('aria-label', 'Ask about any project');
        document.body.appendChild(over); inp = make(over, 'page'); over.querySelector('.ask-x').onclick = close;
        over.addEventListener('click', function (e) { if (e.target === over) close(); }); over.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      }
      over.hidden = false; inp.focus();
    };
  }
  if (window.SRPortal) start(); else document.addEventListener('sr-portal-ready', start, { once: true });
})();
