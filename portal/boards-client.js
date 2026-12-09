/* Client selections page: builds the boards from sr-portal-boards (synced by auth.js).
   Clients receive only boards that were shared with them, already stripped of costs; each option carries its upgrade amount.
   When an admin opens this page ("Preview as client"), drafts show too, marked as hidden from the client. */
(function () {
  var main = document.querySelector('.pt-sel-main'); if (!main) return;
  var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var boards = []; try { boards = JSON.parse(localStorage.getItem('sr-portal-boards')) || []; } catch (e) {}
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function nice(iso) { var p = (iso || '').split('-'); return p.length === 3 ? MON[+p[1] - 1] + ' ' + (+p[2]) : ''; }
  function upgrade(b, o) {
    if (typeof o.upgrade === 'number') return o.upgrade;                       // client copy from the server
    var l = Number(b.limit) || 0, price = (Number(o.cost) || 0) * (Number(o.qty) || 1) * (1 + (Number(o.markup) || 0) / 100);   // admin preview: cost x qty x (1 + markup) vs allowance
    if (b.addon) return Math.round(price);
    return l > 0 ? Math.max(0, Math.round(price - l)) : 0;
  }
  // "Coming soon" sections: the client sees the name and note, no options yet. The server sends them as soon:true with no options.
  function isSoon(b) { return b.soon === true || b.status === 'soon'; }
  var soon = boards.filter(function (b) { return isSoon(b) && !b.hidden; });
  var show = boards.filter(function (b) { return !isSoon(b) && (b.status === undefined || b.status === 'sent' || b.status === 'draft'); });

  if (!show.length && !soon.length) {
    main.innerHTML = '<section class="pt-card"><h2>Nothing to choose yet</h2><p>Your selection boards will show up here as Ashley gets them ready. Each one lets you compare options and pick your favorite.</p></section>';
    return;
  }
  function board(b) {
    var opts = b.options || [], draft = b.status === 'draft', locked = !!b.locked || (adminLock(b));
    return '<section class="pt-card pt-sel-board' + (draft ? ' soon' : '') + (locked ? ' locked' : '') + '" id="' + esc(b.id) + '" data-sec="board-' + esc(b.id) + '"' + (locked ? ' data-locked="1"' : '') + '>' +
      '<div class="pt-card-head"><div><span class="sr-label">' + esc(b.group || 'Selection') + (draft ? ' &middot; draft, client can&rsquo;t see this yet' : '') + '</span><h2>' + esc(b.name) + '</h2></div>' +
      '<span class="pt-count">' + (b.due ? 'Choose by ' + esc(nice(b.due)) : opts.length + ' option' + (opts.length === 1 ? '' : 's')) + '</span></div>' +
      (b.note || (b.range && (b.showRange || b.showRange === undefined)) ? '<p class="pt-board-note">' + esc(b.note) + (b.range && (b.showRange || b.showRange === undefined) ? ' <b>Your estimate range: ' + esc(b.range) + '</b>' : '') + '</p>' : '') +
      '<div class="pt-options n' + Math.min(Math.max(opts.length, 1), 3) + '">' + opts.map(function (o) {
        var up = upgrade(b, o), img = o.photo ? '#fff url(' + o.photo + ') center/contain no-repeat' : (o.bg || '#ece6da');
        return '<label class="pt-option"><input type="radio" name="' + esc(b.id) + '" value="' + esc(o.id) + '">' +
          (/^https?:\/\//i.test(o.link || '')
            ? '<a class="pt-opt-img pt-opt-link" href="' + esc(o.link) + '" target="_blank" rel="noopener noreferrer" title="See this product" style="background:' + esc(img) + '"><span>View product &#8599;</span></a>'
            : '<div class="pt-opt-img" style="background:' + esc(img) + '"></div>') +
          '<div class="pt-opt-body"><span class="pt-opt-letter">Option ' + esc(o.letter) + '</span><h4>' + esc(o.name) + '</h4>' + (o.details ? '<p>' + esc(o.details) + '</p>' : '') +
          '<span class="pt-budget ' + (up ? 'over' : 'ok') + '">' + (up ? '+' + money(up) + (b.addon ? ' &middot; not in original estimate' : ' over budget') : 'In budget') + '</span>' +
          '<span class="pt-approve"><span class="pt-ap-do">Approve</span><span class="pt-ap-done">&#10003; Approved</span></span></div></label>';
      }).join('') + '</div>' +
      (locked ? '<p class="pt-lock">&#128274; This selection is locked because it&rsquo;s been ordered. If something needs to change, <a href="index.html#message">message us</a>.</p>'
        : '<div class="pt-sel-foot">' + suggestHTML(b) + '<button type="button" class="sr-btn ghost pt-clear" data-board="' + esc(b.id) + '">Clear selection</button></div>') +
      (opts.some(function (o) { return upgrade(b, o) > 0; }) ? '<p class="pt-board-fine">Choosing an option saves your selection. ' + (b.addon ? 'This wasn&rsquo;t in your original estimate, so choosing an option approves its price as a change order.' : 'Choosing an option that&rsquo;s over budget approves the amount over as a change order.') + ' You can change or clear it until we order.</p>' : '') +
      '</section>';
  }
  // "Don't see anything you like here?" box at the bottom of each section: the client sends a link (and an optional note),
  // which goes to Ashley as a portal message titled with the section's name.
  function suggestHTML(b) {
    return '<details class="pt-suggest" data-board="' + esc(b.id) + '"><summary>Don&rsquo;t see anything you like here? Send me a link!</summary><div class="pt-suggest-body">' +
      '<p>Paste a link to something you love and we&rsquo;ll check the price, availability and fit, then add it to this section.</p>' +
      '<label>Link to the item</label><input type="url" class="pt-sg-link" placeholder="https://">' +
      '<label>Anything we should know? (optional)</label><textarea class="pt-sg-note" placeholder="Color, size, finish..."></textarea>' +
      '<button class="sr-btn pt-sg-send" type="button">Send to Ashley</button> <span class="pt-sg-ok" hidden>Sent! We&rsquo;ll take a look.</span></div></details>';
  }
  main.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.pt-sg-send'); if (!btn) return;
    var box = btn.closest('.pt-suggest'), id = box.dataset.board, bd = boards.filter(function (x) { return x.id === id; })[0] || {};
    var link = box.querySelector('.pt-sg-link').value.trim(), note = box.querySelector('.pt-sg-note').value.trim();
    if (!/^https?:\/\/\S+$/i.test(link)) { alert('Please paste the full link, starting with https://'); box.querySelector('.pt-sg-link').focus(); return; }
    var P = window.SRPortal; if (!P || P.mode !== 'live') { alert('This sends once you are signed in to the portal.'); return; }
    if (P.me && P.me.role === 'admin') { alert('This is the client preview, so nothing was sent.'); return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    P.api('project/' + P.project + '/messages', { method: 'POST', body: JSON.stringify({ topic: String(bd.name || 'Selections').slice(0, 60), board: id, link: link, note: note,
      text: 'Here’s something I like for ' + (bd.name || 'this section') + ': ' + link + (note ? '\n\n' + note : '') }) })
      .then(function (r) {
        try { localStorage.setItem('sr-portal-messages', JSON.stringify(r.messages)); } catch (e2) {}
        box.querySelector('.pt-sg-link').value = ''; box.querySelector('.pt-sg-note').value = '';
        var ok = box.querySelector('.pt-sg-ok'); ok.hidden = false; setTimeout(function () { ok.hidden = true; }, 5000);
      }).catch(function () { alert('Sorry, that didn’t send. Please try again.'); })
      .then(function () { btn.disabled = false; btn.textContent = 'Send to Ashley'; });
  });
  // On the admin preview, boards don't carry the client's "locked" flag, so work it out the same way the server does.
  function adminLock(b) {
    if (b.locked === true) return true; if (b.locked === false || typeof b.options === 'undefined') return false;
    var o = {}; try { o = JSON.parse(localStorage.getItem('sr-portal-orders')) || {}; } catch (e) {}
    var s = (o.items || {})[b.id]; return !!(s && (s.status === 'ordered' || s.status === 'received'));
  }
  var st = document.createElement('style');
  st.textContent = '.pt-sel-board.locked .pt-option{cursor:default}.pt-sel-board.locked .pt-option:not(:has(input:checked)){opacity:.45}' +
    '.pt-lock{font-size:14px;background:#f6f1e6;padding:10px 12px;margin:14px 0 0;color:#5d5850}.pt-lock a{color:inherit}' +
    '.pt-opt-link{display:flex;align-items:flex-end;justify-content:flex-end;text-decoration:none;cursor:pointer}' +
    '.pt-opt-link span{margin:8px;background:rgba(255,255,255,.92);color:#2b2620;font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:4px 8px;opacity:.85}' +
    '.pt-opt-link:hover span{opacity:1;text-decoration:underline}' +
    '.pt-soon{opacity:.85;background:#faf8f3}.pt-soon .pt-count{font-style:italic}' +
    '.pt-sg-ok{margin-left:10px;color:#3f6b3a;font-size:14px}' +
    /* An "Approve" button on each option instead of the round radio button; the chosen option shows "Approved". */
    '.pt-option{position:relative}.pt-option > input[type=radio]{position:absolute!important;opacity:0!important;width:1px!important;height:1px!important;pointer-events:none;margin:0}' +
    '.pt-approve{display:block;margin-top:14px}.pt-approve > span{display:inline-block;padding:8px 18px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;cursor:pointer}' +
    '.pt-ap-do{border:1px solid #8a6a3c;color:#8a6a3c;background:transparent}.pt-option:hover .pt-ap-do{background:#8a6a3c;color:#fff}' +
    '.pt-ap-done{display:none!important;background:#2f2a25;color:#fff;border:1px solid #2f2a25}' +
    '.pt-option > input:checked ~ .pt-opt-body .pt-ap-do{display:none}.pt-option > input:checked ~ .pt-opt-body .pt-ap-done{display:inline-block!important}' +
    '.pt-option > input:focus-visible ~ .pt-opt-body .pt-ap-do{outline:2px solid #8a6a3c;outline-offset:2px}' +
    '.pt-sel-board.locked .pt-ap-do{display:none}' +
    '.pt-sel-foot{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 20px;margin-top:22px;border-top:1px solid var(--sr-rule,#e4ded3);padding-top:16px}' +
    '.pt-sel-foot .pt-suggest{flex:1 1 320px;margin:0;border:0;padding:0}.pt-sel-foot .pt-clear{flex:0 0 auto;padding:8px 16px;font-size:14px;background:transparent;border:1px solid #8a6a3c;color:#8a6a3c;text-decoration:none;cursor:pointer}' +
    '.pt-sel-foot .pt-clear:disabled{opacity:.4;cursor:default}' +
    '.pt-clear-row{margin-top:12px}.pt-clear{background:none;border:0;padding:0;font:inherit;font-size:14px;color:#8a6a3c;text-decoration:underline;cursor:pointer}';
  document.head.appendChild(st);
  var groups = [];
  show.forEach(function (b) { var g = b.group || 'Selections'; if (groups.indexOf(g) < 0) groups.push(g); });
  function slug(g) { return 'g-' + g.toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
  main.innerHTML = groups.map(function (g) {
    return '<h2 class="pt-group" id="' + slug(g) + '">' + esc(g) + '</h2>' + show.filter(function (b) { return (b.group || 'Selections') === g; }).map(board).join('');
  }).join('') + (soon.length ? '<h2 class="pt-group" id="g-coming-soon">Coming soon</h2>' + soon.map(function (b) {
    return '<section class="pt-card pt-sel-board pt-soon" id="' + esc(b.id) + '"><div class="pt-card-head"><div><span class="sr-label">' + esc(b.group || 'Selection') + '</span><h2>' + esc(b.name) + '</h2></div>' +
      '<span class="pt-count">Options coming soon</span></div>' +
      (b.note ? '<p class="pt-board-note">' + esc(b.note) + '</p>' : '<p class="pt-board-note">We&rsquo;re putting your options together for this one. You&rsquo;ll get a note when it&rsquo;s ready to choose.</p>') + '</section>';
  }).join('') : '');
  main.querySelectorAll('.pt-sel-board[data-locked] .pt-option input').forEach(function (i) { i.disabled = true; });
  var tabs = document.getElementById('pt-tabs');
  if (tabs) tabs.innerHTML = groups.length + (soon.length ? 1 : 0) > 1 ? groups.map(function (g, i) {
    return '<a href="#' + slug(g) + '"' + (i ? '' : ' class="on"') + '>' + esc(g) + ' <b>' + show.filter(function (b) { return (b.group || 'Selections') === g; }).length + '</b></a>';
  }).join('') + (soon.length ? '<a href="#g-coming-soon">Coming soon <b>' + soon.length + '</b></a>' : '') : '';

  // An admin previewing sees what the client sees and can choose or clear on the client's behalf (it saves for the client).
  document.addEventListener('sr-portal-ready', function () {
    var P = window.SRPortal; if (!P || !P.me || P.me.role !== 'admin') return;
    var n = document.createElement('p'); n.className = 'pt-admin-note'; n.innerHTML = 'You&rsquo;re viewing as the client. Anything you choose or clear here saves for them, just as if they did it.';
    main.insertBefore(n, main.firstChild);
  });
})();
