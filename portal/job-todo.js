/* "+ To-do" button on every page of a project (the bar under the header).
   The master to-do list is the Sovereign To-Do in Claude. This opens it at this job's card with its "Add a to-do" box ready
   (the to-do page reads #add-<project id>; project ids match between the portal and the to-do list). */
(function () {
  var bar = document.querySelector('.ap-sub-in'); if (!bar) return;
  var TODO = 'https://claude.ai/artifact/8B2hSHt4LgGo27fyYvnLZg';
  function job() { return ((window.SRPortal && window.SRPortal.project) || window.SRProjectPick || 'rusk').replace(/[^a-z0-9-]/gi, '').toLowerCase(); }

  var css = document.createElement('style');
  css.textContent =
    // The tabs scroll in their own row; the button sits beside that row (never on top of a tab).
    '.ap-sub-in.jt-has{overflow:visible;gap:10px}' +
    '.ap-sub-in .jt-scroll{display:flex;align-items:center;gap:2px;flex:1 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}' +
    '.ap-sub-in .jt-scroll::-webkit-scrollbar{display:none}' +
    // On a computer the tabs wrap onto a second line instead of hiding off the edge; phones keep the swipe row.
    '@media (min-width:900px){.ap-sub-in .jt-scroll{flex-wrap:wrap;overflow:visible}}' +
    '.ap-sub a.jt-btn{flex:none;align-self:center;background:#fff;border:1px solid var(--sr-ink);color:var(--sr-ink);' +
    'padding:7px 12px;letter-spacing:.12em}' +
    '.ap-sub a.jt-btn:hover{background:var(--sr-ink);color:var(--sr-cream)}';
  document.head.appendChild(css);

  var a = document.createElement('a');
  a.className = 'jt-btn'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '+ To-do';
  a.title = 'Add a to-do for this job on your Sovereign To-Do';
  // Lead pages (admin-lead.html) have no project id: send the lead's name instead, which the to-do page matches by surname.
  var leadName = document.getElementById('le-name');
  function slug(s) { return String(s || '').toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
  function set() {
    var key = leadName ? slug(leadName.textContent === 'Lead' ? '' : leadName.textContent) : job();
    a.href = TODO + (key ? '#add-' + key : '');
  }
  var row = document.createElement('div'); row.className = 'jt-scroll';
  while (bar.firstChild) row.appendChild(bar.firstChild);
  bar.appendChild(row); bar.classList.add('jt-has');
  set(); bar.appendChild(a);
  var on = row.querySelector('a.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  document.addEventListener('sr-portal-ready', set);
  if (leadName) new MutationObserver(set).observe(leadName, { childList: true, characterData: true, subtree: true });
})();
