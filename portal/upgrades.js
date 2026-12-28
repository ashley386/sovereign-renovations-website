// Running total of upgrades from the client's choices. Choices save to the portal server through auth.js.
(function () {
    var KEY = 'sr-portal-choices';
    var choices = {}, when = {};
    try { choices = JSON.parse(localStorage.getItem(KEY) || '{}'); when = JSON.parse(localStorage.getItem('sr-portal-choice-dates') || '{}'); } catch (e) {}
    var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    function today() { var t = new Date(); return MON[t.getMonth()] + ' ' + t.getDate(); }
    function money(n) { return '$' + n.toLocaleString('en-US'); }
    function amountOf(label) {
        var tag = label.querySelector('.pt-budget.over');
        if (!tag) return 0;
        var m = tag.textContent.replace(/,/g, '').match(/\$(\d+)/);
        return m ? Number(m[1]) : 0;
    }
    var totalEl = document.getElementById('up-total');
    if (totalEl) {
        // selections page: restore choices, recalc on change
        document.querySelectorAll('.pt-option input[type=radio]').forEach(function (r, i) {
            var board = r.closest('.pt-sel-board');
            var opts = Array.prototype.slice.call(board.querySelectorAll('.pt-option'));
            var idx = opts.indexOf(r.closest('.pt-option'));
            var val = r.value && r.value !== 'on' ? r.value : idx;   // live boards use option ids; older pages used the position
            if (choices[board.id] === val || choices[board.id] === idx && typeof choices[board.id] === 'number' && val === idx) r.checked = true;
            r.addEventListener('change', function () { if (board.dataset.locked) return; choices[board.id] = val; when[board.id] = today(); save(); calc(); clears(); });
        });
        // "Choose several" boards: each item has a quantity and its own Approve button. Nothing saves until they click Approve or Update.
        document.querySelectorAll('.pt-many').forEach(function (card) {
            var board = card.closest('.pt-sel-board'), id = card.dataset.opt, n = card.querySelector('.pt-qn');
            function num() { return Math.min(999, Math.max(1, Math.round(Number(n.value)) || 1)); }
            card.querySelectorAll('.pt-q').forEach(function (q) { q.addEventListener('click', function () { n.value = Math.min(999, Math.max(1, num() + Number(q.dataset.step))); paintCard(card); }); });
            n.addEventListener('input', function () { paintCard(card); });
            n.addEventListener('change', function () { n.value = num(); paintCard(card); });
            card.querySelector('.pt-mk').addEventListener('click', function () {
                if (board.dataset.locked || approved(board.id)[id] === num()) return;
                n.value = num(); setMany(board, id, num());
            });
            card.querySelector('.pt-off').addEventListener('click', function () { if (!board.dataset.locked) setMany(board, id, 0); });
        });
        document.querySelectorAll('.pt-sel-board.many').forEach(function (b) { paint(b, true); });
        // The server sends back the amount over for these boards after each save (the client's copy has no costs).
        document.addEventListener('sr-portal-saved', function (e) {
            var over = e.detail && e.detail.key === KEY && e.detail.result && e.detail.result.over; if (!over) return;
            Object.keys(over).forEach(function (k) { var b = window.SRMany && SRMany.board(k); if (b) { b.over = over[k]; b.stale = false; } });
            document.querySelectorAll('.pt-sel-board.many').forEach(boardTotal); calc();
        });
        document.addEventListener('sr-portal-save-failed', function (e) { if (e.detail && e.detail.key === KEY) document.querySelectorAll('.pt-sel-board.many').forEach(function (b) { var bd = SRMany.board(b.id); if (bd && bd.stale) b.querySelector('.pt-board-total').textContent = 'That didn’t save. Check your connection and try again.'; }); });
        // "Clear my choice" (only on boards that aren't locked)
        document.querySelectorAll('.pt-clear').forEach(function (c) {
            c.addEventListener('click', function () {
                var board = document.getElementById(c.dataset.board); if (!board || board.dataset.locked) return;
                if (!confirm('Clear your choice for ' + board.querySelector('h2').textContent + '?')) return;
                board.querySelectorAll('.pt-option input').forEach(function (i) { i.checked = false; });
                delete choices[board.id]; delete when[board.id]; stale(board.id); save(); calc(); clears();
                if (board.classList.contains('many')) paint(board, true);
            });
        });
        calc(); clears();
    }
    var dash = document.getElementById('dash-up');
    if (dash) {
        var saved = {}; try { saved = JSON.parse(localStorage.getItem('sr-portal-up') || '{}'); } catch (e) {}
        dash.textContent = '+' + money(saved.total || 0);
    }
    // { optionId: quantity } approved on a "choose several" board
    function approved(id) { var b = window.SRMany && SRMany.board(id), out = {}; if (b) SRPicks(b, choices[id]).forEach(function (p) { out[p.o.id] = p.qty; }); return out; }
    function stale(id) { var b = window.SRMany && SRMany.board(id); if (b && typeof b.over === 'number') { b.stale = true; if (choices[id] === undefined) { b.over = 0; b.stale = false; } } }
    function setMany(board, optId, qty) {
        var p = approved(board.id); if (qty) p[optId] = qty; else delete p[optId];
        if (Object.keys(p).length) { choices[board.id] = p; when[board.id] = today(); } else { delete choices[board.id]; delete when[board.id]; }
        stale(board.id); save(); calc(); clears(); paint(board);
    }
    function paintCard(card) {
        var have = approved(card.closest('.pt-sel-board').id)[card.dataset.opt], mk = card.querySelector('.pt-mk'), want = Number(card.querySelector('.pt-qn').value);
        card.classList.toggle('on', !!have); card.querySelector('.pt-off').hidden = !have;
        mk.classList.toggle('done', !!have && have === want);
        mk.textContent = !have ? 'Approve' : have === want ? '\u2713 Approved' : 'Update to ' + (want || 1);
    }
    // reset: put every quantity box back to what's saved (on load and after clearing). Otherwise leave numbers they're still deciding on.
    function paint(board, reset) {
        var p = approved(board.id);
        board.querySelectorAll('.pt-many').forEach(function (c) { if (reset) c.querySelector('.pt-qn').value = p[c.dataset.opt] || c.dataset.qty; paintCard(c); });
        boardTotal(board);
    }
    function boardTotal(board) {
        var b = SRMany.board(board.id), el = board.querySelector('.pt-board-total'), n = b ? SRPicks(b, choices[b.id]).length : 0; if (!b || !el) return;
        if (!n) { el.innerHTML = ''; return; }
        var over = SRMany.over(b, choices[b.id]), items = n + ' item' + (n === 1 ? '' : 's') + ' approved';
        el.innerHTML = b.stale ? items + ' &middot; adding it up&hellip;' : over ? '<span class="pt-budget over">+' + money(over) + (b.addon ? ' &middot; not in original estimate' : ' over budget') + '</span>' + items : (SRMany.hasLimit(b) ? '<span class="pt-budget ok">In budget</span>' : '') + items;
    }
    // "Clear selection" stays in place next to "Send me a link", and is greyed out until something on that section is chosen.
    function clears() { document.querySelectorAll('.pt-clear').forEach(function (c) { c.hidden = false; c.disabled = choices[c.dataset.board] === undefined; }); }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(choices)); localStorage.setItem('sr-portal-choice-dates', JSON.stringify(when)); } catch (e) {} }
    function calc() {
        var total = 0, items = [], cos = [];
        document.querySelectorAll('.pt-sel-board').forEach(function (b) {
            var bd = b.classList.contains('many') && window.SRMany && SRMany.board(b.id);
            if (bd) {
                var ps = SRPicks(bd, choices[bd.id]), sum = ps.length ? SRMany.over(bd, choices[bd.id]) : 0; if (!(sum > 0)) return;
                total += sum; items.push(bd.name + ' +' + money(sum));
                cos.push({ board: b.id, title: bd.name, choice: ps.map(function (p) { return p.qty + ' × ' + p.o.name; }).join(', '), letter: ps.length + ' item' + (ps.length === 1 ? '' : 's'), amt: sum, date: when[b.id] || today() });
                return;
            }
            var picked = b.querySelector('.pt-option input:checked');
            if (!picked) return;
            var amt = amountOf(picked.closest('.pt-option'));
            if (amt > 0) {
                var opt = picked.closest('.pt-option'), h4 = opt.querySelector('h4'), lt = opt.querySelector('.pt-opt-letter');
                total += amt; items.push(b.querySelector('h2').textContent + ' +' + money(amt));
                cos.push({ board: b.id, title: b.querySelector('h2').textContent, choice: h4 ? h4.textContent : '', letter: lt ? lt.textContent : '', amt: amt, date: when[b.id] || today() });
            }
        });
        totalEl.textContent = '+' + money(total);
        document.getElementById('up-list').textContent = items.length ? items.join('  ·  ') : 'No upgrades selected. Everything you’ve chosen is within your estimate.';
        document.getElementById('upbar').classList.toggle('has', total > 0);
        try { localStorage.setItem('sr-portal-up', JSON.stringify({ total: total, cos: cos })); } catch (e) {}
    }
})();
