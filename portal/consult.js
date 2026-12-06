/* Consult visit form (consult.html). Greg fills it in on his phone during the walk-through.
   - Works with no signal: answers and photos save on the phone (IndexedDB) as he goes.
   - When the phone is online, each visit uploads to its lead (PUT /api/portal/leads/:id/consult, photos to .../consult-photo).
   - A lead added here offline is created on the server at the first sync.
   Stage 1 only: it collects what the ballpark needs, with no pricing. */
import { renew } from './renew.js';

// The same page runs two forms: the consult (ballpark) and the site survey (estimate, after the design deposit).
const KIND = document.body.dataset.kind === 'survey' ? 'survey' : 'consult';

// ---------- What the form asks ----------
// [key, label, type, options]   type: one = pick one, many = pick any, text, num, long
const ROOMS = ['Kitchen', 'Primary bath', 'Hall bath', 'Powder room'];
const SECTIONS = [
  { id: 'client', title: 'Client & timing', rooms: 'all', shared: true, fields: [
    ['decide', 'Who makes the decisions', 'text'],
    ['timeline', 'When they want it done', 'one', ['ASAP', '1–3 months', '3–6 months', '6+ months', 'Not sure']],
    ['budget', 'Budget they mentioned', 'text'],
    ['repeat', 'Client', 'one', ['New client', 'Repeat client']],
    ['source', 'How they found us', 'one', ['Website', 'Instagram / Facebook', 'Google', 'Referral', 'Yard sign', 'Other']] ] },
  { id: 'house', title: 'The house', rooms: 'all', shared: true, fields: [
    ['age', 'Age of the house', 'one', ['Under 10 yrs', '10–25 yrs', '25–40 yrs', '40+ yrs']],
    ['foundation', 'Foundation', 'one', ['Slab', 'Crawl space', 'Basement', 'Not sure']],
    ['level', 'Room is on the', 'one', ['Main floor', 'Upstairs', 'Basement']],
    ['living', 'Living there during the work', 'one', ['Yes', 'No', 'Not sure']],
    ['flags', 'Red flags', 'many', ['Water damage', 'Soft floor', 'Mold', 'Old wiring', 'Small panel', 'HOA approval', 'Tight access / parking', 'Pets']] ] },
  { id: 'scope', title: 'Scope', rooms: 'all', fields: [
    ['level', 'How big a project', 'one', ['Refresh', 'Full remodel, same layout', 'Layout change']],
    ['finish', 'Finish level', 'one', ['Standard', 'Mid-range', 'High-end']],
    ['moves', 'What’s moving', 'many', ['Plumbing moves', 'Electrical upgrades', 'Wall(s) coming out', 'Window / door changes', 'Nothing moves']],
    ['size', 'Room size (rough)', 'text', 'e.g. 10 x 12'] ] },
  { id: 'vanity', title: 'Vanity, toilet & mirror', rooms: 'bath', fields: [
    ['vanity', 'Vanity', 'one', ['Keep', 'Replace', 'Remove']],
    ['sinks', 'Sinks', 'one', ['Single', 'Double']],
    ['width', 'Vanity width (rough)', 'text', 'e.g. 60"'],
    ['top', 'Vanity top', 'one', ['Keep', 'Replace']],
    ['toilet', 'Toilet', 'one', ['Keep', 'Replace', 'Move']],
    ['mirror', 'Mirror', 'one', ['Keep', 'Replace']],
    ['storage', 'Extra storage', 'many', ['Linen cabinet', 'Medicine cabinet', 'Open shelves']] ] },
  { id: 'shower', title: 'Tub & shower', rooms: 'bath', notFor: ['Powder room'], fields: [
    ['tub', 'Tub', 'one', ['No tub', 'Keep', 'Replace tub', 'Remove tub', 'Convert to shower']],
    ['tubType', 'New tub type', 'one', ['Alcove', 'Freestanding', 'Drop-in / garden']],
    ['shower', 'Shower', 'one', ['No shower', 'Keep', 'Acrylic pan', 'Tiled pan', 'Curbless']],
    ['size', 'Shower size (rough)', 'text', 'e.g. 60 x 36'],
    ['extras', 'Shower extras', 'many', ['Bench', 'Niche', 'Handheld', 'Rain head', 'Knee wall']],
    ['glass', 'Glass', 'one', ['None', 'Curtain', 'Prefab door', 'Custom frameless']] ] },
  { id: 'bsurf', title: 'Tile, floor & paint', rooms: 'bath', fields: [
    ['tile', 'Tile', 'many', ['Floor', 'Shower walls to ceiling', 'Shower walls partway', 'Tub surround', 'Accent wall', 'Vanity backsplash']],
    ['floor', 'Flooring', 'one', ['Keep', 'Tile', 'LVP']],
    ['heated', 'Heated floor', 'one', ['Yes', 'No', 'Maybe']],
    ['paint', 'Paint', 'many', ['Walls', 'Ceiling', 'Trim', 'Doors']] ] },
  { id: 'blight', title: 'Lighting & fan', rooms: 'bath', fields: [
    ['lighting', 'Lighting & electrical', 'many', ['Replace vanity light', 'Add recessed', 'Add sconces', 'Replace fan', 'Add fan', 'Add outlets']] ] },
  { id: 'cab', title: 'Cabinets & layout', rooms: 'kitchen', fields: [
    ['cabinets', 'Cabinets', 'one', ['Replace all', 'Replace some', 'Keep & paint', 'Keep']],
    ['boxes', 'Rough number of cabinet boxes', 'num'],
    ['layout', 'Layout', 'one', ['Same layout', 'Small changes', 'New layout']],
    ['island', 'Island', 'one', ['None', 'Keep', 'Add', 'Enlarge', 'Remove']],
    ['extras', 'Cabinet extras', 'many', ['Roll trays', 'Trash pull-out', 'Spice pull-out', 'Pantry cabinet', 'Glass doors', 'Open shelves']] ] },
  { id: 'tops', title: 'Countertops, backsplash & sink', rooms: 'kitchen', fields: [
    ['top', 'Countertops', 'one', ['Quartz', 'Quartzite', 'Granite', 'Not sure']],
    ['topSf', 'Countertop sq ft (rough)', 'num'],
    ['backsplash', 'Backsplash', 'one', ['None', 'Standard height', 'To the ceiling', 'Accent wall only']],
    ['bsSf', 'Backsplash sq ft (rough)', 'num'],
    ['sink', 'Sink', 'one', ['Keep', 'Replace', 'Move']],
    ['sinkType', 'Sink type', 'one', ['Undermount', 'Farmhouse', 'Not sure']] ] },
  { id: 'appl', title: 'Appliances & hood', rooms: 'kitchen', fields: [
    ['who', 'Appliances', 'one', ['Client buys', 'We buy', 'Keep existing']],
    ['changes', 'Appliance changes', 'many', ['Range moves', 'Fridge moves', 'New gas line', 'Wall oven', 'Microwave drawer', 'Dishwasher', 'Beverage fridge']],
    ['hood', 'Hood', 'one', ['Keep', 'Wood hood', 'Hood insert', 'Chimney hood', 'Microwave over range']] ] },
  { id: 'kother', title: 'Floor, lighting & paint', rooms: 'kitchen', fields: [
    ['floor', 'Flooring', 'one', ['Keep', 'LVP', 'Tile', 'Hardwood']],
    ['lighting', 'Lighting & electrical', 'many', ['Recessed', 'Pendants', 'Under-cabinet', 'Replace fixtures', 'Add outlets']],
    ['paint', 'Paint', 'many', ['Walls', 'Ceiling', 'Trim', 'Doors']],
    ['walls', 'Walls or openings changing', 'text'] ] },
  { id: 'wrap', title: 'Wrap-up', rooms: 'all', shared: true, fields: [
    ['next', 'Where it stands', 'one', ['Owe them a ballpark', 'Thinking it over', 'Not a fit']],
    ['follow', 'Anything to follow up on', 'long'],
    ['scan', 'Polycam scan (last thing before you leave; stop any recording first)', 'one', ['Done', 'Not done']] ] }
];
// Site survey (Stage 2): exact quantities for the detailed estimate. Built from Ashley's Site Survey Checklist.
const SURVEY_SECTIONS = [
  { id: 'measure', title: 'Measurements', rooms: 'all', fields: [
    ['size', 'Room dimensions', 'text', 'e.g. 11\'4" x 9\'8"'],
    ['ceiling', 'Ceiling height', 'text', 'e.g. 8\' or 9\''],
    ['windows', 'Windows (size, height off the floor)', 'long'],
    ['doors', 'Doorways (width, swing)', 'long'],
    ['soffits', 'Soffits, bulkheads or beams', 'one', ['None', 'Yes, can come out', 'Yes, must stay', 'Not sure']] ] },
  { id: 'demo', title: 'Demo & conditions', rooms: 'all', fields: [
    ['remove', 'Coming out', 'many', ['Cabinets', 'Countertops', 'Backsplash', 'Vanity', 'Tub', 'Shower', 'Toilet', 'Tile floor', 'Other flooring', 'Drywall', 'Soffits']],
    ['haul', 'Disposal', 'one', ['Dumpster', 'Truck haul-off', 'Not sure']],
    ['subfloor', 'Subfloor', 'one', ['Solid', 'Soft spots', 'Needs replacing', 'Can’t tell yet']],
    ['found', 'Found', 'many', ['Water damage', 'Mold', 'Rot', 'Pest damage', 'Floor out of level', 'Walls out of plumb', 'Nothing found']],
    ['drywall', 'Drywall repair', 'one', ['Patches only', 'Some walls', 'Whole room']] ] },
  { id: 'plumb', title: 'Plumbing', rooms: 'all', fields: [
    ['shutoffs', 'Shutoff valves', 'one', ['Work', 'Need replacing', 'Couldn’t find']],
    ['supply', 'Supply lines', 'one', ['PEX', 'Copper', 'CPVC', 'Polybutylene', 'Galvanized', 'Not sure']],
    ['drain', 'Drains', 'one', ['PVC', 'Cast iron', 'Galvanized', 'Mixed', 'Not sure']],
    ['access', 'Access from below', 'one', ['Crawl space', 'Basement', 'Slab, cut needed', 'Finished ceiling below']],
    ['heater', 'Water heater', 'one', ['Tank', 'Tankless', 'Not checked']],
    ['heaterAge', 'Water heater age / size', 'text'],
    ['moving', 'What plumbing moves', 'long'] ] },
  { id: 'elec', title: 'Electrical & vents', rooms: 'all', fields: [
    ['outlets', 'Number of outlets', 'num'],
    ['gfi', 'Number of GFI outlets', 'num'],
    ['switches', 'Number of switches', 'num'],
    ['lights', 'Light fixtures (how many, what kind)', 'text'],
    ['vents', 'HVAC vents (how many, where)', 'text'],
    ['exhaust', 'Exhaust vents to', 'one', ['Outside', 'Attic, needs fixing', 'No exhaust', 'Not checked']],
    ['panel', 'Panel', 'one', ['Room to spare', 'Full or close', 'Needs upgrade', 'Not checked']],
    ['panelWhere', 'Panel location', 'text'],
    ['wiring', 'Wiring', 'one', ['Modern', 'Older but OK', 'Aluminum', 'Knob & tube', 'Not sure']] ] },
  { id: 'shower', title: 'Shower & tub', rooms: 'bath', notFor: ['Powder room'], fields: [
    ['size', 'Shower size', 'text', 'e.g. 60 x 36'],
    ['base', 'Shower base', 'one', ['Acrylic pan', 'Tiled pan (Kerdi)', 'Curbless', 'Tub', 'No shower']],
    ['wallSf', 'Shower wall tile sq ft', 'num'],
    ['tubSf', 'Tub surround tile sq ft', 'num'],
    ['niches', 'Number of niches', 'num'],
    ['bench', 'Bench', 'one', ['Yes', 'No']],
    ['valve', 'Shower valve', 'one', ['Stays', 'Moves', 'No shower']],
    ['glass', 'Glass measurements', 'text'] ] },
  { id: 'btile', title: 'Floor & accent tile', rooms: 'bath', fields: [
    ['floorSf', 'Floor tile sq ft', 'num'],
    ['accentSf', 'Accent wall / backsplash tile sq ft', 'num'],
    ['heated', 'Heated floor', 'one', ['Yes', 'No']] ] },
  { id: 'bfix', title: 'Vanity & fixtures', rooms: 'bath', fields: [
    ['vanity', 'Vanity space (width x depth)', 'text'],
    ['toilet', 'Toilet rough-in', 'one', ['12"', '10"', '14"', 'Not checked']],
    ['mirror', 'Mirror / medicine cabinet size', 'text'],
    ['accessories', 'Accessories', 'many', ['Towel bars', 'Towel ring', 'TP holder', 'Robe hooks', 'Grab bars']] ] },
  { id: 'kcab', title: 'Cabinet layout', rooms: 'kitchen', fields: [
    ['runs', 'Wall runs (lengths)', 'long'],
    ['boxes', 'Number of cabinet boxes', 'num'],
    ['uppers', 'Upper height', 'one', ['30"', '36"', '42"', 'To the ceiling']],
    ['island', 'Island size', 'text'],
    ['trim', 'Cabinet trim', 'many', ['Crown', 'Light rail', 'Toe kick', 'Panels / fillers']] ] },
  { id: 'ktops', title: 'Countertops & backsplash', rooms: 'kitchen', fields: [
    ['topSf', 'Countertop sq ft', 'num'],
    ['edge', 'Edge', 'one', ['Eased', 'Bevel', 'Ogee', 'Mitered', 'Not chosen']],
    ['cutouts', 'Cutouts', 'many', ['Undermount sink', 'Cooktop', 'Faucet holes', 'Soap dispenser', 'Air switch', 'Pop-up outlet']],
    ['bsSf', 'Backsplash sq ft', 'num'],
    ['bsHeight', 'Backsplash height', 'one', ['4" splash', 'Up to the uppers', 'To the ceiling', 'Behind the range only']] ] },
  { id: 'kappl', title: 'Appliances & hood', rooms: 'kitchen', fields: [
    ['sizes', 'Appliance sizes (range, fridge, dishwasher, microwave)', 'long'],
    ['gas', 'Gas line', 'one', ['Existing', 'Needs adding', 'Electric only']],
    ['hoodVent', 'Hood vents through', 'one', ['Exterior wall', 'Roof', 'Recirculating', 'Existing duct']],
    ['water', 'Fridge water line', 'one', ['Existing', 'Needs adding', 'Not needed']] ] },
  { id: 'kfloor', title: 'Flooring', rooms: 'kitchen', fields: [
    ['floorSf', 'Flooring sq ft', 'num'],
    ['through', 'Flooring runs into other rooms', 'one', ['Yes', 'No']],
    ['transitions', 'Transitions', 'text'] ] },
  { id: 'paint', title: 'Paint & trim', rooms: 'all', fields: [
    ['paint', 'Paint', 'many', ['Walls', 'Ceiling', 'Trim', 'Doors']],
    ['trim', 'Trim to replace', 'many', ['Baseboard', 'Door casing', 'Window casing', 'Crown', 'None']],
    ['doorsNew', 'Doors to replace', 'num'] ] },
  { id: 'design', title: 'Design talk', rooms: 'all', shared: true, fields: [
    ['changes', 'Changes they want from the concept', 'long'],
    ['explore', 'Ideas to explore', 'long'],
    ['decided', 'Decisions made today', 'long'] ] },
  { id: 'logistics', title: 'Subs & logistics', rooms: 'all', shared: true, fields: [
    ['subs', 'Send plans to', 'many', ['Trey (tile)', 'Basil (paint)', 'City Mirror (glass)', 'Kate (countertops)', 'Electrician', 'Plumber', 'HVAC']],
    ['permit', 'Permit', 'one', ['Needed', 'Not needed', 'Check with the county']],
    ['access', 'Access & parking', 'text'],
    ['protect', 'Protection', 'many', ['Floor protection', 'Dust walls', 'Pets to secure', 'Furniture to move']],
    ['schedule', 'Schedule notes (work hours, trips, deadlines)', 'long'],
    ['follow', 'Follow-ups', 'long'],
    ['scan', 'Polycam scan (last thing before you leave; stop any recording first)', 'one', ['Done', 'Not done']] ] }
];
const FORM = KIND === 'survey' ? SURVEY_SECTIONS : SECTIONS;
const roomGroup = (r) => (r === 'Kitchen' ? 'kitchen' : r ? 'bath' : '');
const showsFor = (s, room) => (s.rooms === 'all' || s.rooms === roomGroup(room)) && !(s.notFor || []).includes(room);

