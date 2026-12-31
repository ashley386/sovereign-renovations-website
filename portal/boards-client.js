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
    var l = Number(b.limit) || 0, price = (Number(o.cost) || 0) * (Number(o.qty) || 1);   // admin preview: cost vs allowance (markup is never shown to clients)
    if (b.addon) return Math.round(price);
    return l > 0 ? Math.max(0, Math.round(price - l)) : 0;
  }
  function hasLimit(b) { return b.hasLimit === true || Number(b.limit) > 0; }
  // Used by upgrades.js. The amount over on a "choose several" board: the server adds it up for clients (they never get costs);
  // an admin previewing has the costs, so it's worked out here.
  window.SRMany = {
    board: function (id) { return boards.filter(function (b) { return b.id === id && b.many; })[0] || null; },
    hasLimit: hasLimit,
    over: function (b, choice) {
      if (typeof b.over === 'number') return b.over;
      var t = window.SRPicks(b, choice).reduce(function (s, p) { return s + (Number(p.o.cost) || 0) * p.qty; }, 0), l = Number(b.limit) || 0;
      return b.addon ? Math.round(t) : l > 0 ? Math.max(0, Math.round(t - l)) : 0;
    }
  };
  // "Coming soon" sections: the client sees the name and note, no options yet. The server sends them as soon:true with no options.
  function isSoon(b) { return b.soon === true || b.status === 'soon'; }
  var soon = boards.filter(function (b) { return isSoon(b) && !b.hidden; });
  var show = boards.filter(function (b) { return !isSoon(b) && (b.status === undefined || b.status === 'sent' || b.status === 'draft'); });

  if (!show.length && !soon.length) {
    main.innerHTML = '<section class="pt-card"><h2>Nothing to choose yet</h2><p>Your selection boards will show up here as Ashley gets them ready. Each one lets you compare options and pick your favorite.</p></section>';
    return;
  }
  // A "choose several" board (hooks, towel bars, pulls): each item has its own quantity and Approve button, and nothing is declined.
  // The allowance covers the whole board, so the budget tag sits under the items and counts everything approved.
  function manyCard(b, o, locked) {
    var img = o.photo ? '#fff url(' + o.photo + ') center/contain no-repeat' : (o.bg || '#ece6da'), each = b.addon ? Math.round(typeof o.upgrade === 'number' ? o.upgrade : Number(o.cost) || 0) : 0;
    var qid = 'q-' + esc(b.id) + '-' + esc(o.id), dis = locked ? ' disabled' : '';
    return '<div class="pt-option pt-many" data-opt="' + esc(o.id) + '" data-qty="' + (Number(o.qty) || 1) + '">' +
      (/^https?:\/\//i.test(o.link || '')
        ? '<a class="pt-opt-img pt-opt-link" href="' + esc(o.link) + '" target="_blank" rel="noopener noreferrer" title="See this product" style="background:' + esc(img) + '"><span>View product &#8599;</span></a>'
        : '<div class="pt-opt-img" style="background:' + esc(img) + '"></div>') +
      '<div class="pt-opt-body"><span class="pt-opt-letter">Option ' + esc(o.letter) + '</span><h4>' + esc(o.name) + '</h4>' + (o.details ? '<p>' + esc(o.details) + '</p>' : '') +
      (each ? '<span class="pt-budget over pt-each">+' + money(each) + ' each &middot; not in original estimate</span>' : '') +
      '<div class="pt-qty"><label for="' + qid + '">How many?</label><button type="button" class="pt-q" data-step="-1" aria-label="One fewer"' + dis + '>&minus;</button>' +
      '<input id="' + qid + '" class="pt-qn" type="number" inputmode="numeric" min="1" max="999" step="1"' + dis + '><button type="button" class="pt-q" data-step="1" aria-label="One more"' + dis + '>+</button></div>' +
      '<div class="pt-many-act"><button type="button" class="pt-mk"' + dis + '>Approve</button><button type="button" class="pt-off" hidden' + dis + '>Remove</button></div></div></div>';
  }
  function board(b) {
    var opts = b.options || [], draft = b.status === 'draft', locked = !!b.locked || (adminLock(b));
    return '<section class="pt-card pt-sel-board' + (draft ? ' soon' : '') + (b.many ? ' many' : '') + (locked ? ' locked' : '') + '" id="' + esc(b.id) + '" data-sec="board-' + esc(b.id) + '"' + (locked ? ' data-locked="1"' : '') + '>' +
      '<div class="pt-card-head"><div><span class="sr-label">' + esc(b.group || 'Selection') + (draft ? ' &middot; draft, client can&rsquo;t see this yet' : '') + '</span><h2>' + esc(b.name) + '</h2></div>' +
      '<span class="pt-count">' + (b.due ? 'Choose by ' + esc(nice(b.due)) : opts.length + ' option' + (opts.length === 1 ? '' : 's')) + '</span></div>' +
      (b.note || (b.range && (b.showRange || b.showRange === undefined)) ? '<p class="pt-board-note">' + esc(b.note) + (b.range && (b.showRange || b.showRange === undefined) ? ' <b>Your estimate range: ' + esc(b.range) + '</b>' : '') + '</p>' : '') +
      '<div class="pt-options n' + Math.min(Math.max(opts.length, 1), 3) + '">' + opts.map(function (o) {
        if (b.many) return manyCard(b, o, locked);
        var up = upgrade(b, o), img = o.photo ? '#fff url(' + o.photo + ') center/contain no-repeat' : (o.bg || '#ece6da');
        return '<label class="pt-option"><input type="radio" name="' + esc(b.id) + '" value="' + esc(o.id) + '">' +
          (/^https?:\/\//i.test(o.link || '')
            ? '<a class="pt-opt-img pt-opt-link" href="' + esc(o.link) + '" target="_blank" rel="noopener noreferrer" title="See this product" style="background:' + esc(img) + '"><span>View product &#8599;</span></a>'
            : '<div class="pt-opt-img" style="background:' + esc(img) + '"></div>') +
          '<div class="pt-opt-body"><span class="pt-opt-letter">Option ' + esc(o.letter) + '</span><h4>' + esc(o.name) + '</h4>' + (o.details ? '<p>' + esc(o.details) + '</p>' : '') +
          '<span class="pt-budget ' + (up ? 'over' : 'ok') + '">' + (up ? '+' + money(up) + (b.addon ? ' &middot; not in original estimate' : ' over budget') : 'In budget') + '</span>' +
          '<span class="pt-approve"><span class="pt-ap-do">Approve</span><span class="pt-ap-done">&#10003; Approved</span><span class="pt-ap-no">Declined</span><span class="pt-ap-swap">Choose this instead</span></span></div></label>';
      }).join('') + '</div>' + (b.many ? '<p class="pt-board-total" aria-live="polite"></p>' : '') +
      (locked ? '<p class="pt-lock">&#128274; This selection is locked because it&rsquo;s been ordered. If something needs to change, <a href="index.html#message">message us</a>.</p>'
        : '<div class="pt-sel-foot">' + suggestHTML(b) + '<button type="button" class="sr-btn ghost pt-clear" data-board="' + esc(b.id) + '">Clear selection</button></div>') +
      (b.many ? '<p class="pt-board-fine">Choose as many of these as you need and set how many of each. Approving saves it. ' + (b.addon ? 'These weren&rsquo;t in your original estimate, so approving an item approves its price as a change order.' : hasLimit(b) ? 'If everything together goes over budget, approving it approves the amount over as a change order.' : '') + ' You can change it until we order.</p>'
        : opts.some(function (o) { return upgrade(b, o) > 0; }) ? '<p class="pt-board-fine">Choosing an option saves your selection. ' + (b.addon ? 'This wasn&rsquo;t in your original estimate, so choosing an option approves its price as a change order.' : 'Choosing an option that&rsquo;s over budget approves the amount over as a change order.') + ' You can change or clear it until we order.</p>' : '') +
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
    return window.SROrdered(b);
  }
  var DECLINED = '.pt-options:has(input:checked) .pt-option:not(:has(input:checked))';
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
    /* Each board is one choice, so once an option is approved the others read "Declined". This follows the approved option,
       with nothing extra saved: switching or clearing the choice updates it. Until it's locked they can still switch. */
    '.pt-approve > .pt-ap-no,.pt-approve > .pt-ap-swap{display:none}' +
    DECLINED + ' .pt-ap-do{display:none}' +
    DECLINED + ' .pt-ap-no{display:inline-block;background:#ece8e0;color:#5d5850;border:1px solid #ece8e0}' +
    DECLINED + ' .pt-ap-swap{display:inline-block;padding:8px 0 8px 14px;letter-spacing:0;text-transform:none;font-size:14px;color:#8a6a3c;text-decoration:underline}' +
    DECLINED + ' .pt-opt-img{opacity:.55}' +
    DECLINED + ' > input:focus-visible ~ .pt-opt-body .pt-ap-swap{outline:2px solid #8a6a3c;outline-offset:2px}' +
    '.pt-sel-board.locked .pt-approve > .pt-ap-swap{display:none!important}' +
    '.pt-many{cursor:default}.pt-many.on{border-color:var(--sr-ink);box-shadow:0 0 0 1px var(--sr-ink)}.pt-sel-board.locked .pt-many.on{opacity:1!important}' +
    '.pt-qty{display:flex;align-items:center;gap:6px;margin-top:14px}.pt-qty label{font-size:14px;margin:0 6px 0 0}' +
    '.pt-option .pt-qty .pt-qn{position:static;width:58px;height:40px;text-align:center;font:inherit;font-size:16px;border:1px solid #cfc7b8;background:#fff;-moz-appearance:textfield;appearance:textfield}' +
    '.pt-qn::-webkit-inner-spin-button,.pt-qn::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}' +
    '.pt-q{width:40px;height:40px;border:1px solid #cfc7b8;background:#fff;color:#2b2620;font-size:18px;line-height:1;cursor:pointer;padding:0}' +
    '.pt-many-act{display:flex;align-items:center;gap:14px;margin-top:12px}.pt-mk{padding:8px 18px;font:inherit;font-size:13px;letter-spacing:.12em;text-transform:uppercase;border:1px solid #8a6a3c;color:#8a6a3c;background:transparent;cursor:pointer}' +
    '.pt-mk:hover{background:#8a6a3c;color:#fff}.pt-mk.done,.pt-mk.done:hover{background:#2f2a25;border-color:#2f2a25;color:#fff;cursor:default}' +
    '.pt-off{border:0;background:none;padding:0;font:inherit;font-size:14px;color:#8a6a3c;text-decoration:underline;cursor:pointer}.pt-off[hidden]{display:none}' +
    '.pt-sel-board.locked .pt-many .pt-mk:not(.done),.pt-sel-board.locked .pt-off,.pt-sel-board.locked .pt-q{display:none}' +
    '.pt-board-total{margin:0 0 6px;font-size:15px}.pt-board-total .pt-budget{margin:0 10px 0 0}.pt-board-total:empty{display:none}' +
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
