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
    var l = Number(b.limit) || 0, price = (Number(o.cost) || 0) * (Number(o.qty) || 1);   // admin preview: cost vs allowance, no markup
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
          '<span class="pt-budget ' + (up ? 'over' : 'ok') + '">' + (up ? '+' + money(up) + (b.addon ? ' &middot; not in original estimate' : ' over budget') : 'In budget') + '</span></div></label>';
      }).join('') + '</div>' +
      (locked ? '<p class="pt-lock">&#128274; This selection is locked because it&rsquo;s been ordered. If something needs to change, <a href="index.html#message">message us</a>.</p>'
        : '<div class="pt-clear-row"><button type="button" class="pt-clear" data-board="' + esc(b.id) + '" hidden>Clear my choice</button></div>') +
      (opts.some(function (o) { return upgrade(b, o) > 0; }) ? '<p class="pt-board-fine">Choosing an option saves your selection. ' + (b.addon ? 'This wasn&rsquo;t in your original estimate, so choosing an option approves its price as a change order.' : 'Choosing an option that&rsquo;s over budget approves the amount over as a change order.') + ' You can change or clear it until we order.</p>' : '') +
      '</section>';
  }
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

  // An admin previewing sees exactly what the client sees, but can't choose for her.
  document.addEventListener('sr-portal-ready', function () {
    var P = window.SRPortal; if (!P || !P.me || P.me.role !== 'admin') return;
    main.querySelectorAll('.pt-option input').forEach(function (i) { i.disabled = true; });
    main.querySelectorAll('.pt-clear').forEach(function (c) { c.remove(); });
    var n = document.createElement('p'); n.className = 'pt-admin-note'; n.innerHTML = 'You&rsquo;re previewing as the client. Choices are theirs to make, so options can&rsquo;t be picked here.';
    main.insertBefore(n, main.firstChild);
  });
})();