// ---------- Saving on the phone (IndexedDB) ----------
let dbp;
function db() {
  return dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open(KIND === 'survey' ? 'sr-survey' : 'sr-consult', 2);
    r.onupgradeneeded = () => { const d = r.result, have = [...d.objectStoreNames];
      if (!have.includes('visits')) d.createObjectStore('visits', { keyPath: 'id' });
      if (!have.includes('photos')) d.createObjectStore('photos', { keyPath: 'pid' });
      if (!have.includes('audio')) d.createObjectStore('audio', { keyPath: 'aid' }); };   // recording pieces + upload progress
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(store, mode), s = t.objectStore(store); let out; Promise.resolve(fn(s)).then((v) => { out = v; }); t.oncomplete = () => ok(out); t.onerror = () => no(t.error); });
}
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const allVisits = () => tx('visits', 'readonly', (s) => req(s.getAll()));
const putVisit = (v) => tx('visits', 'readwrite', (s) => { s.put(v); });
const delVisit = (id) => tx('visits', 'readwrite', (s) => { s.delete(id); });
const getPhoto = (pid) => tx('photos', 'readonly', (s) => req(s.get(pid)));
const putPhoto = (p) => tx('photos', 'readwrite', (s) => { s.put(p); });
const delPhoto = (pid) => tx('photos', 'readwrite', (s) => { s.delete(pid); });
const putAudio = (a) => tx('audio', 'readwrite', (s) => { s.put(a); });
const getAudio = (aid) => tx('audio', 'readonly', (s) => req(s.get(aid)));
const delAudio = (aid) => tx('audio', 'readwrite', (s) => { s.delete(aid); });
const chunksOf = async (rid) => (await tx('audio', 'readonly', (s) => req(s.getAll()))).filter((a) => a.rid === rid && a.kind === 'chunk').sort((a, b) => a.i - b.i);
const progressOf = async (rid) => (await getAudio('progress-' + rid)) || { aid: 'progress-' + rid, uploadedChunks: 0, parts: 0 };
// Ask the phone not to clear this data when space runs low
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------- Server ----------
async function api(path, opts = {}, again) {
  const r = await fetch('/api/portal/' + path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 401 && !again) { await renew(true); return api(path, opts, true); }
  if (r.status === 401) throw new Error('signed-out');
  if (!r.ok) throw new Error('api ' + r.status);
  return r.json();
}
const LEADS_KEY = 'sr-' + KIND + '-leads';
function cachedLeads() { try { return JSON.parse(localStorage.getItem(LEADS_KEY)) || []; } catch (e) { return []; } }
async function refreshLeads() {
  const j = await api('leads');
  const keep = (j.leads || []).filter((l) => !(KIND === 'survey' ? ['lost', 'ghosted'] : ['project', 'lost', 'ghosted']).includes(l.status))
    .map((l) => ({ id: l.id, name: l.name || l.email || 'Lead', address: l.address || '', status: l.status, consult: l.consult || '', project: l.project || '' }));
  try { localStorage.setItem(LEADS_KEY, JSON.stringify(keep)); } catch (e) {}
  return keep;
}

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const niceDay = (d) => { const x = new Date((d || '') + 'T12:00:00'); return isNaN(x) ? '' : x.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
const visitName = (v) => (v.newLead ? v.newLead.name : (cachedLeads().find((l) => l.id === v.leadId) || {}).name || v.leadName) || 'No lead picked yet';

// Shrink phone photos (often 3–5 MB) so they upload quickly on a weak signal
function shrink(file) {
  return new Promise((ok) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => { URL.revokeObjectURL(u); ok(b || file); }, 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(u); ok(file); };
    img.src = u;
  });
}

