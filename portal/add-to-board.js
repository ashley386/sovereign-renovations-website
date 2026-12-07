/* Add to a selection board (admin).
   The "+ Add to selection board" bookmark reads the product page Ashley is on (in her own browser, where stores don't block it)
   and opens this page with #p=<product details>. She checks the details, picks the client, project, room and section,
   and the option is added to that project's boards on the portal server, with its photo copied into the portal. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var STORES = { 'lowes.com': "Lowe's", 'homedepot.com': 'Home Depot', 'amazon.com': 'Amazon', 'fergusonhome.com': 'Ferguson', 'ferguson.com': 'Ferguson', 'build.com': 'Build.com',
    'wayfair.com': 'Wayfair', 'rejuvenation.com': 'Rejuvenation', 'potterybarn.com': 'Pottery Barn', 'westelm.com': 'West Elm', 'target.com': 'Target', 'walmart.com': 'Walmart',
    'lumens.com': 'Lumens', 'birchlane.com': 'Birch Lane', 'jossandmain.com': 'Joss & Main', 'allmodern.com': 'AllModern', 'perigold.com': 'Perigold', 'potterybarnkids.com': 'Pottery Barn Kids', 'crateandbarrel.com': 'Crate & Barrel', 'shadesoflight.com': 'Shades of Light', 'schoolhouse.com': 'Schoolhouse', 'visualcomfort.com': 'Visual Comfort', 'signaturehardware.com': 'Signature Hardware', 'amazon.ca': 'Amazon', 'lightsonline.com': 'Lights Online', 'menards.com': 'Menards', 'kohler.com': 'Kohler', 'deltafaucet.com': 'Delta', 'msisurfaces.com': 'MSI', 'tileshop.com': 'The Tile Shop' };
  var NEW = '__new__';

  // The bookmark itself: runs on the store page, collects the product, opens this page.
  var BM = "(function(){var d=document,q=function(s){return d.querySelector(s)},m=function(k){var e=q('meta[property=\"'+k+'\"],meta[name=\"'+k+'\"],meta[itemprop=\"'+k+'\"]');return e?e.getAttribute('content')||'':''};" +
    "var r={link:location.href.split('#')[0]},c=q('link[rel=canonical]');if(c&&/^https:/.test(c.href))r.link=c.href;" +
    "var ps=[];d.querySelectorAll('script[type=\"application/ld+json\"]').forEach(function(s){try{ps.push(JSON.parse(s.textContent))}catch(e){}});" +
    "while(ps.length){var n=ps.shift();if(!n||typeof n!='object')continue;if(Array.isArray(n)){ps=ps.concat(n);continue}if(n['@graph'])ps.push(n['@graph']);if(!/product/i.test([].concat(n['@type']||[]).join(' ')))continue;" +
    "r.name=r.name||n.name;var b=n.brand;r.brand=r.brand||(b&&(b.name||b))||'';r.model=r.model||n.mpn||n.model||'';r.sku=r.sku||n.sku||'';r.desc=r.desc||n.description||'';var im=n.image;im=Array.isArray(im)?im[0]:im;r.img=r.img||(im&&(im.url||im.contentUrl||im))||'';" +
    "[].concat(n.offers||[]).forEach(function(o){var p=o&&(o.price||o.lowPrice||(o.priceSpecification&&o.priceSpecification.price));if(p&&!r.price)r.price=+String(p).replace(/[^0-9.]/g,'')})}" +
    "var t=q('#productTitle');var h=q('h1');r.name=(t&&t.innerText)||r.name||(h&&h.innerText)||String(m('og:title')||d.title).replace(/\\s*(&|and)\\s*Reviews\\b.*$/i,'').replace(/\\s*[|:]\\s*[^|:]*$/,'');" +
    // Price when the page has no product data: the store's own price element (Amazon, Wayfair/Birch Lane, Home Depot, others),
    // skipping crossed-out "was" prices and monthly-payment offers.
    "if(!r.price){var mp=m('product:price:amount')||m('og:price:amount');if(+mp>0)r.price=+mp}" +
    "if(!r.price){var els=d.querySelectorAll('#corePrice_feature_div .a-offscreen,.a-price .a-offscreen,[data-test-id*=leadPrice],[data-testid*=leadPrice],[data-test-id=PriceDisplay],[data-testid=price-format],[data-testid=product-price],[itemprop=price],[data-test-id*=rice],[data-testid*=rice],[class*=price i],[id*=price i]');" +
    "for(var i=0;i<els.length&&!r.price;i++){var e=els[i],tag=(e.className+' '+(e.id||'')+' '+(e.getAttribute('data-test-id')||'')+' '+(e.getAttribute('data-testid')||''));if(/strike|was|old|compare|regular|financ|klarna|afterpay|month|save|range/i.test(tag)||e.closest('s,del,strike'))continue;" +
    "var x=String(e.getAttribute('content')||e.innerText||'').replace(/,/g,'').replace(/\\$\\s+/,'$');var mm=x.match(/\\$?([0-9]+(\\.[0-9]{1,2})?)/);if(mm&&+mm[1]>0&&/\\$|^[0-9.]+$/.test(x.trim()))r.price=+mm[1]}}" +
    "var li=q('#landingImage');r.img=(li&&(li.getAttribute('data-old-hires')||li.src))||r.img||m('og:image')||m('twitter:image')||'';r.desc=r.desc||m('og:description')||m('description')||'';r.store=location.hostname.replace(/^www\\./,'');" +
    "if(!r.model){var mt=(d.body.innerText||'').match(/Model\\s*(?:#|No\\.?|Number:?)\\s*([A-Z0-9][A-Z0-9._\\/-]{2,30})/i);r.model=mt?mt[1]:r.sku}delete r.sku;if(r.desc&&r.name&&r.name.indexOf(r.desc.slice(0,40))>-1)r.desc='';if(/^(shop|buy)\\b|free shipping|reviews|order now|great deals/i.test(r.desc||''))r.desc='';" +
    "var dx=d.createElement('textarea');['name','brand','model','desc'].forEach(function(k){if(r[k]){dx.innerHTML=String(r[k]);r[k]=dx.value}if(r[k])r[k]=String(r[k]).replace(/\\s+/g,' ').trim().slice(0,k=='desc'?240:160)});" +
    "window.open('" + location.origin + "/portal/add-to-board.html#p='+encodeURIComponent(JSON.stringify(r)),'_blank')})();";
  var bm = $('atb-bm'); if (bm) { bm.href = 'javascript:' + encodeURIComponent(BM); bm.onclick = function (e) { e.preventDefault(); alert('Drag this button to your bookmarks bar, then click it while you’re on a product page.'); }; }

  var prod = null;
  var mh = /#p=(.+)$/.exec(location.hash || '');
  if (mh) { try { prod = JSON.parse(decodeURIComponent(mh[1])); } catch (e) { prod = null; } }
  if (!prod) { $('atb-empty').hidden = false; return; }

  // Product details, editable before adding.
  var host = (prod.store || '').toLowerCase();
  $('f-name').value = prod.name || '';
  $('f-details').value = [prod.brand && prod.model ? prod.brand + ' ' + prod.model : prod.brand || (prod.model ? 'Model ' + prod.model : ''), prod.desc && prod.desc.length > 180 ? prod.desc.slice(0, 177).replace(/\s+\S*$/, '') + '…' : prod.desc]
    .filter(Boolean).join('. ');
  $('f-cost').value = prod.price > 0 ? prod.price : '';
  $('f-vendor').value = STORES[host] || STORES[host.split('.').slice(-2).join('.')] || host;
  $('atb-link').textContent = prod.link || '';
  if (prod.img) $('atb-img').style.backgroundImage = 'url("' + String(prod.img).replace(/"/g, '%22') + '")';
  $('atb-form').hidden = false;

  var projects = [], boards = [], last = {};
  try { last = JSON.parse(localStorage.getItem('sr-atb-last')) || {}; } catch (e) {}
  function api(path, opts) {
    opts = opts || {};
    return fetch('/api/portal/' + path, Object.assign({ credentials: 'same-origin' }, opts, { headers: Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {}) }))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('api ' + r.status)); return j; }); });
  }
  function opt(sel, items, pick) {
    sel.innerHTML = items.map(function (it) { return '<option value="' + esc(it[0]) + '"' + (it[0] === pick ? ' selected' : '') + '>' + esc(it[1]) + '</option>'; }).join('');
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clientOf(p) { var n = (p.clients || []).map(function (c) { return c.name; }).filter(Boolean); return n.length ? n.join(' & ') : p.name; }
  // Boards without a room belong to the project's main room: the project name without the client's last name ("Rusk Kitchen" -> "Kitchen").
  function mainRoom(p) {
    var sur = ((p.clients || [])[0] || {}).name; sur = sur ? sur.split(' ').slice(-1)[0] : '';
    var r = (p.name || '').replace(new RegExp('\\b' + sur.replace(/[^A-Za-z'-]/g, '') + '\\b', 'i'), '').replace(/\s+/g, ' ').trim();
    return r || 'Main';
  }
  function proj() { return projects.filter(function (p) { return p.id === $('w-project').value; })[0]; }
  function roomOf(b) { return (b.room || '').trim() || mainRoom(proj()); }

  function drawClients() {
    var names = []; projects.forEach(function (p) { var c = clientOf(p); if (names.indexOf(c) < 0) names.push(c); });
    names.sort(); opt($('w-client'), names.map(function (n) { return [n, n]; }), last.client); drawProjects();
  }
  function drawProjects() {
    var list = projects.filter(function (p) { return clientOf(p) === $('w-client').value; });
    opt($('w-project'), list.map(function (p) { return [p.id, p.name]; }), last.project); loadBoards();
  }
  function loadBoards() {
    var id = $('w-project').value; boards = [];
    $('w-room').innerHTML = '<option>Loading…</option>'; $('w-section').innerHTML = '';
    if (!id) return;
    api('project/' + encodeURIComponent(id)).then(function (doc) { if ($('w-project').value !== id) return; boards = Array.isArray(doc.boards) ? doc.boards : []; drawRooms(); })
      .catch(function () { msg('Couldn’t load that project’s boards. Check your connection and pick it again.', 'err'); });
  }
  function drawRooms() {
    var rooms = [mainRoom(proj())]; boards.forEach(function (b) { if (b.hidden) return; var r = roomOf(b); if (rooms.indexOf(r) < 0) rooms.push(r); });
    opt($('w-room'), rooms.map(function (r) { return [r, r]; }).concat([[NEW, '+ New room…']]), last.room); roomChanged();
  }
  function roomChanged() {
    var nw = $('w-room').value === NEW; $('w-room-new-l').hidden = !nw;
    var list = nw ? [] : boards.filter(function (b) { return !b.hidden && roomOf(b) === $('w-room').value; });
    opt($('w-section'), list.map(function (b) { return [b.id, b.name + (b.status === 'sent' ? '' : ' (draft)')]; }).concat([[NEW, '+ New section…']]), last.section);
    sectionChanged();
  }
  function sectionChanged() { $('w-section-new-l').hidden = $('w-section').value !== NEW; }
  $('w-client').onchange = drawProjects; $('w-project').onchange = loadBoards; $('w-room').onchange = roomChanged; $('w-section').onchange = sectionChanged;

  function msg(t, cls) { var m = $('atb-msg'); m.className = 'atb-msg ' + (cls || ''); m.innerHTML = t; }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  $('atb-add').onclick = function () {
    var p = proj(); if (!p) { msg('Pick a project first.', 'err'); return; }
    var name = $('f-name').value.trim(); if (!name) { msg('Give the option a name.', 'err'); return; }
    var room = $('w-room').value === NEW ? $('w-room-new').value.trim() : $('w-room').value;
    if (!room) { msg('Type a name for the new room.', 'err'); return; }
    var secNew = $('w-section').value === NEW, secName = $('w-section-new').value.trim();
    if (secNew && !secName) { msg('Type a name for the new section.', 'err'); return; }
    var btn = $('atb-add'); btn.disabled = true; msg('Adding…');
    var photo = prod.img ? api('libimg/from-link', { method: 'POST', body: JSON.stringify({ url: prod.img }) }).then(function (j) { return j.url || ''; }).catch(function () { return ''; }) : Promise.resolve('');
    photo.then(function (url) {
      // Re-read the boards right before saving so nothing changed in the meantime gets lost.
      return api('project/' + encodeURIComponent(p.id)).then(function (doc) {
        var list = Array.isArray(doc.boards) ? doc.boards : [], b;
        if (secNew) {
          b = { id: rid(), name: secName, group: 'Other', due: '', limit: '', range: '', showRange: false, note: '', status: 'draft', options: [] };
          if (room !== mainRoom(p)) b.room = room;
          list.push(b);
        } else {
          b = list.filter(function (x) { return x.id === $('w-section').value; })[0];
          if (!b) throw new Error('section-gone');
        }
        b.options = b.options || [];
        var o = { id: rid(), name: name, details: $('f-details').value.trim(), vendor: $('f-vendor').value.trim(), link: prod.link || '', qty: Math.max(1, Number($('f-qty').value) || 1), cost: Number($('f-cost').value) || 0 };
        if (url) o.photo = url;
        b.options.push(o);
        b.options.forEach(function (x, i) { x.letter = String.fromCharCode(65 + i); });
        return api('project/' + encodeURIComponent(p.id) + '/boards', { method: 'PUT', body: JSON.stringify(list) }).then(function () { return { b: b, o: o, url: url }; });
      });
    }).then(function (r) {
      try { localStorage.setItem('sr-atb-last', JSON.stringify({ client: $('w-client').value, project: p.id, room: room, section: r.b.id })); } catch (e) {}
      msg('Added as Option ' + r.o.letter + ' on <b>' + esc(r.b.name) + '</b>' + (r.url ? '' : ' (the store blocked the photo, so upload one on the board)') +
        '. <a href="admin-boards.html?project=' + encodeURIComponent(p.id) + '#' + encodeURIComponent(r.b.id) + '">Open the board &rarr;</a>', 'ok');
      btn.textContent = 'Added'; boards = []; loadBoards();
    }).catch(function (e) {
      btn.disabled = false;
      msg(String(e && e.message) === 'section-gone' ? 'That section was just removed. Pick another.' : 'That didn’t save. Check your connection and try again.', 'err');
    });
  };

  document.addEventListener('sr-portal-ready', function () {
    if (!(window.SRPortal && SRPortal.mode === 'live')) { msg('Sign in to add to boards.', 'err'); return; }
    api('projects').then(function (j) {
      projects = (j.projects || []).filter(function (p) { return p.id && p.id !== 'company'; });
      // The Rusk job was set up before the project list existed, so it isn't in it; add it from its own saved details.
      if (projects.some(function (p) { return p.id === 'rusk'; })) return;
      return api('project/rusk').then(function (doc) {
        var m = doc.meta || {}; projects.push({ id: 'rusk', name: m.name || 'Rusk Kitchen', clients: (m.clients && m.clients.length) ? m.clients : [{ name: 'Janet Rusk' }] });
      }).catch(function () {});
    }).then(function () { if (!projects.length) { msg('No projects yet.', 'err'); return; } drawClients(); })
      .catch(function () { msg('Couldn’t load your projects. Refresh the page to try again.', 'err'); });
  });
})();
