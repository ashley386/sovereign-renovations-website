/* Selection board builder (admin). Boards live in sr-portal-boards, which auth.js saves to the portal server.
   Clients only ever receive boards marked "sent", without your costs, vendors or links (the server strips them). */
(function () {
  var KEY = 'sr-portal-boards';
  var GROUPS = ['Cabinets', 'Countertops & tile', 'Hardware & plumbing', 'Lighting', 'Bath', 'Paint & finishes', 'Other'];
  var boards = read(), cur = null, saveTimer = null;
  var $ = function (id) { return document.getElementById(id); };

  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function choices() { try { return JSON.parse(localStorage.getItem('sr-portal-choices')) || {}; } catch (e) { return {}; } }
  function choiceDates() { try { return JSON.parse(localStorage.getItem('sr-portal-choice-dates')) || {}; } catch (e) { return {}; } }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  // Markup is per option (o.markup, a percent) and is for Ashley and Greg only: clients never see it or a marked-up price.
  // New options start at 25%; options saved before markup existed count as 0%.
  var DEFAULT_MARKUP = 25;
  function mk(o) { var m = Number(o.markup); return isFinite(m) && o.markup !== '' && o.markup != null ? m : 0; }
  function price(o) { return (Number(o.cost) || 0) * (Number(o.qty) || 1); }   // what's compared to the allowance (no markup)
  function marked(o) { return price(o) * (1 + mk(o) / 100); }
  function over(b, o) { if (b.addon) return Math.round(price(o)); var l = Number(b.limit) || 0; return l > 0 ? Math.max(0, Math.round(price(o) - l)) : 0; }
  // What the client's price tag says: an add-on board shows the full price as not in the original estimate.
  function tagText(b, up) { return up ? '+' + money(up) + (b.addon ? ' · not in original estimate' : ' over budget') : 'In budget'; }
  function letters(b) { (b.options || []).forEach(function (o, i) { o.letter = String.fromCharCode(65 + i); }); }
  // A "choose several" board (b.many): the client can approve more than one item and set how many of each. The allowance covers them all together.
  function picks(b) { return SRPicks(b, choices()[b.id]); }
  function overAll(b) {
    if (!b.many) { var o = chosen(b); return o ? over(b, o) : 0; }
    var t = picks(b).reduce(function (s, p) { return s + (Number(p.o.cost) || 0) * p.qty; }, 0), l = Number(b.limit) || 0;
    return b.addon ? Math.round(t) : l > 0 ? Math.max(0, Math.round(t - l)) : 0;
  }
  function chosen(b) { // the option the client picked (stored by option id; older saves used the position)
    var c = choices()[b.id]; if (c == null) return null;
    return (b.options || []).filter(function (o) { return o.id === c; })[0] || (typeof c === 'number' ? (b.options || [])[c] : null) || null;
  }

  function save(now) {
    clearTimeout(saveTimer);
    $('ab-saved').textContent = 'Saving…';
    saveTimer = setTimeout(function () { localStorage.setItem(KEY, JSON.stringify(boards)); if (!(window.SRPortal && SRPortal.mode === 'live')) $('ab-saved').textContent = 'Saved in this browser (preview)'; }, now ? 0 : 500);
  }
  document.addEventListener('sr-portal-saved', function (e) { if (e.detail.key === KEY) $('ab-saved').textContent = 'All changes saved ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); });
  document.addEventListener('sr-portal-save-failed', function (e) { if (e.detail.key === KEY) $('ab-saved').textContent = 'Not saved – check your connection and try again'; });

  /* ---------- client suggestions ("Send me a link" on their selections page) ---------- */
  function messages() { try { return JSON.parse(localStorage.getItem('sr-portal-messages')) || []; } catch (e) { return []; } }
  function suggestions(b) {
    return messages().filter(function (m) {
      if (m.from !== 'client') return false;
      if (m.board) return m.board === b.id;
      return m.topic === b.name && /^Here.s something I like for /.test(m.text || '');   // sent before boards were stamped on
    }).map(function (m) {
      var link = m.link || ((m.text || '').match(/https?:\/\/\S+/) || [''])[0];
      var note = m.note != null ? m.note : (m.text || '').split('\n\n').slice(1).join('\n\n');
      return { id: m.id, name: m.name, at: m.at, link: link, note: note };
    });
  }
  function openSuggestions(b) { var done = b.suggestionsDone || {}; return suggestions(b).filter(function (x) { return !done[x.id]; }).length; }
  function sugHTML(b) {
    var list = suggestions(b); if (!list.length) return '';
    var done = b.suggestionsDone || {}, open = list.filter(function (x) { return !done[x.id]; }).length;
    return '<section class="ab-card ab-sug"><div class="ab-card-head"><h2>Client suggestions <small>' + (open ? open + ' to look at' : 'all handled') + '</small></h2><span class="ab-hint">Links the client sent from this section with &ldquo;Send me a link&rdquo;.</span></div>' +
      list.map(function (x) {
        var d = done[x.id], when = x.at ? new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
        return '<div class="ab-sug-row' + (d ? ' done' : '') + '"><div class="ab-sug-main"><div class="ab-sug-meta">' + esc(x.name || 'Client') + (when ? ' &middot; ' + esc(when) : '') + '</div>' +
          (x.link ? '<a class="ab-sug-link" href="' + esc(x.link) + '" target="_blank" rel="noopener">' + esc(x.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70)) + ' &#8599;</a>' : '') +
          (x.note ? '<p class="ab-sug-note">' + esc(x.note) + '</p>' : '') + '</div><div class="ab-sug-act">' +
          (d ? '<span class="ab-sug-st">' + (d === 'added' ? 'Added as an option' : 'Done') + '</span><button type="button" class="ab-sug-btn" data-sug-undo="' + esc(x.id) + '">Undo</button>'
             : (x.link ? '<button type="button" class="sr-btn ab-sug-btn" data-sug-add="' + esc(x.id) + '">Add as option</button>' : '') + '<button type="button" class="sr-btn ghost ab-sug-btn" data-sug-done="' + esc(x.id) + '">Mark done</button>') +
          '</div></div>';
      }).join('') + '</section>';
  }

  /* ---------- side list ---------- */
  function status(b) {
    if (b.hidden) return '<i class="st draft">Hidden</i>';
    if (b.status === 'soon') return '<i class="st wait">Coming soon</i>';
    if (b.status !== 'sent') return '<i class="st draft">Draft</i>';
    if (b.many) { var n = picks(b).length, u = overAll(b); return !n ? '<i class="st wait">Waiting</i>' : u ? '<i class="st up">+' + money(u) + ' over</i>' : '<i class="st ok">Chose ' + n + '</i>'; }
    var o = chosen(b); if (!o) return '<i class="st wait">Waiting</i>';
    var up = over(b, o); return up ? '<i class="st up">+' + money(up) + ' over</i>' : '<i class="st ok">Chose ' + esc(o.letter) + '</i>';
  }
  function side() {
    var html = '', total = 0;
    GROUPS.concat(boards.map(function (b) { return b.group; })).filter(function (g, i, a) { return g && a.indexOf(g) === i; }).forEach(function (g) {
      var list = boards.filter(function (b) { return !b.hidden && (b.group || 'Other') === g; }); if (!list.length) return;
      html += '<div class="ab-group">' + esc(g) + '</div>' + list.map(function (b) {
        var ns = openSuggestions(b);
        return '<a class="ab-item' + (cur && b.id === cur.id ? ' on' : '') + '" href="#' + b.id + '" data-id="' + b.id + '"><span>' + esc(b.name || 'Untitled board') + (ns ? ' <i class="ab-sug-dot" title="' + ns + ' client suggestion' + (ns > 1 ? 's' : '') + '">' + ns + '</i>' : '') + '</span>' + status(b) + '</a>';
      }).join('');
    });
    var hid = boards.filter(function (b) { return b.hidden; });
    if (hid.length) {
      var openHid = showHidden || (cur && cur.hidden);
      html += '<button type="button" class="ab-hidtoggle" data-hidtoggle>' + (openHid ? '&#9662;' : '&#9656;') + ' Hidden boards (' + hid.length + ')</button>' +
        (openHid ? hid.map(function (b) { return '<a class="ab-item ab-hid' + (cur && b.id === cur.id ? ' on' : '') + '" href="#' + b.id + '" data-id="' + b.id + '"><span>' + esc(b.name || 'Untitled board') + '</span>' + status(b) + '</a>'; }).join('') : '');
    }
    boards.forEach(function (b) { if (!b.hidden && b.status === 'sent') total += overAll(b); });
    $('ab-list').innerHTML = html || '<p class="ab-empty">No boards yet. Start one above, or start from a checklist.</p>';
    $('ab-total').innerHTML = 'Client upgrades so far <b>+' + money(total) + '</b>';
  }
  var showHidden = false;
  $('ab-list').addEventListener('click', function (e) { if (e.target.closest('[data-hidtoggle]')) { showHidden = !(showHidden || (cur && cur.hidden)); side(); return; } var a = e.target.closest('[data-id]'); if (!a) return; e.preventDefault(); open(a.dataset.id); });

  /* ---------- editor ---------- */
  function open(id) {
    cur = boards.filter(function (b) { return b.id === id; })[0] || null;
    if (cur) history.replaceState(null, '', '#' + cur.id);
    side(); editor();
  }
  function ordered(b) { return SROrdered(b); }
  function isLocked(b) { return b.locked === true || (b.locked !== false && ordered(b)); }
  function lockHTML(b) {
    if (b.status !== 'sent') return '';
    var on = isLocked(b), why = b.locked === true ? 'You locked it.' : b.locked === false ? 'You unlocked it, so the client can change their choice even though it&rsquo;s ordered.' : ordered(b) ? 'Locked automatically because it&rsquo;s been ordered.' : 'The client can change or clear their choice until it&rsquo;s ordered.';
    return '<div class="ab-lock ' + (on ? 'on' : '') + '"><label class="ab-lock-t"><span class="ad-switch"><input type="checkbox" id="ab-lock"' + (on ? ' checked' : '') + '><span></span></span><b>' + (on ? '&#128274; Locked' : 'Unlocked') + '</b></label><span>' + why + '</span></div>';
  }
  function editor() {
    var main = $('ab-main');
    if (!cur) { main.innerHTML = '<section class="ab-card"><h2>Pick a board</h2><p class="ab-sub">Choose a board on the left, or start a new one.</p></section>'; return; }
    var b = cur, o = chosen(b), d = choiceDates()[b.id], got = b.many ? picks(b) : [];
    main.innerHTML =
      '<section class="ab-card"><div class="ab-card-head"><h2>' + esc(b.name || 'Untitled board') + '</h2><div class="ab-status">' +
        (b.hidden ? '<span class="st draft">Hidden &middot; client can&rsquo;t see this</span>' : b.status === 'soon' ? '<span class="st wait">Coming soon &middot; the client sees this section, but no options yet</span>' : b.status === 'sent' ? (got.length ? '<span class="st ' + (overAll(b) ? 'up' : 'ok') + '">Client chose ' + got.length + ' item' + (got.length === 1 ? '' : 's') + (overAll(b) ? ' &middot; +' + money(overAll(b)) + (b.addon ? ' add-on' : ' over') : '') + (d ? ' &middot; ' + esc(d) : '') + '</span>' : o ? '<span class="st ' + (over(b, o) ? 'up' : 'ok') + '">Client chose Option ' + esc(o.letter) + (d ? ' &middot; ' + esc(d) : '') + '</span>' : '<span class="st wait">Sent &middot; waiting on client</span>') : '<span class="st draft">Draft &middot; client can&rsquo;t see this yet</span>') +
      '</div></div>' + lockHTML(b) + '<div class="ab-fields">' +
        '<label>Board name<input type="text" data-f="name" value="' + esc(b.name) + '"></label>' +
        '<label>Category<select data-f="group">' + GROUPS.map(function (g) { return '<option' + (g === b.group ? ' selected' : '') + '>' + g + '</option>'; }).join('') + '</select></label>' +
        '<label>Room (optional)<input type="text" data-f="room" placeholder="Leave blank for the main room" value="' + esc(b.room || '') + '"></label>' +
        '<label>Due date<input type="date" data-f="due" value="' + esc(b.due) + '"></label>' +
        '<label>Allowance or estimate limit ($)<input type="number" min="0" data-f="limit" value="' + esc(b.limit) + '"><small>Options that cost more than this show the client how much over budget they are. Leave blank if it&rsquo;s all included.</small></label>' +
        '<label class="chk wide"><input type="checkbox" data-f="addon"' + (b.addon ? ' checked' : '') + '> Not in the original estimate (add-on): the client sees each option&rsquo;s full price marked &ldquo;not in original estimate&rdquo; instead of over budget</label>' +
        '<label class="chk wide"><input type="checkbox" data-f="many"' + (b.many ? ' checked' : '') + '> Client can choose more than one and set how many of each (hooks, towel bars, pulls). The allowance covers everything they choose together. Leave this off when they only need one: approving an option declines the others.</label>' +
        '<label class="wide">Range to show the client (optional)<input type="text" data-f="range" placeholder="e.g. $6,000&ndash;$7,000" value="' + esc(b.range) + '"></label>' +
        '<label class="chk"><input type="checkbox" data-f="showRange"' + (b.showRange ? ' checked' : '') + '> Show this range to the client</label>' +
        '<label class="wide">Note to client<textarea data-f="note">' + esc(b.note) + '</textarea></label>' +
      '</div></section>' +
      '<section class="ab-card"><div class="ab-card-head"><h2>Options <small>' + (b.options || []).length + ' &middot; client chooses ' + (b.many ? 'as many as they need' : 'one') + '</small></h2><span class="ab-hint">Your cost &times; qty, compared to the allowance. The client sees &ldquo;In budget&rdquo; or how much over it is.</span></div>' +
        '<div class="ab-opts" id="ab-opts"></div>' +
        '<button class="sr-btn ab-add" type="button" id="ab-lib">+ Add from library</button><button class="sr-btn ghost ab-add ab-lib" type="button" id="ab-add">+ Add a new option</button>' +
        '<button class="sr-btn ghost ab-add ab-lib" type="button" id="ab-photos">Get photos from links</button><span class="ab-photos-msg" id="ab-photos-msg"></span></section>' +
      sugHTML(b) +
      '<div class="ab-footer"><span></span><div>' +
        '<button class="sr-btn ghost" type="button" id="ab-del">Delete board</button>' +
        '<button class="sr-btn ghost" type="button" id="ab-hide">' + (b.hidden ? 'Unhide board' : 'Hide board') + '</button>' +
        '<a class="sr-btn ghost" href="selections.html#' + b.id + '">Preview as client</a>' +
        (b.status === 'soon' ? '<button class="sr-btn ghost" type="button" id="ab-unsend">Take off Coming soon</button>' : b.status !== 'sent' ? '<button class="sr-btn ghost" type="button" id="ab-soon">Show as Coming soon</button>' : '') +
        (b.status === 'sent' ? '<button class="sr-btn ghost" type="button" id="ab-unsend">Hide from client</button>' : '<button class="sr-btn" type="button" id="ab-send">Show to client&hellip;</button>') +
      '</div></div>' +
      '<p class="ab-sendnote">&ldquo;Show to client&rdquo; makes the board appear in their portal, then shows you the email to them. Nothing is emailed unless you click Send. &ldquo;Show as Coming soon&rdquo; lists the section in their portal under Coming soon, with its note but no options, until you show it to them.</p>';
    (b.options || []).forEach(optRow);
    main.querySelectorAll('[data-sug-add],[data-sug-done],[data-sug-undo]').forEach(function (btn) {
      btn.onclick = function () {
        b.suggestionsDone = b.suggestionsDone || {};
        if (btn.dataset.sugUndo) { delete b.suggestionsDone[btn.dataset.sugUndo]; save(true); side(); editor(); return; }
        if (btn.dataset.sugDone) { b.suggestionsDone[btn.dataset.sugDone] = 'done'; save(true); side(); editor(); return; }
        var x = suggestions(b).filter(function (y) { return y.id === btn.dataset.sugAdd; })[0]; if (!x) return;
        var o = { id: rid(), name: 'Client suggestion', details: x.note || '', vendor: '', link: x.link, qty: 1, cost: 0, markup: DEFAULT_MARKUP };
        b.options = b.options || []; b.options.push(o); letters(b);
        b.suggestionsDone[x.id] = 'added'; save(true); side(); editor();
        var row = [].slice.call(main.querySelectorAll('.ab-opt')).filter(function (r) { return r._o === o; })[0];
        if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (row._getPhoto) row._getPhoto(); }
      };
    });
    var lk = $('ab-lock'); if (lk) lk.onchange = function () {
      var want = lk.checked, auto = ordered(b);
      b.locked = want === auto ? undefined : want; if (b.locked === undefined) delete b.locked;   // back to automatic when it matches
      save(true); side(); editor();
    };
    main.querySelectorAll('[data-f]').forEach(function (el) {
      el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', function () {
        var k = el.dataset.f;
        if (k === 'many') {
          if (picks(b).length && b.many && !confirm('The client already approved items here. If you turn this off, they will need to choose again. Turn it off?')) { el.checked = true; return; }
          if (el.checked) b.many = true; else delete b.many;
          save(true); side(); editor(); return;
        }
        b[k] = el.type === 'checkbox' ? el.checked : (k === 'limit' ? (el.value === '' ? '' : Number(el.value)) : el.value);
        if (k === 'limit' || k === 'addon') main.querySelectorAll('.ab-opt').forEach(function (r) { r._calc(); });
        if (k === 'name' || k === 'group') side();
        save();
      });
    });
    $('ab-add').onclick = function () { b.options = b.options || []; var o = { id: rid(), name: '', details: '', vendor: '', link: '', qty: 1, cost: 0, markup: DEFAULT_MARKUP }; b.options.push(o); letters(b); optRow(o); save(); };
    $('ab-lib').onclick = function () { if (window.SRLibrary) SRLibrary.picker(b.name, addFromLib); };
    $('ab-photos').onclick = function () {
      var btn = this, msg = $('ab-photos-msg'), rows = [].slice.call(main.querySelectorAll('.ab-opt')).filter(function (r) { return r._o && !r._o.photo && /^https:\/\//.test(r._o.link || ''); });
      if (!rows.length) { msg.textContent = 'Every option with a link already has a photo.'; return; }
      btn.disabled = true; var got = 0, i = 0;
      (function next() {
        if (i >= rows.length) { btn.disabled = false; msg.textContent = 'Added ' + got + ' of ' + rows.length + ' photos.' + (got < rows.length ? ' Some stores block this; upload those by hand.' : ''); return; }
        msg.textContent = 'Getting photo ' + (i + 1) + ' of ' + rows.length + '…';
        rows[i++]._getPhoto().then(function (ok) { if (ok) got++; next(); });
      })();
    };
    $('ab-del').onclick = function () {
      if (!confirm('Delete the "' + (b.name || 'Untitled') + '" board' + (b.status === 'sent' ? '? The client will no longer see it.' : '?'))) return;
      boards = boards.filter(function (x) { return x !== b; }); cur = boards[0] || null; save(true); side(); editor();
    };
    var s = $('ab-send'); if (s) s.onclick = function () {
      if (!(b.options || []).length) { alert('Add at least one option first.'); return; }
      if (!confirm('Show "' + (b.name || 'this board') + '" to the client in their portal? Next you\'ll see the email to them and decide whether to send it.')) return;
      b.status = 'sent'; delete b.hidden; b.sentAt = new Date().toISOString(); save(true); side(); editor();
      if (window.SRNotify) setTimeout(function () { SRNotify.open(SRNotify.templates.board(b)); }, 600);
    };
    $('ab-hide').onclick = function () {
      if (b.hidden) { delete b.hidden; save(true); side(); editor(); return; }
      if (b.status === 'sent' && !confirm('Hide "' + (b.name || 'this board') + '"? The client will no longer see it in their portal. You can unhide it any time.')) return;
      b.hidden = true; if (b.status === 'sent') b.status = 'draft';
      cur = boards.filter(function (x) { return !x.hidden; })[0] || b; save(true); side(); editor();
      if (cur) history.replaceState(null, '', '#' + cur.id);
    };
    var u = $('ab-unsend'); if (u) u.onclick = function () { b.status = 'draft'; save(true); side(); editor(); };
    // Coming soon: the client sees the section's name and note, no options, so they know it's on the way.
    var sn = $('ab-soon'); if (sn) sn.onclick = function () { b.status = 'soon'; delete b.hidden; save(true); side(); editor(); };
  }

  function optRow(o) {
    var b = cur, box = $('ab-opts'), d = document.createElement('div'), got = b.many ? picks(b).filter(function (p) { return p.o.id === o.id; })[0] : null, pick = b.many ? (got ? o : null) : chosen(b);
    d.className = 'ab-opt' + (pick && pick.id === o.id ? ' chosen' : '');
    var photo = o.photo ? '#fff url(' + o.photo + ') center/contain no-repeat' : (o.bg || '#f3efe7');
    d.innerHTML =
      '<div class="ab-photo-col"><label class="ab-photo" style="background:' + esc(photo) + '"><input type="file" accept="image/*"><span>' + (o.photo || o.bg ? 'Replace photo' : '+ Upload photo') + '</span></label>' +
        '<button type="button" class="ab-fromlink">Get photo &amp; info from link</button></div>' +
      '<div class="ab-opt-fields">' +
        '<div class="ab-opt-top"><span class="pt-opt-letter">Option ' + esc(o.letter) + (pick && pick.id === o.id ? ' &middot; <b>' + (got ? 'client wants ' + got.qty : 'client&#39;s choice') + '</b>' : pick ? ' &middot; <span class="ab-declined">declined</span>' : '') + '</span><span class="ab-opt-acts"><select class="ab-move" title="Move this option to another section"><option value="">Move to…</option>' +
          boards.filter(function (x) { return x !== b && !x.hidden; }).map(function (x) { return '<option value="' + esc(x.id) + '">' + esc((x.room ? x.room + ' · ' : '') + (x.name || 'Untitled')) + '</option>'; }).join('') +
          '</select><button type="button" class="ab-x" title="Remove option">Remove</button></span></div>' +
        '<label>Name<input type="text" data-o="name" value="' + esc(o.name) + '"></label>' +
        '<label>Details<input type="text" data-o="details" value="' + esc(o.details) + '"></label>' +
        '<div class="ab-row3"><label>Vendor<input type="text" data-o="vendor" value="' + esc(o.vendor) + '"></label><label>Link or item #<span class="ab-linkwrap"><input type="text" data-o="link" placeholder="https://" value="' + esc(o.link) + '"><a class="ab-open" target="_blank" rel="noopener" title="Open the product page in a new tab">Open &#8599;</a></span></label><label>Qty<input type="number" min="1" data-o="qty" value="' + esc(o.qty || 1) + '"></label></div>' +
      '</div>' +
      '<div class="ab-price"><div class="ab-cost2"><label>Your cost <em>each</em><input type="number" min="0" step="0.01" data-o="cost" value="' + esc(o.cost || 0) + '"></label>' +
        '<label>Markup %<input type="number" min="0" step="1" data-o="markup" value="' + esc(mk(o)) + '"></label></div>' +
        '<div class="ab-calc"><span>Total cost</span><b class="ab-client"></b></div>' +
        '<div class="ab-calc"><span>With markup <em>only you see this</em></span><span class="ab-ours"></span></div>' +
        '<div class="ab-calc"><span>Client sees</span><span class="ab-tag"></span></div></div>';
    d._calc = function () {
      d.querySelector('.ab-client').textContent = money(price(o));
      d.querySelector('.ab-ours').textContent = money(marked(o));
      var up = over(b, o), tag = d.querySelector('.ab-tag');
      tag.className = 'ab-tag pt-budget ' + (up ? 'over' : 'ok'); tag.textContent = tagText(b, up);
      if (b.many) { up = b.addon ? Math.round(Number(o.cost) || 0) : 0; tag.className = 'ab-tag' + (up ? ' pt-budget over' : ''); tag.textContent = up ? '+' + money(up) + ' each · not in original estimate' : 'A quantity box'; }
    };
    d.querySelectorAll('[data-o]').forEach(function (el) {
      el.addEventListener('input', function () { var k = el.dataset.o; o[k] = el.type === 'number' ? Number(el.value) || 0 : el.value; d._calc(); save(); });
    });
    // Product photo from the option's link: the portal reads the store page and keeps its own copy of the main photo.
    d._o = o;
    d._getPhoto = function () {
      var lab = d.querySelector('.ab-photo span'), link = (o.link || '').trim();
      if (!/^https:\/\//.test(link)) { lab.textContent = 'Add a product link first'; return Promise.resolve(false); }
      lab.textContent = 'Getting photo & info…';
      return fetch('/api/portal/libimg/from-link', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: link }) })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok || !(j.url || j.info)) throw new Error(j.error || 'failed'); return j; }); })
        .then(function (j) {
          fillInfo(j.info);
          if (j.url) { o.photo = j.url; d.querySelector('.ab-photo').style.background = '#fff url(' + j.url + ') center/contain no-repeat'; lab.textContent = 'Replace photo'; }
          else lab.textContent = o.photo ? 'Replace photo' : 'No photo on that page – upload one';
          save(); return !!j.url;
        })
        .catch(function () { lab.textContent = o.photo ? 'Replace photo' : 'Store blocked it – upload a photo'; return false; });
    };
    // Fill the option's empty fields from the store page: name, details (brand, model, description), store and price.
    // Anything already typed in is left alone.
    function fillInfo(info) {
      if (!info) return;
      var set = function (k, v) { if (v === undefined || v === null || v === '') return; o[k] = v; var el = d.querySelector('[data-o="' + k + '"]'); if (el) el.value = v; };
      if (!(o.name || '').trim()) set('name', info.name);
      if (!(o.details || '').trim()) {
        var bits = [info.brand && info.model ? info.brand + ' ' + info.model : info.brand || (info.model ? 'Model ' + info.model : '')].filter(Boolean);
        if (info.description) bits.push(info.description.length > 180 ? info.description.slice(0, 177).replace(/\s+\S*$/, '') + '…' : info.description);
        set('details', bits.join('. '));
      }
      if (!(o.vendor || '').trim()) set('vendor', info.store);
      if (!(Number(o.cost) > 0) && info.price > 0) set('cost', info.price);
      d._calc();
    }
    d.querySelector('.ab-fromlink').onclick = function () { d._getPhoto(); };
    var linkIn = d.querySelector('[data-o="link"]'), openA = d.querySelector('.ab-open');
    function linkBtn() { var v = (linkIn.value || '').trim(), ok = /^https?:\/\/\S+$/i.test(v); openA.hidden = !ok; if (ok) openA.href = v; else openA.removeAttribute('href'); }
    linkIn.addEventListener('input', linkBtn); linkBtn();
    d.querySelector('[data-o="link"]').addEventListener('change', function () { if ((!o.photo || !(o.name || '').trim() || !(Number(o.cost) > 0)) && /^https:\/\//.test(o.link || '')) d._getPhoto(); });
    // Move this option to another section: it goes on the end there, and both sections re-letter.
    d.querySelector('.ab-move').onchange = function () {
      var to = boards.filter(function (x) { return x.id === this.value; }, this)[0]; if (!to) return;
      if (pick && pick.id === o.id && !confirm('The client chose this option. Move it anyway? Their choice on this section will be cleared.')) { this.value = ''; return; }
      b.options = b.options.filter(function (x) { return x !== o; }); letters(b);
      to.options = to.options || []; to.options.push(o); letters(to);
      save(true); editor(); side();
      var n = $('ab-saved'); if (n) n.textContent = 'Moved to ' + (to.name || 'another section') + ' as Option ' + o.letter;
    };
    d.querySelector('.ab-x').onclick = function () {
      if (pick && pick.id === o.id && !confirm('The client chose this option. Remove it anyway?')) return;
      b.options = b.options.filter(function (x) { return x !== o; }); letters(b); save(); editor(); side();
    };
    d.querySelector('input[type=file]').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return; var lab = d.querySelector('.ab-photo span'); lab.textContent = 'Uploading…';
      uploadPhoto(f).then(function (url) { o.photo = url; d.querySelector('.ab-photo').style.background = '#fff url(' + url + ') center/contain no-repeat'; lab.textContent = 'Replace photo'; save(); })
        .catch(function () { lab.textContent = 'Upload failed – try again'; });
    });
    d._calc(); box.appendChild(d);
  }

  function addFromLib(x) {
    var b = cur; b.options = b.options || [];
    var o = { id: rid(), name: x.name, details: [x.brand, x.finish].filter(Boolean).join(' · '), vendor: x.vendor || '', link: x.link || '', qty: 1, cost: x.cost || 0, markup: DEFAULT_MARKUP, bg: x.bg || '' };
    b.options.push(o); letters(b); optRow(o); save();
  }

  // Resize big photos in the browser, then store them on the portal server.
  function uploadPhoto(f) {
    return new Promise(function (ok, bad) {
      var img = new Image(), u = URL.createObjectURL(f);
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (blob) {
          URL.revokeObjectURL(u);
          var P = window.SRPortal;
          if (!P || P.mode !== 'live') { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.readAsDataURL(blob); return; }
          fetch('/api/portal/project/' + P.project + '/upload', { method: 'POST', credentials: 'same-origin', body: blob, headers: { 'Content-Type': 'image/jpeg', 'X-File-Name': encodeURIComponent(f.name.replace(/\.\w+$/, '') + '.jpg') } })
            .then(function (r) { if (!r.ok) throw new Error('upload'); return r.json(); }).then(function (j) { ok(j.file.url); }).catch(bad);
        }, 'image/jpeg', 0.85);
      };
      img.onerror = bad; img.src = u;
    });
  }

  /* ---------- new boards ---------- */
  function add(name, group, cat) {
    var b = { id: rid(), name: name || 'New board', group: group || 'Other', due: '', limit: '', range: '', showRange: false, note: '', status: 'draft', options: [] };
    boards.push(b); return b;
  }
  // Show every draft section that has options to the client at once. Coming soon, hidden and empty sections are left as they are.
  $('ab-sendall').onclick = function () {
    var ready = boards.filter(function (b) { return !b.hidden && b.status !== 'sent' && b.status !== 'soon' && (b.options || []).length; });
    var empty = boards.filter(function (b) { return !b.hidden && b.status !== 'sent' && b.status !== 'soon' && !(b.options || []).length; });
    if (!ready.length) { alert('There are no draft sections with options to show. Coming soon and empty sections stay as they are.'); return; }
    if (!confirm('Show these ' + ready.length + ' sections to the client in their portal?\n\n' + ready.map(function (b) { return '• ' + (b.name || 'Untitled'); }).join('\n') +
      (empty.length ? '\n\nNot shown (no options yet): ' + empty.map(function (b) { return b.name || 'Untitled'; }).join(', ') : '') + '\n\nNo email is sent.')) return;
    var now = new Date().toISOString();
    ready.forEach(function (b) { b.status = 'sent'; b.sentAt = now; });
    save(true); side(); editor();
    $('ab-saved').textContent = ready.length + ' sections are now showing in the client\u2019s portal';
  };
  $('ab-new').onclick = function () { var b = add('New board', 'Other'); save(true); open(b.id); var n = document.querySelector('[data-f="name"]'); if (n) { n.select(); n.focus(); } };
  var GROUP_OF = { 'Cabinets': 'Cabinets', 'Cabinet hardware': 'Hardware & plumbing', 'Countertops': 'Countertops & tile', 'Tile': 'Countertops & tile', 'Sinks': 'Hardware & plumbing', 'Kitchen faucets': 'Hardware & plumbing', 'Bathroom faucets': 'Hardware & plumbing', 'Disposals': 'Hardware & plumbing', 'Range hoods': 'Hardware & plumbing', 'Lighting': 'Lighting', 'Fans': 'Lighting', 'Paint': 'Paint & finishes', 'Vanities': 'Bath', 'Shower trim & valves': 'Bath', 'Shower glass': 'Bath', 'Toilets': 'Bath', 'Mirrors': 'Bath', 'Bath hardware': 'Bath', 'Flooring': 'Countertops & tile' };
  document.querySelectorAll('[data-checklist]').forEach(function (btn) {
    btn.onclick = function () {
      var L = window.SRLibrary && SRLibrary.LISTS[btn.dataset.checklist]; if (!L) return;
      var have = boards.map(function (b) { return (b.name || '').toLowerCase(); }), made = 0, first = null;
      L.items.forEach(function (it) { if (have.indexOf(it[0].toLowerCase()) >= 0) return; var b = add(it[0], GROUP_OF[it[1]] || (btn.dataset.checklist === 'bath' ? 'Bath' : 'Other')); if (it[1] === 'Bath hardware') b.many = true; made++; first = first || b; });
      if (!made) { alert('You already have a board for everything on the ' + L.title + ' checklist.'); return; }
      save(true); open(first.id); alert('Added ' + made + ' draft boards from the ' + L.title + ' checklist. Fill in options, then show each one to the client when it’s ready.');
    };
  });
  document.querySelectorAll('[data-quick]').forEach(function (btn) {
    btn.onclick = function () { var b = add(btn.dataset.quick, btn.dataset.group); save(true); open(b.id); };
  });

  // Items sent from the library page land on the board with that name.
  if (window.SRLibrary) boards.forEach(function (b) {
    var p = SRLibrary.pending(b.name); if (!p.length) return;
    cur = b; p.forEach(function (x) { var item = SRLibrary.byId(x.id); if (item) { b.options = b.options || []; b.options.push({ id: rid(), name: item.name, details: [item.brand, item.finish].filter(Boolean).join(' · '), vendor: item.vendor || '', link: item.link || '', qty: 1, cost: item.cost || 0, markup: DEFAULT_MARKUP, bg: item.bg || '' }); letters(b); } });
    SRLibrary.clearPending(b.name); save(true);
  });

  var firstShown = boards.filter(function (b) { return !b.hidden; })[0] || boards[0];
  open((location.hash || '').slice(1) || (firstShown && firstShown.id));
})();

(function () { var st = document.createElement('style'); st.textContent =
  '.ab-opt-acts{display:flex;gap:10px;align-items:center}.ab-move{font:inherit;font-size:13px;padding:3px 6px;border:1px solid #d8d1c5;background:#fff;color:#5d5850;max-width:220px}' +
  '.ab-declined{color:#8f897e}' +
  '.ab-lock{display:flex;gap:14px;align-items:center;flex-wrap:wrap;background:#f6f4ee;padding:10px 14px;margin:0 0 16px;font-size:14px;color:#5d5850}.ab-lock.on{background:#f6f1e6}' +
  '.ab-lock-t{display:flex!important;gap:10px;align-items:center;cursor:pointer;letter-spacing:0!important;text-transform:none!important}.ab-lock-t b{font-weight:500;color:var(--sr-ink);font-size:15px}';
  document.head.appendChild(st); })();