// ---------- Sync status bar ----------
let syncing = false, lastError = '';
async function drawSync() {
  const vs = await allVisits(), waiting = vs.filter((v) => v.dirty && (v.leadId || v.newLead)).length, bar = $('cf-sync'), t = $('cf-sync-t'), btn = $('cf-sync-now');
  bar.className = 'cf-sync'; btn.hidden = true;
  if (!navigator.onLine) { bar.classList.add('off'); t.textContent = waiting ? `Offline · ${waiting} visit${waiting > 1 ? 's' : ''} saved on this phone, will sync later` : 'Offline · saving on this phone'; return; }
  if (lastError === 'signed-out') { bar.classList.add('err'); t.innerHTML = 'Sign in to upload your visits. <a href="login.html?next=' + KIND + '.html">Sign in</a>'; return; }
  if (syncing) { bar.classList.add('wait'); t.textContent = 'Syncing…'; return; }
  if (waiting) { bar.classList.add(lastError ? 'err' : 'wait'); t.textContent = lastError ? `${waiting} waiting to sync · last try didn’t go through` : `${waiting} waiting to sync`; btn.hidden = false; return; }
  t.textContent = 'Online · everything is synced';
}

// ---------- Sync visits up to their leads ----------
async function syncOne(v) {
  if (!v.leadId && v.newLead && v.newLead.name.trim()) {
    const n = v.newLead, r = await api('leads', { method: 'POST', body: JSON.stringify({ name: n.name.trim(), phone: n.phone, email: n.email, address: n.address, message: KIND === 'survey' ? 'Added at the site survey' : 'Added at the consult visit' }) });
    v.leadId = r.lead.id; v.leadName = r.lead.name; v.newLead = null; await putVisit(v);
    refreshLeads().catch(() => {});
  }
  if (!v.leadId) return false;                        // no lead picked yet: keep it on the phone
  for (const pid of v.photos) {
    const p = await getPhoto(pid); if (!p || p.fid) continue;
    const r = await fetch('/api/portal/leads/' + encodeURIComponent(v.leadId) + '/consult-photo', { method: 'POST', credentials: 'same-origin', body: p.blob, headers: { 'Content-Type': p.blob.type || 'image/jpeg', 'X-File-Name': encodeURIComponent(p.name) } });
    if (r.status === 401) { await renew(true); throw new Error('retry'); }
    if (!r.ok) throw new Error('photo ' + r.status);
    p.fid = (await r.json()).fid; p.blob = null; await putPhoto(p);   // uploaded: free the space on the phone
  }
  const recordings = [];
  for (const r of v.recordings || []) {
    if (r.remote) { recordings.push(r); continue; }                  // made on the other phone: already on the server
    const prog = await progressOf(r.rid);
    if (r.done) {
      const left = (await chunksOf(r.rid)).filter((c) => c.i >= prog.uploadedChunks);
      while (left.length) {
        const group = []; let size = 0;
        while (left.length && (!group.length || size + left[0].blob.size <= 4_000_000)) { const c = left.shift(); group.push(c); size += c.blob.size; }
        const res = await fetch('/api/portal/leads/' + encodeURIComponent(v.leadId) + '/consult-audio/' + encodeURIComponent(r.rid) + '/' + prog.parts,
          { method: 'POST', credentials: 'same-origin', body: new Blob(group.map((c) => c.blob), { type: r.mime }), headers: { 'Content-Type': (r.mime || 'audio/mp4').split(';')[0] } });
        if (res.status === 401) { await renew(true); throw new Error('retry'); }
        if (!res.ok) throw new Error('audio ' + res.status);
        prog.parts += 1; prog.uploadedChunks = group[group.length - 1].i + 1; await putAudio(prog);
        for (const c of group) await delAudio(c.aid);                    // on the server now: free the space on the phone
      }
    }
    recordings.push({ ...r, parts: prog.parts, uploaded: !!r.done && prog.parts > 0 && !(await chunksOf(r.rid)).length });
  }
  const photos = [];
  for (const pid of v.photos) { const p = await getPhoto(pid); if (p && p.fid) photos.push({ fid: p.fid, name: p.name }); }
  const stamp = v.updatedAt;
  const { consult: c } = await api('leads/' + encodeURIComponent(v.leadId) + '/' + KIND, { method: 'PUT', body: JSON.stringify({ visitId: v.id, room: v.room, visitedAt: v.date, answers: v.answers, stamps: v.stamps || {}, removed: v.removed || [], photos, recordings, updatedAt: v.updatedAt }) });
  const fresh = (await allVisits()).find((x) => x.id === v.id) || v;
  if (fresh.updatedAt === stamp) { await takeIn(fresh, c); fresh.dirty = false; fresh.syncedAt = new Date().toISOString(); fresh.leadId = v.leadId; fresh.newLead = null; await putVisit(fresh); }
  return true;
}
// Bring in what the other person added on their phone (the server has already merged the two).
async function takeIn(v, c) {
  if (!c) return;
  v.answers = c.answers || v.answers; v.stamps = c.stamps || v.stamps; v.room = c.room || v.room; v.date = c.visitedAt || v.date; v.removed = c.removed || [];
  v.people = c.people || v.people; v.notes = c.notes || null; v.fromRecording = c.fromRecording || [];
  const mine = v.recordings || [];
  for (const r of c.recordings || []) { const m = mine.find((x) => x.rid === r.rid); if (m) { m.uploaded = r.uploaded; m.parts = r.parts; } else mine.push({ ...r, remote: true }); }
  v.recordings = mine;
  const have = [];
  for (const pid of v.photos) { const p = await getPhoto(pid); if (!p) continue; if (p.fid && v.removed.includes(p.fid)) { await delPhoto(pid); continue; } have.push(p); }
  v.photos = have.map((p) => p.pid);
  for (const p of c.photos || []) if (!have.some((h) => h.fid === p.fid)) { const pid = uid(); await putPhoto({ pid, visitId: v.id, blob: null, name: p.name, fid: p.fid }); v.photos.push(pid); }
}
async function syncAll() {
  if (syncing || !navigator.onLine) { drawSync(); return; }
  syncing = true; drawSync();
  try {
    lastError = '';
    for (const v of (await allVisits()).filter((x) => x.dirty)) {
      if (current && current.id === v.id) await saveNow();
      const latest = (await allVisits()).find((x) => x.id === v.id);
      try { await syncOne(latest); }
      catch (e) { if (e.message === 'retry') { try { await syncOne((await allVisits()).find((x) => x.id === v.id)); continue; } catch (e2) { e = e2; } } lastError = e.message === 'signed-out' ? 'signed-out' : 'failed'; console.warn('Consult sync', e); if (lastError === 'signed-out') break; }
    }
  } finally {
    syncing = false;
    if (current) { const v = (await allVisits()).find((x) => x.id === current.id);
      if (v && v.updatedAt === current.updatedAt) { const before = JSON.stringify([current.answers, current.room, current.date, current.photos]); current = v;
        if (before !== JSON.stringify([v.answers, v.room, v.date, v.photos]) && !document.activeElement.matches('input,textarea')) { fillLeadPicker(); $('cf-date').value = v.date; drawRoom(); redrawSections(); drawPhotos(); }
        else drawNotes();
        if (!recorder) drawRecs(); drawSaved(); } }
    drawSync(); if (!current) drawList();
  }
}
let syncTimer;
const syncSoon = () => { clearTimeout(syncTimer); syncTimer = setTimeout(syncAll, 2500); };
window.addEventListener('online', () => { lastError = ''; syncAll(); refreshLeads().then(fillLeadPicker).catch(() => {}); });
window.addEventListener('offline', drawSync);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAll(); });
$('cf-sync-now').onclick = () => { lastError = ''; syncAll(); };

// ---------- List of visits ----------
async function drawList() {
  const vs = (await allVisits()).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  $('cf-visits').innerHTML = vs.map((v) => `<li data-id="${esc(v.id)}"><div><b>${esc(visitName(v))}</b><span>${esc([v.room, niceDay(v.date)].filter(Boolean).join(' · '))}</span></div>` +
    `<span class="cf-badge${v.dirty ? ' wait' : ''}">${v.dirty ? (v.leadId || v.newLead ? 'Waiting to sync' : 'Pick a lead') : 'Synced'}</span></li>`).join('') ||
    '<li class="cf-empty">No visits on this phone yet.</li>';
  $('cf-visits').querySelectorAll('li[data-id]').forEach((li) => { li.onclick = () => openVisit(vs.find((v) => v.id === li.dataset.id)); });
}
function showList() { current = null; $('cf-form').hidden = true; $('cf-list-view').hidden = false; history.replaceState(null, '', KIND + '.html'); drawList(); window.scrollTo(0, 0); }

// ---------- One visit ----------
let current = null, saveTimer;
function blank(leadId) { return { id: uid(), leadId: leadId || '', newLead: null, leadName: '', room: '', date: today(), answers: {}, stamps: {}, removed: [], photos: [], recordings: [], dirty: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; }
async function saveNow() { clearTimeout(saveTimer); if (!current) return; await putVisit(current); drawSaved(); }
function setAns(key, v) { current.answers[key] = v; (current.stamps = current.stamps || {})[key] = new Date().toISOString(); changed(); }
function changed() { current.updatedAt = new Date().toISOString(); current.dirty = true; clearTimeout(saveTimer); saveTimer = setTimeout(() => saveNow().then(() => { drawSync(); syncSoon(); }), 300); }
const who = (v) => (v.people || []).map((e) => e.split('@')[0].replace(/^./, (c) => c.toUpperCase())).join(' & ');
function drawSaved() { $('cf-saved').textContent = current.dirty ? (navigator.onLine ? 'Saved on this phone · syncing soon' : 'Saved on this phone') : 'Saved & synced' + (who(current) ? ' · ' + who(current) : ''); }

function fillLeadPicker() {
  if (!current) return;
  const leads = cachedLeads(), sel = $('cf-lead');
  const order = KIND === 'survey' ? { paid: 0, signed: 1, project: 2 } : { consult: 0, owe: 1, contacted: 2, new: 3 };
  const list = leads.slice().sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  if (current.leadId && !list.some((l) => l.id === current.leadId)) list.unshift({ id: current.leadId, name: current.leadName || 'This lead' });
  sel.innerHTML = '<option value="">Pick the lead…</option>' + list.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}${l.address ? ' · ' + esc(l.address.split(',')[0]) : ''}</option>`).join('') + '<option value="__new">+ New lead (not in the list)</option>';
  sel.value = current.newLead ? '__new' : current.leadId || '';
  $('cf-newlead').hidden = !current.newLead;
  if (!leads.length && !navigator.onLine) sel.options[0].textContent = 'No saved list yet · add as a new lead';
}
$('cf-lead').onchange = function () {
  if (this.value === '__new') { current.newLead = current.newLead || { name: '', phone: '', email: '', address: '' }; current.leadId = ''; }
  else { current.newLead = null; current.leadId = this.value; current.leadName = this.options[this.selectedIndex].text.split(' · ')[0]; }
  $('cf-newlead').hidden = !current.newLead; fillNewLead(); changed();
};
function fillNewLead() { const n = current.newLead || {}; ['name', 'phone', 'email', 'address'].forEach((k) => { $('cf-nl-' + k).value = n[k] || ''; }); }
['name', 'phone', 'email', 'address'].forEach((k) => { $('cf-nl-' + k).addEventListener('input', function () { if (!current.newLead) return; current.newLead[k] = this.value; changed(); }); });
$('cf-date').addEventListener('change', function () { current.date = this.value; (current.stamps = current.stamps || {}).date = new Date().toISOString(); changed(); });

function chips(box, options, multi, value, onPick) {
  box.className = 'cf-chips' + (multi ? ' many' : '');
  box.innerHTML = options.map((o) => `<button type="button" data-v="${esc(o)}">${esc(o)}</button>`).join('');
  const mark = (val) => box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', multi ? (val || []).includes(b.dataset.v) : val === b.dataset.v));
  mark(value);
  box.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    let val;
    if (multi) { const cur = [...box.querySelectorAll('button.on')].map((x) => x.dataset.v); val = cur.includes(b.dataset.v) ? cur.filter((x) => x !== b.dataset.v) : [...cur, b.dataset.v]; }
    else val = b.classList.contains('on') ? '' : b.dataset.v;          // tap again to clear
    mark(val); onPick(val);
  };
}
function answered(sec, pre = '') { return sec.fields.filter(([k]) => { const v = current.answers[pre + sec.id + '.' + k]; return Array.isArray(v) ? v.length : v; }).length; }
function redrawSections() { const open = [...document.querySelectorAll('#cf-sections .cf-card.open h2')].map((h) => h.firstChild.textContent); drawSections(); document.querySelectorAll('#cf-sections .cf-card').forEach((c) => { const t = c.querySelector('h2').firstChild.textContent; c.classList.toggle('open', open.includes(t) || (t === 'Add-ons' && addonItems().length > 0)); }); }
function drawNotes() {
  const n = current.notes, box = $('cf-notes');
  box.hidden = !n; if (!n) return;
  box.innerHTML = '<h2>Notes from the recording</h2>' + (n.summary ? '<h3>Summary</h3><p></p>' : '') + (n.family ? '<h3>About the family</h3><p></p>' : '') +
    '<p class="cf-small" style="margin-top:12px;color:#8f897e">Added by Claude ' + esc(niceDay((n.at || '').slice(0, 10))) + '. Answers it filled in are marked &ldquo;from recording&rdquo;. Please check them.</p>';
  const ps = box.querySelectorAll('h3 + p'); let i = 0;
  if (n.summary) ps[i++].textContent = n.summary;
  if (n.family) ps[i++].textContent = n.family;
}
// Add-ons: small extras they ask for while you're there (a mantel, a kitchen faucet swap during a bathroom job).
// Each item is saved as its own answer ("addon.<id>"), so items added on two phones both stay.
const ADDON_PICKS = ['Mantel', 'Faucet swap', 'Light fixture', 'Ceiling fan', 'Shelving', 'Paint a room', 'Hardware swap', 'Door', 'Trim / molding', 'Outlet or switch'];
const addonItems = () => Object.entries(current.answers).filter(([k, v]) => k.startsWith('addon.') && v && typeof v === 'object').sort((a, b) => (a[1].at < b[1].at ? -1 : 1));
function drawAddons(wrap) {
  const card = document.createElement('section'), items = addonItems();
  card.className = 'cf-card cf-fold' + (items.length ? ' open' : '');
  card.innerHTML = '<h2>Add-ons<span class="cf-count">' + (items.length ? items.length + ' item' + (items.length > 1 ? 's' : '') : '') + '</span></h2><div class="cf-body"><p class="cf-small">Small extras outside the main project. Tap one or type your own.</p><div class="cf-addons"></div><div class="cf-l">Add an item<div class="cf-chips"></div></div></div>';
  card.querySelector('h2').onclick = () => card.classList.toggle('open');
  const list = card.querySelector('.cf-addons');
  items.forEach(([key, v]) => {
    const row = document.createElement('div'); row.className = 'cf-addon';
    row.innerHTML = '<label class="cf-l">What<input data-f="what"></label><label class="cf-l">Where<input data-f="where" placeholder="e.g. Living room, Kitchen"></label><label class="cf-l">Details<textarea data-f="notes" rows="2" placeholder="Size, finish, what they have now, anything they showed you"></textarea></label><button type="button" class="cf-del">Remove</button>';
    row.querySelectorAll('[data-f]').forEach((inp) => { inp.value = v[inp.dataset.f] || ''; inp.addEventListener('input', () => setAns(key, { ...current.answers[key], [inp.dataset.f]: inp.value })); });
    row.querySelector('.cf-del').onclick = () => { if (!confirm('Remove this add-on?')) return; setAns(key, ''); redrawSections(); };
    list.appendChild(row);
  });
  const add = (what) => { setAns('addon.' + uid(), { what, where: '', notes: '', at: new Date().toISOString() }); redrawSections(); const ins = document.querySelectorAll('.cf-addon input[data-f="' + (what ? 'where' : 'what') + '"]'); if (ins.length) ins[ins.length - 1].focus(); };
  const chipsBox = card.querySelector('.cf-chips');
  const boxes = wrap.querySelectorAll(':scope > .cf-card');
  chipsBox.innerHTML = ADDON_PICKS.map((o) => '<button type="button">' + esc(o) + '</button>').join('') + '<button type="button" data-other>+ Something else</button>';
  chipsBox.onclick = (e) => { const b = e.target.closest('button'); if (b) add(b.hasAttribute('data-other') ? '' : b.textContent); };
  if (boxes.length > 1) wrap.insertBefore(card, boxes[boxes.length - 1]); else wrap.appendChild(card);
}
// Rooms: a visit can cover several (a kitchen and a bath, or three baths). Each room is saved as its own answer
// ("room.<id>" = {type, name, at}) so rooms added on two phones both stay. A room's answers are keyed "<id>.<section>.<field>";
// the one room of a visit made before rooms existed ("r0") keeps the plain keys it already had.
const roomList = () => Object.entries(current.answers).filter(([k, v]) => k.startsWith('room.') && v && typeof v === 'object')
  .map(([k, v]) => ({ rid: k.slice(5), ...v })).sort((x, y) => (x.at < y.at ? -1 : 1));
const prefixOf = (rid) => (rid === 'r0' ? '' : rid + '.');
let activeRoom = '';
function migrateRooms() {   // older one-room visit -> a visit with that one room
  if (current.room && !Object.keys(current.answers).some((k) => k.startsWith('room.')) && ROOMS.includes(current.room))
    current.answers['room.r0'] = { type: current.room, name: current.room, at: '2000-01-01T00:00:00.000Z' };
}
function roomsChanged() {   // the visit's room line ("Kitchen + Primary bath") shows on lists and the dashboard
  current.room = roomList().map((r) => r.name).join(' + ');
  (current.stamps = current.stamps || {}).room = new Date().toISOString();
}
function addRoom(type) {
  const same = roomList().filter((r) => r.type === type).length, rid = 'r' + uid();
  setAns('room.' + rid, { type, name: same ? type + ' ' + (same + 1) : type, at: new Date().toISOString() });
  roomsChanged(); activeRoom = rid; changed(); drawRoom(); drawSections();
}
function drawRoom() {
  migrateRooms();
  const box = $('cf-room'), rooms = roomList();
  if (!rooms.some((r) => r.rid === activeRoom)) activeRoom = rooms.length ? rooms[0].rid : '';
  box.className = 'cf-rooms';
  box.innerHTML = (rooms.length ? '<div class="cf-chips cf-tabs">' + rooms.map((r) => '<button type="button" data-rid="' + esc(r.rid) + '"' + (r.rid === activeRoom ? ' class="on"' : '') + '>' + esc(r.name) + '</button>').join('') + '</div>' : '') +
    (rooms.length && activeRoom ? '<div class="cf-room-edit"><label class="cf-l">Room name<input id="cf-room-name"></label><button type="button" class="cf-del" id="cf-room-rm">Remove this room</button></div>' : '') +
    '<div class="cf-l">' + (rooms.length ? 'Add another room' : 'Add the rooms you&rsquo;re looking at') + '<div class="cf-chips cf-add">' + ROOMS.map((t) => '<button type="button" data-v="' + esc(t) + '">+ ' + esc(t) + '</button>').join('') + '</div></div>';
  box.querySelectorAll('[data-rid]').forEach((b) => { b.onclick = () => { activeRoom = b.dataset.rid; drawRoom(); redrawSections(); }; });
  box.querySelectorAll('.cf-add [data-v]').forEach((b) => { b.onclick = () => addRoom(b.dataset.v); });
  const nm = $('cf-room-name'), r = rooms.find((x) => x.rid === activeRoom);
  if (nm && r) {
    nm.value = r.name;
    nm.addEventListener('input', () => { setAns('room.' + r.rid, { ...current.answers['room.' + r.rid], name: nm.value || r.type }); roomsChanged(); document.querySelectorAll('[data-rid="' + r.rid + '"]').forEach((t) => { t.textContent = nm.value || r.type; }); const h = document.querySelector('.cf-roombar b'); if (h) h.textContent = nm.value || r.type; });
    $('cf-room-rm').onclick = () => { if (!confirm('Remove ' + r.name + ' from this visit? Its answers stay saved but won’t show.')) return; setAns('room.' + r.rid, ''); roomsChanged(); activeRoom = ''; changed(); drawRoom(); drawSections(); };
  }
}
function sectionCard(s, rid, open) {
  const pre = rid ? prefixOf(rid) : '', noteKey = rid && rid !== 'r0' ? rid + '-' + s.id : s.id;
  const card = document.createElement('section'); card.className = 'cf-card cf-fold' + (open ? ' open' : '');
  card.innerHTML = `<h2>${esc(s.title)}<span class="cf-count"></span></h2><div class="cf-body"></div>`;
  const body = card.querySelector('.cf-body'), count = () => { const n = answered(s, pre); card.querySelector('.cf-count').textContent = n ? `${n} of ${s.fields.length}` : ''; };
  card.querySelector('h2').onclick = () => card.classList.toggle('open');
  s.fields.forEach(([k, label, type, opt]) => {
    const key = pre + s.id + '.' + k, el = document.createElement(type === 'one' || type === 'many' ? 'div' : 'label'); el.className = 'cf-l'; el.append(label);
    if ((current.fromRecording || []).includes(key)) { const t = document.createElement('span'); t.className = 'cf-tag'; t.textContent = '· from recording'; el.append(t); }
    if (type === 'one' || type === 'many') { const box = document.createElement('div'); el.appendChild(box); chips(box, opt, type === 'many', current.answers[key], (v) => { setAns(key, v); count(); }); }
    else {
      const inp = document.createElement(type === 'long' ? 'textarea' : 'input');
      if (type === 'num') { inp.type = 'text'; inp.inputMode = 'decimal'; }
      if (typeof opt === 'string') inp.placeholder = opt;
      inp.value = current.answers[key] || '';
      inp.addEventListener('input', () => { setAns(key, inp.value); count(); });
      el.appendChild(inp);
    }
    body.appendChild(el);
  });
  const notes = document.createElement('label'); notes.className = 'cf-l'; notes.append('Notes');
  const ta = document.createElement('textarea'); ta.rows = 3; ta.value = current.answers[pre + s.id + '.notes'] || '';
  ta.addEventListener('input', () => setAns(pre + s.id + '.notes', ta.value));
  notes.appendChild(ta); body.appendChild(notes);
  const fromRec = current.notes && current.notes.sections && current.notes.sections[noteKey];
  if (fromRec) { const d = document.createElement('div'); d.className = 'cf-fromrec'; d.innerHTML = '<b>From the recording</b>'; d.append(fromRec); body.appendChild(d); }
  count(); return card;
}
function drawSections() {
  drawNotes();
  const wrap = $('cf-sections'); wrap.innerHTML = '';
  const firstRoomSec = FORM.findIndex((x) => !x.shared);
  const top = FORM.filter((x, i) => x.shared && i < firstRoomSec), bottom = FORM.filter((x, i) => x.shared && i > firstRoomSec);
  const rooms = roomList(); if (!rooms.some((r) => r.rid === activeRoom)) activeRoom = rooms.length ? rooms[0].rid : '';
  const room = rooms.find((r) => r.rid === activeRoom);
  top.forEach((x, i) => wrap.appendChild(sectionCard(x, '', i === 0)));
  // the room's own questions, with a bar to switch rooms
  const bar = document.createElement('div'); bar.className = 'cf-roombar';
  if (!room) bar.innerHTML = '<p class="cf-hint">Add a room in the Visit box to see its questions.</p>';
  else {
    bar.innerHTML = '<span class="cf-l">Room</span><b></b>' + (rooms.length > 1 ? '<div class="cf-chips cf-tabs">' + rooms.map((r) => '<button type="button" data-rid="' + esc(r.rid) + '"' + (r.rid === activeRoom ? ' class="on"' : '') + '>' + esc(r.name) + '</button>').join('') + '</div>' : '');
    bar.querySelector('b').textContent = room.name;
    bar.querySelectorAll('[data-rid]').forEach((b) => { b.onclick = () => { activeRoom = b.dataset.rid; drawRoom(); redrawSections(); document.querySelector('.cf-roombar').scrollIntoView({ block: 'start' }); }; });
  }
  wrap.appendChild(bar);
  if (room) FORM.filter((x) => !x.shared && showsFor(x, room.type)).forEach((x, i) => wrap.appendChild(sectionCard(x, room.rid, !top.length && i === 0)));
  bottom.forEach((x) => wrap.appendChild(sectionCard(x, '', false)));
  drawAddons(wrap);
}

// Photos
const urls = [];
async function drawPhotos() {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const box = $('cf-photos'); box.innerHTML = '';
  for (const pid of current.photos) {
    const p = await getPhoto(pid); if (!p) continue;
    let src = '';
    if (p.blob) { src = URL.createObjectURL(p.blob); urls.push(src); }
    else if (p.fid && current.leadId) src = '/api/portal/leads/' + encodeURIComponent(current.leadId) + '/consult-photo/' + encodeURIComponent(p.fid);
    const f = document.createElement('figure'); f.style.backgroundImage = src ? `url("${src}")` : '';
    f.innerHTML = `<button type="button" aria-label="Remove photo">&times;</button>${p.fid ? '' : '<i>On phone</i>'}`;
    f.querySelector('button').onclick = async () => { if (!confirm('Remove this photo?')) return; current.photos = current.photos.filter((x) => x !== pid); if (p.fid) (current.removed = current.removed || []).push(p.fid); await delPhoto(pid); changed(); drawPhotos(); };
    box.appendChild(f);
  }
}
$('cf-photo-in').addEventListener('change', async function () {
  const files = [...this.files]; this.value = '';
  for (const file of files) {
    const blob = await shrink(file), pid = uid();
    await putPhoto({ pid, visitId: current.id, blob, name: file.name || 'photo.jpg', fid: '' });
    current.photos.push(pid);
  }
  changed(); drawPhotos();
});

// Recording: the phone records (Claude never listens live). Pieces save on the phone every 15 seconds, so little is lost if it stops.
let recorder = null, recRid = '', recTimer = null, wake = null, recSaving = Promise.resolve();
const fmt = (sec) => { sec = Math.round(sec || 0); const m = Math.floor(sec / 60), s2 = sec % 60; return m + ':' + String(s2).padStart(2, '0'); };
const recOf = (rid) => (current.recordings || []).find((r) => r.rid === rid);
async function drawRecs() {
  const ul = $('cf-recs'); ul.innerHTML = '';
  for (const r of current.recordings || []) {
    const live = recorder && recRid === r.rid;
    const state = live ? '<span class="cf-live">Recording&hellip; ' + fmt(r.seconds) + '</span>' : r.remote ? (r.uploaded ? 'Uploaded from the other phone' : 'On the other phone, not uploaded yet') : r.uploaded ? 'Uploaded' : r.done ? 'Saved on this phone · uploads when online' : 'Stopped early';
    const noted = current.notes && (current.notes.from || []).includes(r.rid);
    const li = document.createElement('li');
    li.innerHTML = '<div>' + esc(r.name) + (r.seconds ? ' &middot; ' + fmt(r.seconds) : '') + '</div><span>' + state + (noted ? ' &middot; notes added' : r.uploaded ? ' &middot; notes coming' : '') + '</span>' + (live ? '' : '<button type="button">Play</button>');
    const b = li.querySelector('button');
    if (b) b.onclick = async () => {
      b.textContent = 'Loading…'; let blob;
      try {
        const local = await chunksOf(r.rid);
        const parts = [];
        if (current.leadId) for (let n = 0; n < ((await progressOf(r.rid)).parts || r.parts || 0); n++) { const res = await fetch('/api/portal/leads/' + encodeURIComponent(current.leadId) + '/consult-audio/' + encodeURIComponent(r.rid) + '/' + n, { credentials: 'same-origin' }); if (!res.ok) throw new Error(res.status); parts.push(await res.blob()); }
        blob = new Blob([...parts, ...local.map((c) => c.blob)], { type: r.mime || 'audio/mp4' });
      } catch (e) { b.textContent = 'Needs signal to play'; return; }
      const a = document.createElement('audio'); a.controls = true; a.src = URL.createObjectURL(blob); b.replaceWith(a); a.play().catch(() => {});
    };
    ul.appendChild(li);
  }
}
async function startRec() {
  if (!window.MediaRecorder || !navigator.mediaDevices) { alert('This phone can’t record here. Use Voice Memos and attach the file instead.'); return; }
  if (!confirm('Have you let them know you’re recording, and are they OK with it?')) return;
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { alert('The microphone isn’t allowed. Check Settings for this app, or use Voice Memos and attach the file.'); return; }
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
  const now = new Date(); recRid = uid(); let i = 0;
  current.recordings = current.recordings || [];
  current.recordings.push({ rid: recRid, name: 'Recording ' + now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), mime: recorder.mimeType || mime || 'audio/mp4', seconds: 0, startedAt: now.toISOString(), consentAt: now.toISOString(), done: false });
  const rid = recRid, began = Date.now();
  recorder.ondataavailable = (e) => { if (!e.data || !e.data.size) return; const n = i++; recSaving = recSaving.then(() => putAudio({ aid: rid + '-' + n, rid, i: n, kind: 'chunk', blob: e.data })); };
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop()); clearInterval(recTimer); if (wake) { wake.release().catch(() => {}); wake = null; }
    recSaving.then(() => { const r = recOf(rid); if (r) { r.done = true; r.seconds = (Date.now() - began) / 1000; } recorder = null; recRid = ''; $('cf-rec').textContent = '● Record'; $('cf-rec').classList.remove('rec'); changed(); drawRecs(); });
  };
  recorder.start(15000);
  try { wake = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; } catch (e) {}   // keep the screen on while recording
  $('cf-rec').textContent = '■ Stop recording'; $('cf-rec').classList.add('rec');
  recTimer = setInterval(() => { const r = recOf(rid); if (r) { r.seconds = (Date.now() - began) / 1000; const live = document.querySelector('.cf-live'); if (live) live.textContent = 'Recording… ' + fmt(r.seconds); } }, 1000);
  changed(); drawRecs();
}
$('cf-rec').onclick = () => { if (recorder) recorder.stop(); else startRec(); };
$('cf-audio-in').addEventListener('change', async function () {
  const file = this.files[0]; this.value = ''; if (!file) return;
  if (!confirm('Did everyone in this recording know they were being recorded?')) return;
  const rid = uid(), size = 4_000_000; let n = 0;
  for (let at = 0; at < file.size; at += size, n++) await putAudio({ aid: rid + '-' + n, rid, i: n, kind: 'chunk', blob: file.slice(at, at + size, file.type) });
  let seconds = 0; try { seconds = await new Promise((ok) => { const a = new Audio(); a.preload = 'metadata'; a.onloadedmetadata = () => ok(isFinite(a.duration) ? a.duration : 0); a.onerror = () => ok(0); a.src = URL.createObjectURL(file); }); } catch (e) {}
  current.recordings = current.recordings || [];
  current.recordings.push({ rid, name: file.name || 'Recording', mime: file.type || 'audio/mp4', seconds, startedAt: new Date().toISOString(), consentAt: new Date().toISOString(), done: true });
  changed(); drawRecs();
});

async function openVisit(v) {
  current = v; $('cf-list-view').hidden = true; $('cf-form').hidden = false;
  history.replaceState(null, '', KIND + '.html?visit=' + encodeURIComponent(v.id));
  migrateRooms(); activeRoom = '';
  fillLeadPicker(); fillNewLead(); $('cf-date').value = v.date || today();
  drawRoom(); drawSections(); drawPhotos(); drawRecs(); drawSaved(); window.scrollTo(0, 0);
  await putVisit(v);
  // Already synced: bring in anything the other person has added since
  if (navigator.onLine && v.leadId && !v.dirty) {
    try {
      const { consult: c } = await api('leads/' + encodeURIComponent(v.leadId) + '/' + KIND);
      const now = (await allVisits()).find((x) => x.id === v.id);
      if (c && now && !now.dirty && current && current.id === v.id) { await takeIn(now, c); await putVisit(now); current = now; fillLeadPicker(); $('cf-date').value = now.date; drawRoom(); redrawSections(); drawPhotos(); drawRecs(); drawSaved(); }
    } catch (e) {}
  }
}
$('cf-new').onclick = () => openVisit(blank());
const stillRecording = () => recorder && !confirm('Stop the recording and leave this visit?') ;
$('cf-back').onclick = () => { if (stillRecording()) return; if (recorder) recorder.stop(); setTimeout(() => saveNow().then(showList), recorder ? 600 : 0); };
$('cf-finish').onclick = async () => { if (stillRecording()) return; if (recorder) { recorder.stop(); await new Promise((ok) => setTimeout(ok, 600)); } await saveNow(); syncAll(); showList(); };
$('cf-delete').onclick = async () => {
  if (!confirm(current.dirty ? 'This visit hasn’t synced yet. Delete it from this phone for good?' : 'Delete this visit from this phone? The copy on the lead stays.')) return;
  for (const pid of current.photos) await delPhoto(pid);
  for (const r of current.recordings || []) { for (const c of await chunksOf(r.rid)) await delAudio(c.aid); await delAudio('progress-' + r.rid); }
  await delVisit(current.id); showList(); drawSync();
};

// Open a lead's visit from the lead page (consult.html?lead=ID): use the copy on this phone, or bring down the saved one
async function openForLead(leadId) {
  const mine = (await allVisits()).filter((v) => v.leadId === leadId).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
  if (mine) return openVisit(mine);
  const v = blank(leadId); v.leadName = (cachedLeads().find((l) => l.id === leadId) || {}).name || '';
  if (navigator.onLine) {
    try {
      const { consult: c } = await api('leads/' + encodeURIComponent(leadId) + '/' + KIND);
      if (!c && KIND === 'survey') {   // start with the same rooms as the consult
        const k = (await api('leads/' + encodeURIComponent(leadId) + '/consult').catch(() => ({}))).consult;
        if (k) { v.room = k.room || ''; for (const [key, val] of Object.entries(k.answers || {})) if (key.startsWith('room.') && val) { v.answers[key] = val; v.stamps[key] = new Date().toISOString(); } }
      }
      if (c) {
        Object.assign(v, { id: c.visitId || v.id, room: c.room || '', date: c.visitedAt || v.date, answers: c.answers || {}, stamps: c.stamps || {}, removed: c.removed || [], people: c.people || [], notes: c.notes || null, fromRecording: c.fromRecording || [], recordings: (c.recordings || []).map((r) => ({ ...r, remote: true })), dirty: false, syncedAt: c.updatedAt, photos: [] });
        for (const p of c.photos || []) { const pid = uid(); await putPhoto({ pid, visitId: v.id, blob: null, name: p.name, fid: p.fid }); v.photos.push(pid); }
      }
    } catch (e) { console.warn(e); }
  }
  return openVisit(v);
}

// ---------- Start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/portal/sw.js', { scope: '/portal/' }).catch(() => {});
(async function start() {
  const q = new URLSearchParams(location.search);
  if (navigator.onLine) { try { await refreshLeads(); } catch (e) { if (e.message === 'signed-out') lastError = 'signed-out'; } }
  if (q.get('project')) {   // from a project's dashboard: find (or set up) the lead the survey lives on
    let id = (cachedLeads().find((l) => l.project === q.get('project')) || {}).id;
    if (navigator.onLine) { try { const j = await api('project-lead/' + encodeURIComponent(q.get('project'))); id = j.lead.id; await refreshLeads(); } catch (e) {} }
    if (id) await openForLead(id); else { showList(); $('cf-sync-t').textContent = 'Open this project’s survey once with signal, then it works offline.'; }
  }
  else if (q.get('lead')) await openForLead(q.get('lead'));
  else if (q.get('visit')) { const v = (await allVisits()).find((x) => x.id === q.get('visit')); if (v) openVisit(v); else showList(); }
  else showList();
  drawSync(); syncAll();
})();
