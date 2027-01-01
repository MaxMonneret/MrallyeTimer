{
const { Engine, Reco, Sim, analyse, roadFrom, fromSpeech, isCheckpoint, toSpeech, dist, fmt, fmtDelta } = MRT;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const day = s => new Date(s + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const when = s => new Date(s).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

let db, tab = 'course', lastFix = null, gpsText = '';

/* ───────── Données ───────── */
const save = () => Host.set('data', JSON.stringify(db));
const S = () => db.settings;
const rally = () => db.rallies.find(r => r.id === S().rally) ?? db.rallies[0];
const stage = () => rally()?.stages.find(s => s.id === S().stage) ?? rally()?.stages[0];
const best = (runs, pilot) => runs.filter(r => !pilot || r.pilot === pilot).reduce((a, b) => !a || b.ms < a.ms ? b : a, null);
const latest = runs => runs.reduce((a, b) => !a || b.at > a.at ? b : a, null);
const reference = st => ({ moi: () => best(st.runs, S().pilot), equipage: () => best(st.runs), dernier: () => latest(st.runs) })[S().ref]();
const refName = { moi: 'mon meilleur', equipage: 'le meilleur de l\'équipage', dernier: 'le dernier passage' };
const trace = async run => run ? JSON.parse(await Host.get('trace-' + run.id) ?? '[]') : [];

const DEFAULTS = { pilots: ['Pilote', 'Copilote'], pilot: 'Pilote', mode: 'gps', ref: 'moi', countdown: 10, voice: false, lead: 4,
  ftp: { on: false, host: '', port: 21, user: '', folder: 'rallye', tls: true },
  sp: { on: false, tenant: '', client: '', site: '', folder: 'MrallyeTimer' } };

async function load() {
  try { db = JSON.parse(await Host.get('data')); } catch { db = null; }
  if (!db) try { db = JSON.parse(await Host.get('data-bak')); } catch { db = null; }
  if (!db?.rallies) { db = { settings: structuredClone(DEFAULTS), rallies: [] }; await addDemo(); }
  db.settings = { ...structuredClone(DEFAULTS), ...db.settings };
  for (const r of db.rallies) for (const st of r.stages) if (st.demo) {      // démo créée par une version précédente
    r.demo = true;
    if (!st.route || !st.notes?.some(n => n.cp) && st.name === 'ES démo') { const b = Sim.book(); st.route = true; st.notes = b.notes; await Host.set('route-' + st.id, JSON.stringify(b.route)); }
  }
  await Host.set('data-bak', JSON.stringify(db));
}

/** Rallye de démonstration : trois passages réellement calculés par la voiture virtuelle. */
async function addDemo() {
  const st = Sim.stage(uid()), r = { id: uid(), name: 'Rallye démo', date: today(), demo: true, stages: [st] }, book = Sim.book();
  st.notes = book.notes; st.route = true;
  await Host.set('route-' + st.id, JSON.stringify(book.route));
  for (let n = 0; n < 3; n++) {
    let now = 0; const e = new Engine(() => now), car = new Sim();
    e.prepare(st, 'gps');
    for (let i = 1; i < 200 && e.state !== 'arrive'; i++) { const p = car.step(1); now = i * 1000; e.fix({ t: now, ...p, acc: 4 }); }
    const run = { ...e.result, id: uid(), pilot: n === 1 ? S().pilots[1] : S().pilots[0], at: new Date(Date.now() - (3 - n) * 5.4e6).toISOString() };
    st.runs.push(run);
    await Host.set('trace-' + run.id, JSON.stringify(e.trace));
  }
  db.rallies.unshift(r); S().rally = r.id; S().stage = st.id;
  await save();
}
const dropRuns = runs => runs.forEach(r => Host.del('trace-' + r.id));
const dropStage = s => { dropRuns(s.runs); Host.del('route-' + s.id); };
const route = async st => st.route ? JSON.parse(await Host.get('route-' + st.id) ?? '[]') : null;

/* ───────── Petits outils d'écran ───────── */
let toastTimer;
function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').className = '', 2600); }
const seg = (key, options, value) => `<div class="seg">${options.map(([v, t]) => `<button data-act="${key}" data-v="${esc(v)}" aria-pressed="${v === value}">${esc(t)}</button>`).join('')}</div>`;
const field = (id, label, value, attrs = '') => `<label>${label}<input id="${id}" value="${esc(value ?? '')}" ${attrs}></label>`;
const toggle = (id, label, on) => `<label class="sw">${label}<input type="checkbox" id="${id}" ${on ? 'checked' : ''}></label>`;

function dialog(html, actions) {
  const d = $('dlg');
  d.innerHTML = html + `<div class="acts">${actions.map((a, i) => `<button data-i="${i}" class="${a.cls ?? ''}">${a.t}</button>`).join('')}</div>`;
  d.querySelectorAll('.acts button').forEach(b => b.onclick = async () => { if (await actions[b.dataset.i].f?.() !== false) d.close(); });
  if (!d.open) d.showModal();
}
const ask = (title, text, yes, f) => dialog(`<h1>${esc(title)}</h1><p>${esc(text)}</p>`, [{ t: 'Annuler' }, { t: yes, cls: 'red', f }]);

/* ───────── Pages ───────── */
const pickers = () => `<div class="row">
  <select id="pickrally" aria-label="Rallye">${db.rallies.map(r => `<option value="${r.id}" ${r === rally() ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
  <select id="pickstage" aria-label="Spéciale">${(rally()?.stages ?? []).map(s => `<option value="${s.id}" ${s === stage() ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>`;

const runItems = (runs, ref) => runs.map(r => `<li><button data-act="run" data-v="${r.id}"><strong>${fmt(r.ms)}</strong>
  <small>${esc(r.pilot)}, ${when(r.at)}, ${r.max} km/h max</small>
  <em class="${r === ref ? '' : 'down'}">${r === ref ? 'meilleur' : fmtDelta(r.ms - ref.ms, 3)}</em></button></li>`).join('');

const pages = {
  course() {
    const st = stage();
    if (!st) return `<h1>MrallyeTimer</h1><p>Aucune spéciale pour l'instant.</p><button class="red big" data-act="recostart">Reco et prise de notes</button><div class="acts"><button data-act="goto" data-v="rallyes">Créer une spéciale à la main</button></div>`;
    const ref = reference(st), mode = S().mode;
    const hint = {
      bouton: 'Départ et arrivée au bouton : écran, bouton Bluetooth ou touche volume.',
      gps: st.start ? (st.finish ? 'Le chrono part et s\'arrête tout seul aux points GPS. Le bouton reste utilisable à tout moment.' : 'Départ automatique au GPS, arrivée au bouton : le point d\'arrivée n\'est pas encore placé.')
        : 'Il manque le point de départ : place-le dans Rallyes, ou utilise le bouton.',
      timer: (S().countdown ? `Compte à rebours de ${S().countdown} s` : 'Départ à la prochaine minute pleine') + ', arrivée ' + (st.finish ? 'au GPS.' : 'au bouton.')
    }[mode];
    return `<h1>${esc(st.name)}</h1><p>${esc(rally().name)}${st.km ? `, ${String(st.km).replace('.', ',')} km` : ''}</p>
      <div class="board"><span>Temps à battre</span><span>${ref ? esc(ref.pilot) : ''}</span><b>${ref ? fmt(ref.ms) : '-:--.---'}</b><span>${refName[S().ref]}</span><span>${st.runs.length} passage${st.runs.length > 1 ? 's' : ''}</span></div>
      <button id="gpsbar" data-act="gps"></button>
      ${pickers()}
      <h2>Déclenchement</h2>${seg('mode', [['bouton', 'Bouton'], ['gps', 'GPS'], ['timer', 'Timer']], mode)}<p>${hint}</p>
      ${mode === 'timer' ? seg('countdown', [['5', '5 s'], ['10', '10 s'], ['30', '30 s'], ['0', 'Minute pleine']], String(S().countdown)) : ''}
      <h2>Au volant</h2>${seg('pilot', S().pilots.map(p => [p, p]), S().pilot)}
      <h2>Comparer avec</h2>${seg('ref', [['moi', 'Mon meilleur'], ['equipage', 'Équipage'], ['dernier', 'Dernier']], S().ref)}
      <button class="red big" data-act="race">Mode course</button>
      <button style="width:100%;margin-top:10px;height:60px;font-size:22px" data-act="recostart">Reco et prise de notes</button>
      ${st.demo ? '<p>Ceci est une démo avec une voiture virtuelle : ton GPS n\'est pas utilisé. Pour rouler en vrai, fais une reco.</p>' : ''}`;
  },
  notes() {
    const st = stage(), n = st?.notes ?? [];
    if (!st) return '<h1>Notes</h1><p>Fais une reco pour créer ta première spéciale.</p><button class="red big" data-act="recostart">Reco et prise de notes</button>';
    return `<h1>Notes</h1><p>${n.filter(x => !x.cp).length} notes, ${n.filter(x => x.cp).length} checkpoints</p>${pickers()}
      <button class="red big" data-act="recostart">Nouvelle reco</button>
      <div class="acts" style="margin-top:8px"><button data-act="follow">Suivre et compléter en roulant</button></div>
      <ul class="list" style="margin-top:20px">${n.map((x, i) => `<li><button data-act="note" data-v="${i}"><strong class="${x.cp ? 'cp' : ''}">${esc(x.text)}</strong><em>${x.m} m</em></button></li>`).join('') || '<li><p>Aucune note sur cette spéciale.</p></li>'}</ul>
      <div class="acts"><button data-act="addnote">Ajouter à la main</button><button data-act="readall" ${n.length ? '' : 'disabled'}>Écouter</button></div>
      <h2>Lecture à voix haute</h2>${toggle('voice', 'Lire les notes en mode course', S().voice)}
      <p>Annoncer la note en avance de</p>${seg('lead', [['3', '3 s'], ['4', '4 s'], ['6', '6 s'], ['8', '8 s']], String(S().lead))}`;
  },
  temps() {
    const st = stage();
    if (!st) return '<h1>Temps</h1><p>Aucune spéciale pour l\'instant.</p>';
    const b = best(st.runs), chrono = [...st.runs].sort((x, y) => x.at < y.at ? -1 : 1);
    return `<h1>Temps</h1>${pickers()}${b ? `<svg id="chart" role="img" aria-label="Évolution des temps passage après passage"></svg>
      <ul class="list">${runItems([...chrono].reverse(), b)}</ul>
      <div class="acts"><button class="red" data-act="analyse">Analyser et progresser</button><button data-act="export">Exporter le rallye (CSV)</button></div>` : '<p>Pas encore de passage sur cette spéciale.</p>'}`;
  },
  rallyes() {
    const years = [...new Set(db.rallies.map(r => r.date.slice(0, 4)))].sort().reverse();
    return `<h1>Rallyes</h1>${years.map(y => `<h2>Saison ${y}</h2>${db.rallies.filter(r => r.date.startsWith(y)).sort((a, b) => a.date < b.date ? 1 : -1).map(r => `
      <ul class="list"><li><button data-act="rally" data-v="${r.id}"><strong>${esc(r.name)}</strong><small>${day(r.date)}</small><em>Modifier</em></button></li>
      ${r.stages.map(s => `<li><button data-act="stage" data-v="${s.id}"><strong>${esc(s.name)}</strong><small>${[s.km ? String(s.km).replace('.', ',') + ' km' : '', s.start ? 'départ GPS' : '', s.finish ? 'arrivée GPS' : '', s.notes?.length ? s.notes.length + ' notes' : ''].filter(Boolean).join(', ') || 'points GPS à placer'}</small><em>${s.runs.length ? fmt(best(s.runs).ms) : ''}</em></button></li>`).join('')}</ul>
      <div class="row" style="margin:8px 0 20px"><button data-act="reco" data-v="${r.id}">Reco d'une spéciale</button><button class="ghost" data-act="newstage" data-v="${r.id}">Ajouter à la main</button></div>`).join('')}`).join('')}
      <button class="red big" data-act="newrally">Nouveau rallye</button>
      ${db.rallies.some(r => r.stages.some(s => s.demo)) ? '' : '<div class="acts"><button class="ghost" data-act="demo">Remettre le rallye démo</button></div>'}`;
  },
  reglages() {
    const { ftp, sp, pilots } = S();
    return `<h1>Réglages</h1><h2>Équipage</h2>${field('p0', 'Pilote', pilots[0])}${field('p1', 'Copilote', pilots[1])}
      ${Host.native ? `<h2>Version 2.${build}</h2><button style="width:100%" data-act="checkupdate">Rechercher une mise à jour</button>` : ''}
      <h2>Bouton Bluetooth</h2><p>Associe une télécommande photo Bluetooth dans les réglages du téléphone. En mode course, son bouton lance et arrête le chrono, comme les touches volume.</p>
      ${Host.native ? '' : '<div class="note">Version web : l\'envoi vers un serveur et les touches volume ne fonctionnent que dans l\'appli Android.</div>'}
      <h2>Serveur FTP</h2>${toggle('ftpon', 'Envoyer chaque passage', ftp.on)}
      <div ${ftp.on ? '' : 'hidden'}>${field('ftphost', 'Serveur', ftp.host, 'autocapitalize="off" placeholder="ftp.exemple.fr"')}${field('ftpport', 'Port', ftp.port, 'inputmode="numeric"')}${field('ftpuser', 'Utilisateur', ftp.user, 'autocapitalize="off"')}
      ${field('ftppass', 'Mot de passe', '', 'type="password" placeholder="Laisser vide pour garder l\'actuel"')}${field('ftpfolder', 'Dossier', ftp.folder, 'autocapitalize="off"')}${toggle('ftptls', 'Connexion chiffrée (FTPS)', ftp.tls)}
      <div class="acts"><button data-act="testftp">Tester l'envoi</button></div></div>
      <h2>SharePoint</h2>${toggle('spon', 'Envoyer chaque passage', sp.on)}
      <div ${sp.on ? '' : 'hidden'}>${field('spsite', 'Adresse du site', sp.site, 'autocapitalize="off" placeholder="https://club.sharepoint.com/sites/rallye"')}${field('sptenant', 'ID du locataire (tenant)', sp.tenant, 'autocapitalize="off"')}${field('spclient', 'ID de l\'application (client)', sp.client, 'autocapitalize="off"')}${field('spfolder', 'Dossier', sp.folder)}
      <div class="acts"><button data-act="spsign">Se connecter</button><button data-act="testsp">Tester l'envoi</button></div></div>`;
  }
};

function show(t = tab) {
  const keep = t === tab ? $('page').scrollTop : 0;
  tab = t;
  $('page').innerHTML = pages[t]();
  $('page').scrollTop = keep;
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if ($('chart')) drawChart();
  gpsBar();
}

function drawChart() {
  const svg = $('chart'), w = svg.clientWidth, h = 210, runs = [...stage().runs].sort((a, b) => a.at < b.at ? -1 : 1).slice(-10);
  const lo = Math.min(...runs.map(r => r.ms)), hi = Math.max(...runs.map(r => r.ms)), span = Math.max(hi - lo, 500);
  const step = w / runs.length, x = i => step * (i + .5), y = ms => 40 + (ms - lo) / span * (h - 90);
  const y2 = ms => h - 28 - (y(ms) - 40) - 12;       // plus haut = plus lent, comme une montre qui descend
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `<polyline fill="none" stroke="#6c6a66" stroke-width="2" points="${runs.map((r, i) => `${x(i)},${y2(r.ms)}`).join(' ')}"/>` + runs.map((r, i) =>
    `<circle cx="${x(i)}" cy="${y2(r.ms)}" r="${r.ms === lo ? 9 : 6}" fill="${r.ms === lo ? '#4ccb6b' : '#e2231a'}"/>
     ${step > 62 || r.ms === lo ? `<text class="v" x="${x(i)}" y="${y2(r.ms) - 15}" text-anchor="middle">${fmt(r.ms, 1)}</text>` : ''}<text x="${x(i)}" y="${h - 4}" text-anchor="middle">${stage().runs.length - runs.length + i + 1}</text>`).join('');
}

/* ───────── Fiches ───────── */
const coord = p => p ? `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}` : '';
function parseCoord(t) {
  const m = t.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = +m[1].replace(',', '.'), lon = +m[2].replace(',', '.');
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

function editRally(r) {
  const isNew = !r; r ??= { id: uid(), name: '', date: today(), stages: [] };
  dialog(`<h1>${isNew ? 'Nouveau rallye' : 'Rallye'}</h1>${field('rname', 'Nom', r.name)}${field('rdate', 'Date', r.date, 'type="date"')}`, [
    ...(isNew ? [] : [{ t: 'Supprimer', cls: 'danger', f: () => { ask('Supprimer ce rallye ?', `${r.name} et tous ses temps seront effacés.`, 'Supprimer', () => {
      r.stages.forEach(dropStage); db.rallies = db.rallies.filter(x => x !== r); save(); show(); }); return false; } }]),
    { t: 'Annuler' },
    { t: 'Enregistrer', cls: 'red', f: () => {
      const n = $('rname').value.trim(); if (!n) { toast('Donne un nom au rallye'); return false; }
      r.name = n; r.date = $('rdate').value || r.date;
      if (isNew) { db.rallies.push(r); S().rally = r.id; S().stage = null; }
      save(); show(); } }]);
}

function editStage(r, st) {
  const isNew = !st; st ??= { id: uid(), name: `ES${r.stages.length + 1}`, km: 0, radius: 30, runs: [] };
  if (!st.demo) startGps();
  dialog(`<h1>${isNew ? 'Nouvelle spéciale' : 'Spéciale'}</h1>${isNew ? '' : `<div class="row"><button type="button" id="sbook">Notes (${st.notes?.length ?? 0})</button><button type="button" id="sreco">${st.route ? 'Revoir en roulant' : 'Reco GPS'}</button></div>`}${field('sname', 'Nom', st.name)}${field('skm', 'Longueur (km)', st.km ? String(st.km).replace('.', ',') : '', 'inputmode="decimal"')}
    <label>Départ (latitude, longitude)<input id="sstart" value="${coord(st.start)}" placeholder="48.123456, 7.123456"></label><button type="button" id="capstart" style="width:100%;margin-top:6px">Le départ est ici</button>
    <label>Arrivée (latitude, longitude)<input id="sfinish" value="${coord(st.finish)}" placeholder="48.123456, 7.123456"></label><button type="button" id="capfinish" style="width:100%;margin-top:6px">L'arrivée est ici</button>
    <p id="capinfo">${st.demo ? 'Points de la spéciale démo.' : gpsText || 'Recherche du GPS…'}</p>
    <label>Largeur de détection autour du point<select id="sradius">${[15, 20, 30, 50, 80].map(v => `<option value="${v}" ${v === st.radius ? 'selected' : ''}>${v} m</option>`).join('')}</select></label>`, [
    ...(isNew ? [] : [{ t: 'Supprimer', cls: 'danger', f: () => { ask('Supprimer cette spéciale ?', `${st.name} et ses ${st.runs.length} temps seront effacés.`, 'Supprimer', () => {
      dropStage(st); r.stages = r.stages.filter(x => x !== st); save(); show(); }); return false; } }]),
    { t: 'Annuler', f: stopGps },
    { t: 'Enregistrer', cls: 'red', f: () => {
      const n = $('sname').value.trim(), pts = {};
      if (!n) { toast('Donne un nom à la spéciale'); return false; }
      for (const k of ['start', 'finish']) { const v = $('s' + k).value; pts[k] = parseCoord(v); if (v.trim() && !pts[k]) { toast('Coordonnées illisibles : 48.123456, 7.123456'); return false; } }
      Object.assign(st, pts, { name: n, km: parseFloat($('skm').value.replace(',', '.')) || 0, radius: +$('sradius').value });
      if (isNew) r.stages.push(st);
      S().rally = r.id; S().stage = st.id; stopGps(); save(); show(); } }]);
  if (!isNew) { $('sbook').onclick = () => { $('dlg').close(); editNotes(st); }; $('sreco').onclick = () => { $('dlg').close(); startReco(r, st); }; }
  for (const k of ['start', 'finish']) $('cap' + k).onclick = () => {
    if (!lastFix || Date.now() - lastFix.seen > 4000) return toast('Pas encore de position GPS');
    if (lastFix.acc > 25) return toast(`Précision insuffisante (±${Math.round(lastFix.acc)} m), attends un peu`);
    $('s' + k).value = coord(lastFix); toast(`Point enregistré à ±${Math.round(lastFix.acc)} m`);
  };
}

function editRun(st, run) {
  dialog(`<h1>${fmt(run.ms)}</h1><p>${when(run.at)}. Départ ${esc(run.startBy)}, arrivée ${esc(run.stopBy)}.</p>
    <p>${run.max} km/h max${run.metres ? `, ${Math.round(run.metres / run.ms * 3600)} km/h de moyenne sur ${(run.metres / 1000).toFixed(2).replace('.', ',')} km` : ''}</p>
    <label>Au volant<select id="rpilot">${[...new Set([...S().pilots, run.pilot])].map(p => `<option ${p === run.pilot ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    <label>Route<select id="rcond">${['', 'Sec', 'Humide', 'Mouillé', 'Gras', 'Neige ou verglas'].map(c => `<option ${c === (run.cond ?? '') ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    ${field('rtyres', 'Pneus et pressions', run.tyres, 'placeholder="Tendre, 1,9 / 1,8"')}
    <label>Ressenti, réglages à essayer<textarea id="rmemo">${esc(run.memo ?? '')}</textarea></label>`, [
    { t: 'Supprimer', cls: 'danger', f: () => { ask('Supprimer ce temps ?', `${fmt(run.ms)}, ${run.pilot}`, 'Supprimer', () => { dropRuns([run]); st.runs = st.runs.filter(x => x !== run); save(); show(); }); return false; } },
    { t: 'Analyser', f: () => { keepRun(); openAnalysis(run); } }, { t: 'Enregistrer', cls: 'red', f: () => { keepRun(); show(); } }]);
  function keepRun() { Object.assign(run, { pilot: $('rpilot').value, cond: $('rcond').value, tyres: $('rtyres').value.trim(), memo: $('rmemo').value.trim() }); run.ftp = run.sp = false; save(); }
}

/* ───────── Analyse : où gagner du temps ───────── */
const roadOf = async (st, tr) => { const r = await route(st); return r?.length > 5 ? r : roadFrom(tr); };
/** Temps de la référence à chaque checkpoint, pour l'annoncer en course. */
async function splitTimes(ref, tr, st, road) {
  const cps = (st.notes ?? []).filter(n => n.cp); if (!ref || !cps.length || tr.length < 5 || !road) return {};
  const e = new Engine(() => 0); e.on = {}; Object.assign(e, { stage: st, route: road, mode: 'bouton', last: null });
  e.offset = 0; e.begin(0, 0, ''); let p = null;
  for (const [t, lat, lon, v] of tr) { const f = { t, lat, lon, v: v / 3.6 }; e.point(f, p); p = f; }
  return Object.fromEntries(e.splits.map(s => [s.m, s.ms]));
}
async function openAnalysis(run, other) {
  const st = stage(), b = best(st.runs); run ??= latest(st.runs);
  other ??= run === b ? st.runs.filter(r => r !== run).reduce((x, y) => !x || y.ms < x.ms ? y : x, null) : b;
  if (!other) return toast('Il faut au moins deux passages');
  const load = async r => ({ ms: r.ms, trace: await trace(r) }), all = await Promise.all([...st.runs].sort((x, y) => x.ms - y.ms).slice(0, 15).map(load));
  const A = await load(run), B = await load(other), road = await roadOf(st, B.trace), usable = r => r.trace.length > 5;
  const a = usable(A) && usable(B) ? analyse(A, B, all.filter(usable), road, st.notes ?? []) : null;
  tab = 'temps'; show();
  const opts = sel => [...st.runs].sort((x, y) => x.at < y.at ? 1 : -1).map(r => `<option value="${r.id}" ${r === sel ? 'selected' : ''}>${fmt(r.ms, 2)} ${esc(r.pilot)}, ${when(r.at)}</option>`).join('');
  const place = z => z.text ? `${esc(z.text)}, à ${z.m} m` : `De ${z.m} à ${Math.round(z.end)} m`;
  const zone = z => `<li><button><strong>${place(z)}</strong><small>${z.slow} km/h au plus lent, contre ${z.refSlow}</small><em class="${z.loss > 0 ? 'down' : 'up'}">${fmtDelta(z.loss)}</em></button></li>`;
  const lost = a?.zones.filter(z => z.loss >= 200).sort((x, y) => y.loss - x.loss).slice(0, 4) ?? [], won = a?.zones.filter(z => z.loss <= -200).sort((x, y) => x.loss - y.loss).slice(0, 3) ?? [];
  $('page').innerHTML = `<button data-act="goto" data-v="temps" class="ghost">Retour</button><h1 style="margin-top:14px">Analyse</h1>
    <label>Passage<select id="an1">${opts(run)}</select></label><label>Comparé à<select id="an2">${opts(other)}</select></label>
    ${!a ? '<p class="note">Pas de trace GPS sur l\'un des deux passages : seul le temps total est comparable.</p>' : `
    <div class="board"><span>Temps idéal</span><span></span><b>${fmt(a.ideal)}</b><span>meilleurs secteurs réunis</span><span>${fmtDelta(a.ideal - b.ms, 2)} sur ton record</span></div>
    <h2>Où tu perds du temps</h2><ul class="list">${lost.map(zone).join('') || '<li><p>Aucune perte de plus de 0,2 s.</p></li>'}</ul>
    ${won.length ? `<h2>Où tu en gagnes</h2><ul class="list">${won.map(zone).join('')}</ul>` : ''}
    <h2>Écart le long de la spéciale</h2><svg class="plot" id="pdelta" role="img" aria-label="Écart en secondes selon la distance"></svg>
    <h2>Vitesse</h2><p><span style="color:var(--ink)">Ce passage</span>, <span style="color:var(--amber)">référence</span></p><svg class="plot" id="pspeed" role="img" aria-label="Vitesse des deux passages selon la distance"></svg>
    <h2>Secteurs</h2><table><tr><th>Jusqu'à</th><th>Passage</th><th>Écart</th><th>Meilleur</th></tr>${a.a.map((t, i) => `<tr><td>${i < a.cuts.length ? Math.round(a.cuts[i]) + ' m' : 'arrivée'}</td><td>${fmt(t, 1)}</td><td class="${t > a.b[i] ? 'down' : 'up'}">${fmtDelta(t - a.b[i])}</td><td>${fmt(a.bestOf[i], 1)}</td></tr>`).join('')}</table>
    <p>${a.auto ? 'Secteurs découpés en quatre. Pose des checkpoints pour choisir les tiens.' : 'Secteurs découpés à tes checkpoints.'} Avec le GPS d'un téléphone, un écart de moins de 0,2 s n'est pas significatif.</p>`}`;
  $('page').scrollTop = 0;
  $('an1').onchange = $('an2').onchange = () => { const f = id => st.runs.find(r => r.id === $(id).value); openAnalysis(f('an1'), f('an2')); };
  if (a) plots(a, (st.notes ?? []).filter(n => n.cp));
}
function plots(a, cps) {
  const draw = (id, lines, fmtY) => {
    const svg = $(id), w = svg.clientWidth, h = 170, all = lines.flatMap(l => l.y), lo = Math.min(...all), hi = Math.max(...all), k = hi - lo || 1;
    const X = m => 44 + m / a.len * (w - 52), Y = v => 12 + (hi - v) / k * (h - 40);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = cps.map(c => `<line x1="${X(c.m)}" x2="${X(c.m)}" y1="12" y2="${h - 28}" stroke="#4ccb6b" stroke-dasharray="3 4"/><text x="${X(c.m)}" y="${h - 4}" text-anchor="middle">${esc(c.text)}</text>`).join('')
      + (lo <= 0 && hi >= 0 ? `<line x1="44" x2="${w - 8}" y1="${Y(0)}" y2="${Y(0)}" stroke="#48484d"/>` : '')
      + lines.map(l => `<polyline fill="none" stroke="${l.c}" stroke-width="2.5" points="${l.y.map((v, i) => `${X(a.A[i].m).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`).join('')
      + `<text x="0" y="18">${fmtY(hi)}</text><text x="0" y="${h - 28}">${fmtY(lo)}</text>`;
  };
  draw('pdelta', [{ c: '#ff5a4d', y: a.A.map((p, i) => p.t - a.B[i].t) }], v => fmtDelta(v));
  draw('pspeed', [{ c: '#ffb547', y: a.B.map(p => p.v) }, { c: '#f4f2ef', y: a.A.map(p => p.v) }], v => Math.round(v));
}

/* ───────── GPS ───────── */
let gpsKeep = false;      // GPS laissé allumé par le bouton de l'écran Course
const GPS_ERR = { 'gps-refuse': ['Position non autorisée', 'Android bloque la position pour MrallyeTimer. Ouvre les réglages, puis Autorisations > Position > Autoriser si l\'appli est active, avec la position exacte.'],
  'gps-eteint': ['Localisation désactivée', 'La localisation du téléphone est éteinte. Active-la, puis reviens dans l\'appli.'] };
function startGps() {
  lastFix = null; gpsText = 'Recherche du GPS…'; gpsBar();
  Host.gps(true).catch(e => {
    const [title, help] = GPS_ERR[e.message] ?? [e.message];
    Host.on.gpsError({ message: title });
    if (help) dialog(`<h1>${title}</h1><p>${help}</p>`, [{ t: 'Fermer' }, { t: 'Ouvrir les réglages', cls: 'red', f: () => { Host.gpsSettings(); } }]);
  });
}
function stopGps() { if (gpsKeep && !engine && !reco) return; Host.gps(false).catch(() => {}); if (!gpsKeep) gpsBar(); }
/** Bandeau d'état du GPS sur l'écran Course. */
function gpsBar() {
  const b = $('gpsbar'); if (!b) return;
  const live = gpsKeep && lastFix && Date.now() - lastFix.seen < 4000;
  const html = !gpsKeep ? '<strong>GPS éteint</strong><em>Activer</em>'
    : live ? `<strong>GPS actif, ±${Math.round(lastFix.acc)} m</strong><em>${Math.round(lastFix.v * 3.6)} km/h</em>`
    : `<strong>${lastFix ? 'Signal GPS perdu' : esc(gpsText)}</strong><em>Éteindre</em>`;
  if (b.dataset.h !== html) { b.innerHTML = b.dataset.h = html; b.className = live ? 'ok' : ''; }
}
setInterval(gpsBar, 1000);
// Au retour des réglages Android, on réessaie tout seul.
document.addEventListener('visibilitychange', () => { if (!document.hidden && (gpsKeep || reco && !reco.car) && !(lastFix && Date.now() - lastFix.seen < 5000)) { if ($('dlg').open && /éteinte|bloque/.test($('dlg').textContent)) $('dlg').close(); startGps(); } });
Host.on.gpsError = m => { gpsText = m.message; gpsBar(); if ($('capinfo')) $('capinfo').textContent = m.message; if (engine) $('hudgps').textContent = m.message; if (reco) $('rgps').textContent = m.message; };
Host.on.fix = m => {
  const f = { t: m.t, lat: m.lat, lon: m.lon, v: m.v, acc: m.acc ?? 10 };
  if (f.v == null || f.v < 0) f.v = lastFix && f.t > lastFix.t ? dist(lastFix, f) / (f.t - lastFix.t) * 1000 : 0;
  lastFix = { ...f, seen: Date.now() };
  gpsText = `Position reçue, précise à ±${Math.round(f.acc)} m`;
  gpsBar();
  if ($('capinfo')) $('capinfo').textContent = gpsText;
  if (engine && !stage().demo) engine.fix(f);
  if (reco && !reco.car) recoFix(f);
};

/* ───────── Mode course ───────── */
let engine = null, car = null, carTimer = null, frame = 0, beeped = null, wake = null;

async function race() {
  const st = stage(), ref = reference(st), refTrace = await trace(ref), road = await route(st);
  noteAt = 0; $('hudview').hidden = $('hudvoice').hidden = !st.notes?.length; setView(S().view); setVoice(S().voice); said = new Set();
  const refAt = await splitTimes(ref, refTrace, st, road);
  const e = engine = new Engine(() => performance.now(), {
    start: () => Host.beep(500).catch(() => {}),
    falseStart: () => { said = new Set(); toast('Faux départ annulé, prêt'); },
    split: (c, ms) => { const r = refAt[c.m]; toast(`${c.text} : ${fmt(ms, 1)}${r ? `, ${fmtDelta(ms - r)}` : ''}`); if (S().voice && r) Host.say(`${c.text}, ${(Math.abs(ms - r) / 1000).toFixed(1).replace('.', ',')} ${ms < r ? 'd\'avance' : 'de retard'}`).catch(() => {}); },
    finish: async (run, tr) => {
      run.pilot = S().pilot; if (e.splits.length) run.splits = e.splits; st.runs.push(run);
      await Host.set('trace-' + run.id, JSON.stringify(tr)); await save();
      if (!st.demo) sync();
    }
  });
  e.prepare(st, S().mode, ref, refTrace, road);
  $('hudstage').textContent = `${st.name}, passage ${st.runs.length + 1}`;
  $('hudrefs').innerHTML = [['Mon meilleur', best(st.runs, S().pilot)], ['Dernier', latest(st.runs)], ...S().pilots.filter(p => p !== S().pilot).map(p => [p, best(st.runs, p)])]
    .map(([n, r]) => `<div><dt>${esc(n)}</dt><dd>${r ? fmt(r.ms, 2) : '-'}</dd></div>`).join('');
  $('hud').hidden = false;
  if (st.demo) {
    car = new Sim(); let t = performance.now();
    carTimer = setInterval(() => { const n = performance.now(), p = car.step((n - t) / 1000); t = n; e.fix({ t: n, ...p, acc: 4 }); }, 1000);
  } else startGps();
  Host.race(true)?.catch?.(() => {});
  try { wake = await navigator.wakeLock?.request('screen'); } catch { }
  cancelAnimationFrame(frame); draw();
}
function leave() {
  clearInterval(carTimer); cancelAnimationFrame(frame); wake?.release().catch(() => {}); wake = null;
  if (car) car = null; else stopGps();
  engine = null; $('hud').hidden = true; Host.race(false)?.catch?.(() => {}); show('course');
}
function askLeave() {
  if (engine?.state === 'course') ask('Quitter le mode course ?', 'Le passage en cours ne sera pas enregistré.', 'Quitter', leave); else leave();
}
function press() {
  if (!engine) return;
  if (engine.state === 'arrive') { const again = car !== null || !stage().demo; clearInterval(carTimer); if (!stage().demo) stopGps(); car = null; if (again) race(); return; }
  const ms = S().countdown ? S().countdown * 1000 : 60000 - Date.now() % 60000;
  beeped = null; engine.press(ms);
}
const text = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; };
function draw() {
  const e = engine; if (!e) return;
  e.tick();
  const s = e.state, t = s === 'rebours' ? e.countdown + 99 : e.elapsed, f = fmt(t, s === 'arrive' ? 3 : 1), dot = f.indexOf('.');
  text('hmain', f.slice(0, dot)); text('hfrac', f.slice(dot));
  if (s === 'rebours') { const n = Math.ceil(e.countdown / 1000); if (n <= 5 && n > 0 && n !== beeped) { beeped = n; Host.beep(120).catch(() => {}); } }
  let cls = '', html;
  if ((s === 'course' || s === 'arrive') && e.delta !== null) {
    cls = Math.abs(e.delta) < 50 ? '' : e.delta < 0 ? 'up' : 'down';
    html = `${fmtDelta(e.delta, s === 'arrive' ? 2 : 1)}<small>${s === 'arrive' ? (e.delta < 0 ? 'Temps battu' : 'sur') + ' ' : 'sur '}${esc(s === 'arrive' && e.delta < 0 ? '' : refName[S().ref])}</small>`;
  } else {
    cls = 'txt';
    html = { pret: 'Prêt', rebours: 'Départ imminent', arrive: 'Premier temps', course: e.ref ? 'En course' : 'Premier passage',
      gps: e.starter?.stopped != null ? 'Prêt : le chrono part<br>quand tu démarres' : e.starter?.inZone ? 'Sur la ligne' : 'Va au point de départ' }[s];
  }
  if ($('huddelta').className !== cls) $('huddelta').className = cls;
  if ($('huddelta').dataset.h !== html) { $('huddelta').innerHTML = html; $('huddelta').dataset.h = html; }
  if (S().voice && s === 'course' && e.here !== null) speakNotes(stage().notes, e.here, e.kmh / 3.6);
  if ($('hud').className === 'notes') drawNotes(e);
  text('hkmh', String(Math.round(e.kmh))); text('hmax', e.max ? `max ${Math.round(e.max)}` : '');
  const live = car || (lastFix && Date.now() - lastFix.seen < 3500);
  text('hudgps', car ? 'Voiture virtuelle' : live ? `GPS ±${Math.round(lastFix.acc)} m` : gpsText.startsWith('Position') ? 'GPS perdu' : gpsText);
  $('hudgps').className = live ? 'ok' : '';
  text('hudgo', { pret: 'Départ', gps: 'Départ', rebours: 'Annuler', course: 'Stop', arrive: 'Suivant' }[s]);
  frame = requestAnimationFrame(draw);
}
/* Vue copilote : les notes défilent avec la position ; sans GPS, on touche l'écran pour avancer. */
let noteAt = 0;
function setView(v) { S().view = v; const n = v === 'notes' && !!stage().notes?.length; $('hud').className = n ? 'notes' : ''; $('hudview').textContent = n ? 'Chrono' : 'Notes'; }
function drawNotes(e) {
  const notes = stage().notes.filter(n => !n.cp), m = e.state === 'course' ? e.here : null;
  if (m !== null) { const i = notes.findIndex(n => n.m > m - 5); noteAt = i < 0 ? notes.length : i; } else if (e.state !== 'course') noteAt = 0;
  const next = notes.slice(noteAt, noteAt + 4), d = m !== null && next[0] ? Math.max(0, Math.round((next[0].m - m) / 10) * 10) : null;
  const html = (d !== null ? `<small>${d} m</small>` : '<small>&nbsp;</small>') + (next.map(n => `<p>${esc(n.text)}</p>`).join('') || '<p>Fin des notes</p>');
  if ($('hudnotes').dataset.h !== html) { $('hudnotes').innerHTML = html; $('hudnotes').dataset.h = html; }
}
/* Lecture à voix haute : chaque note est dite « lead » secondes avant d'y arriver, une seule fois. */
let said = new Set();
function setVoice(v) { S().voice = v; $('hudvoice').className = v ? 'on' : ''; }
function speakNotes(notes, m, v) {
  const ahead = m + Math.max(25, v * S().lead), due = (notes ?? []).filter(n => !n.cp && !said.has(n) && n.m <= ahead);
  if (!due.length) return;
  due.forEach(n => said.add(n));
  const fresh = due.filter(n => n.m > m - 10); if (fresh.length) Host.say(fresh.map(n => toSpeech(n.text)).join(', ')).catch(() => {});
}
$('hudvoice').onclick = () => { setVoice(!S().voice); save(); if (S().voice) Host.say('Lecture activée').catch(() => {}); };
$('hudview').onclick = () => { setView($('hud').className ? 'chrono' : 'notes'); save(); };
$('hudnotes').onclick = () => { if (engine?.state === 'course' && engine.here === null) noteAt = Math.min(noteAt + 1, stage().notes.filter(n => !n.cp).length); };

/* ───────── Reconnaissance et carnet de notes ───────── */
let reco = null;
const KEYS = [['G', 'g h'], ['D', 'd h'], ...'123456'.split('').map(n => [n, '']), ...['épingle', 'équerre', 'long', 'serre', 'ouvre', 'corde', 'pas corde', 'sur', 'dans', 'bosse', 'freine', 'danger'].map(t => [t, 'w']), ...['+', '−', '50', '100', '150', '200'].map(t => [t, ''])];
$('rkeys').innerHTML = KEYS.map(([t, c]) => `<button class="${c}" data-k="${t}">${t}</button>`).join('');

/** Reco réelle : toujours dans un vrai rallye, jamais dans la démo. */
function recoStart() {
  const real = db.rallies.filter(r => !r.demo).sort((a, b) => a.date < b.date ? 1 : -1);
  dialog(`<h1>Reco d'une spéciale</h1><p>Arrête-toi sur la ligne de départ. L'appli enregistre la route avec le GPS du téléphone.</p>
    ${real.length ? `<label>Rallye<select id="recrally">${real.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}<option value="">Nouveau rallye</option></select></label>` : ''}
    <div id="recnew" ${real.length ? 'hidden' : ''}>${field('recrname', 'Nom du nouveau rallye', 'Mon rallye')}</div>`, [{ t: 'Annuler' }, { t: 'Commencer', cls: 'red', f: () => {
      let r = real.find(x => x.id === $('recrally')?.value);
      if (!r) { const name = $('recrname').value.trim(); if (!name) { toast('Donne un nom au rallye'); return false; } r = { id: uid(), name, date: today(), stages: [] }; db.rallies.push(r); save(); }
      setTimeout(() => startReco(r)); } }]);
  if ($('recrally')) $('recrally').onchange = e => { $('recnew').hidden = !!e.target.value; };
}

async function startReco(r, st = null, draft = null) {
  const road = st ? await route(st) : null;
  reco = new Reco(road, st?.notes ?? []);
  Object.assign(reco, { rally: r, stage: st, mark: null, saved: 0 });
  if (draft) { reco.route = draft.route; reco.notes = draft.notes; reco.m = draft.route.at(-1)[0]; reco.on = true; }
  $('rtext').value = ''; $('rname').textContent = st?.name ?? `ES${r.stages.filter(s => !s.demo).length + 1}`;
  $('rgps').className = ''; $('rgps').textContent = 'Recherche du GPS…'; $('reco').hidden = false;
  if (r.demo) {
    reco.car = new Sim(Math.random, .5);
    let t = performance.now();
    reco.timer = setInterval(() => { const n = performance.now(), p = reco.car.step((n - t) / 1000); t = n; recoFix({ t: n, ...p, acc: 4 }); }, 1000);
  } else startGps();
  Host.awake(true)?.catch?.(() => {});
  drawReco();
}
function recoFix(f) {
  reco.fix(f);
  $('rgps').className = 'ok'; $('rgps').textContent = reco.car ? 'Voiture virtuelle' : `GPS ±${Math.round(f.acc)} m`;
  $('rm').textContent = Math.round(reco.m);
  if (reco.known) { followList(); if (S().voice) speakNotes(reco.notes, reco.m, f.v); }
  if (!reco.known && reco.on && Date.now() - reco.saved > 10000) saveDraft();
}
/** Copie de secours : si l'appli se ferme en pleine reco, on peut reprendre. */
function saveDraft() { if (reco.known || !reco.on || reco.car) return; reco.saved = Date.now(); Host.set('reco', JSON.stringify({ rally: reco.rally.id, stage: reco.stage?.id, route: reco.route, notes: reco.notes })); }
function drawReco() {
  $('rm').textContent = Math.round(reco.m);
  $('rgo').textContent = reco.known ? 'Terminer' : reco.on ? 'L\'arrivée est ici' : 'Le départ est ici';
  $('rpad').hidden = !reco.on;
  $('rlist').innerHTML = reco.notes.length ? reco.notes.map((n, i) => `<li><button data-i="${i}" class="${n.cp ? 'cp' : ''}"><span>${n.m} m</span>${esc(n.text)}</button></li>`).join('')
    : `<li><p>${reco.on ? 'Compose la note avec les touches. Sa position est prise à la première touche.' : 'Arrête-toi sur la ligne de départ, puis touche le bouton rouge.'}</p></li>`;
  const at = reco.notes.findIndex(n => n.m > reco.m); $('rlist').children[Math.max(0, (at < 0 ? reco.notes.length : at) - 1)]?.scrollIntoView({ block: 'nearest' });
}
function followList() {
  const i = reco.notes.findIndex(n => n.m > reco.m), b = [...$('rlist').querySelectorAll('button')];
  b.forEach((x, k) => x.classList.toggle('next', k === i)); b[i]?.scrollIntoView({ block: 'nearest' });
}
function quitReco() { clearInterval(reco.timer); if (!reco.car) stopGps(); reco = null; $('reco').hidden = true; Host.awake(false)?.catch?.(() => {}); show(); }
$('rkeys').onclick = e => {
  const k = e.target.dataset.k; if (!k) return;
  reco.mark ??= reco.m;
  const t = $('rtext').value; $('rtext').value = t && !(/[GD]$/.test(t) && /^[1-6]$/.test(k)) && !/^[+−]$/.test(k) ? `${t} ${k}` : t + k;
};
$('rtext').oninput = () => { reco.mark ??= reco.m; };
$('rclear').onclick = () => { $('rtext').value = ''; reco.mark = null; };
$('radd').onclick = () => {
  const t = $('rtext').value.trim(); if (!t) return toast('La note est vide');
  reco.add(t, reco.mark ?? reco.m); reco.mark = null; $('rtext').value = ''; saveDraft(); drawReco();
};
$('rcp').onclick = () => { reco.add('CP', reco.m, true); saveDraft(); drawReco(); toast('Checkpoint posé'); };
/* Dictée : la note se cale à l'endroit où tu commences à parler, puis s'ajoute toute seule. */
let listening = false;
const mic = (on, t) => { listening = on; $('rmic').className = on ? 'on' : ''; $('rmic').textContent = t ?? (on ? 'Parle…' : 'Dicter'); };
$('rmic').onclick = () => {
  if (listening) { Host.listen(false).catch(() => {}); return mic(false); }
  mic(true, 'Attends…'); reco.mark = reco.m;
  Host.listen(true).catch(e => { mic(false); toast(e.message); });
};
Host.on.speech = m => {
  if (!reco) return;
  if (m.kind === 'ready') mic(true);
  else if (m.kind === 'start') reco.mark = reco.m;
  else if (m.kind === 'partial') $('rtext').value = fromSpeech(m.text);
  else if (m.kind === 'error') { mic(false); reco.mark = null; toast(m.text); }
  else if (m.kind === 'text') {
    mic(false); const t = fromSpeech(m.text); $('rtext').value = '';
    if (!t) { reco.mark = null; return toast('Rien entendu, recommence'); }
    if (isCheckpoint(m.text)) reco.add('CP', reco.mark ?? reco.m, true); else reco.add(t, reco.mark ?? reco.m);
    reco.mark = null; saveDraft(); drawReco(); toast(`Noté : ${t}`);
  }
};
$('rlist').onclick = e => { const b = e.target.closest('button'); if (b) editNote(reco.notes, reco.notes[b.dataset.i], () => { saveDraft(); drawReco(); }); };
$('rquit').onclick = () => {
  if (reco.on && (reco.known || reco.route.length > 1)) ask('Quitter la reco ?', reco.known ? 'Les notes modifiées ne seront pas gardées.' : 'La route et les notes enregistrées seront perdues.', 'Quitter', () => { if (!reco.known && !reco.car) Host.del('reco'); quitReco(); });
  else quitReco();
};
$('rgo').onclick = () => {
  if (!reco.on) return reco.start() ? (saveDraft(), drawReco()) : toast('Pas encore de position GPS');
  if (reco.known) { reco.stage.notes = reco.notes; save(); quitReco(); return toast('Notes enregistrées'); }
  if (!reco.last) return toast('Pas encore de position GPS');
  if (reco.m < 100) return toast('Moins de 100 m parcourus');
  const end = reco.last, m = reco.m;      // la voiture peut continuer pendant la saisie du nom
  dialog(`<h1>Spéciale enregistrée</h1><p>${(m / 1000).toFixed(2).replace('.', ',')} km, ${reco.notes.length} note${reco.notes.length > 1 ? 's' : ''}</p>${field('recname', 'Nom', $('rname').textContent)}`, [
    { t: 'Continuer la reco' },
    { t: 'Enregistrer', cls: 'red', f: async () => {
      const name = $('recname').value.trim(); if (!name) { toast('Donne un nom à la spéciale'); return false; }
      const road = reco.route.filter(p => p[0] <= m); road.push([+(m + .1).toFixed(1), end.lat, end.lon]);
      const st = reco.stage ?? { id: uid(), radius: 30, runs: [], ...(reco.car ? { demo: true } : {}) };
      Object.assign(st, { name, km: +(m / 1000).toFixed(2), start: { lat: road[0][1], lon: road[0][2] }, finish: { lat: end.lat, lon: end.lon }, notes: reco.notes.filter(n => n.m <= m), route: true });
      if (!reco.stage) reco.rally.stages.push(st);
      S().rally = reco.rally.id; S().stage = st.id; S().mode = 'gps';
      await Host.set('route-' + st.id, JSON.stringify(road)); await save(); if (!reco.car) Host.del('reco');
      quitReco(); show('course'); toast('Prête à être chronométrée');
    } }]);
};
async function resumeReco() {
  let d; try { d = JSON.parse(await Host.get('reco')); } catch { }
  const r = d && db.rallies.find(x => x.id === d.rally);
  if (r) dialog(`<h1>Reprendre la reco ?</h1><p>${esc(r.name)} : ${Math.round(d.route.at(-1)[0])} m et ${d.notes.length} notes enregistrés.</p>`, [
    { t: 'Abandonner', cls: 'danger', f: () => Host.del('reco') }, { t: 'Reprendre', cls: 'red', f: () => startReco(r, r.stages.find(s => s.id === d.stage) ?? null, d) }]);
}

function editNote(list, n, done) {
  const isNew = !n;
  dialog(`<h1>${isNew ? 'Nouvelle note' : 'Note'}</h1>${field('ntext', 'Note', n?.text, 'autocomplete="off"')}${field('nm', 'Position (m depuis le départ)', n?.m, 'inputmode="numeric"')}`, [
    ...(isNew ? [] : [{ t: 'Supprimer', cls: 'danger', f: () => { list.splice(list.indexOf(n), 1); setTimeout(done); } }]), { t: 'Annuler', f: () => { setTimeout(done); } },
    { t: 'Enregistrer', cls: 'red', f: () => {
      const text = $('ntext').value.trim(), m = parseInt($('nm').value);
      if (!text || !(m >= 0)) { toast('Il faut un texte et une position'); return false; }
      if (isNew) list.push({ text, m }); else Object.assign(n, { text, m });
      list.sort((a, b) => a.m - b.m); setTimeout(done); } }]);
}
function editNotes(st) {
  st.notes ??= [];
  dialog(`<h1>Notes, ${esc(st.name)}</h1><ul class="list" id="notelist">${st.notes.map((n, i) => `<li><button data-i="${i}"><strong>${esc(n.text)}</strong><em>${n.m} m</em></button></li>`).join('') || '<li><p>Aucune note pour l\'instant.</p></li>'}</ul>`, [
    { t: 'Ajouter', f: () => { editNote(st.notes, null, () => { save(); editNotes(st); }); return false; } }, { t: 'Fermer', cls: 'red', f: () => { save(); show(); } }]);
  $('notelist').onclick = e => { const b = e.target.closest('button'); if (b) editNote(st.notes, st.notes[b.dataset.i], () => { save(); editNotes(st); }); };
}

Host.on.button = press;
Host.on.back = () => { if ($('dlg').open) $('dlg').close(); else if (engine) askLeave(); else if (reco) $('rquit').click(); else if (tab !== 'course') show('course'); };

/* ───────── Export et envoi ───────── */
function csv(r) {
  const q = v => '"' + String(v).replace(/"/g, '""') + '"', n = (v, d) => v.toFixed(d).replace('.', ',');
  const rows = r.stages.flatMap(s => { const b = best(s.runs); return [...s.runs].sort((a, c) => a.at < c.at ? -1 : 1).map((x, i) =>
    [q(r.name), q(s.name), i + 1, q(new Date(x.at).toLocaleString('fr-FR')), q(x.pilot), fmt(x.ms).replace('.', ','), n(x.ms / 1000, 3), n((x.ms - b.ms) / 1000, 3), x.max, x.metres ? Math.round(x.metres / x.ms * 3600) : ''].join(';')); });
  return '\ufeff' + ['Rallye;Spéciale;Passage;Date;Pilote;Temps;Temps (s);Écart meilleur (s);V max;V moyenne', ...rows].join('\r\n') + '\r\n';
}
const safe = s => s.replace(/[\\/:*?"<>|#%\x00-\x1f]/g, '_').replace(/^[ .]+|[ .]+$/g, '') || 'sans_nom';
let syncing = false;
/** Envoie tout ce qui ne l'a pas encore été. Sans réseau, on réessaie plus tard : rien n'est perdu. */
async function sync() {
  if (!Host.native || syncing) return;
  syncing = true;
  try {
    for (const target of ['ftp', 'sp']) {
      if (!S()[target].on) continue;
      for (const r of db.rallies) for (const s of r.stages) for (const run of s.runs) {
        if (s.demo || run[target]) continue;
        const dir = `${r.date.slice(0, 4)}/${safe(r.name)}`;
        await Host.upload(target, S()[target], [
          { folder: `${dir}/${safe(s.name)}`, name: `${run.at.replace(/\D/g, '').slice(0, 14)}_${safe(run.pilot)}.json`, text: JSON.stringify({ rallye: r.name, speciale: s.name, ...run, temps: fmt(run.ms), trace: await trace(run) }) },
          { folder: dir, name: 'temps.csv', text: csv(r) }]);
        run[target] = true; await save();
      }
    }
  } catch { /* nouvel essai dans une minute */ } finally { syncing = false; }
}
async function testUpload(target, name) {
  if (!Host.native) return toast('Disponible dans l\'appli Android');
  toast('Envoi d\'un fichier test…');
  try { await Host.upload(target, S()[target], [{ folder: '', name: 'test-mrallyetimer.txt', text: 'Connexion OK ' + new Date().toLocaleString('fr-FR') }]); toast(`${name} : envoi réussi`); }
  catch (e) { dialog(`<h1>${name} : échec</h1><p>${esc(e.message)}</p>`, [{ t: 'Fermer' }]); }
}

/* ───────── Mises à jour ───────── */
let build = '', checkedAt = -1e9;
/** À l'ouverture et au retour dans l'appli. Jamais pendant une course ou une reco. */
async function checkUpdate(manual = false) {
  if (!Host.native) return;
  let v;
  try { v = await Host.checkUpdate(); } catch { if (manual) toast('Vérification impossible, regarde ta connexion'); return; }
  const first = checkedAt < 0; checkedAt = performance.now();
  if (!v) { if ((manual || first) && !engine && !reco) toast(`Version 2.${build}, à jour`); return; }
  if (engine || reco || $('dlg').open) return;
  dialog(`<h1>Version ${esc(v)} disponible</h1><p>Tes rallyes, tes notes et tes temps sont conservés. Le téléchargement fait environ 30 Mo.</p>`, [
    { t: 'Plus tard' }, { t: 'Mettre à jour', cls: 'red', f: () => {
      dialog('<h1>Téléchargement</h1><p id="dlinfo">0 %</p>', [{ t: 'Masquer' }]);
      Host.update(v).then(() => { if ($('dlinfo')) $('dlinfo').textContent = 'Confirme l\'installation. La première fois, Android demande d\'autoriser MrallyeTimer à installer des applis.'; },
        e => dialog(`<h1>Mise à jour impossible</h1><p>${esc(e.message)}</p>`, [{ t: 'Fermer' }]));
      return false;
    } }]);
}
Host.on.resume = () => { if (performance.now() - checkedAt > 120000) checkUpdate(); };
Host.on.progress = m => { if ($('dlinfo')) $('dlinfo').textContent = `${m.percent} %`; };

/* ───────── Actions ───────── */
const findStage = id => db.rallies.flatMap(r => r.stages.map(s => [r, s])).find(([, s]) => s.id === id);
const actions = {
  mode: v => { S().mode = v; }, countdown: v => { S().countdown = +v; }, pilot: v => { S().pilot = v; }, ref: v => { S().ref = v; },
  goto: v => { tab = v; }, race: () => { Host.beep(1).catch(() => {}); race(); return false; },
  rally: v => { editRally(db.rallies.find(r => r.id === v)); return false; }, newrally: () => { editRally(); return false; },
  stage: v => { editStage(...findStage(v)); return false; }, newstage: v => { editStage(db.rallies.find(r => r.id === v)); return false; },
  checkupdate: () => { checkUpdate(true); return false; },
  gps: () => { gpsKeep = !gpsKeep; if (gpsKeep) startGps(); else { lastFix = null; stopGps(); } gpsBar(); return false; },
  recostart: () => { recoStart(); return false; },
  reco: v => { startReco(db.rallies.find(r => r.id === v)); return false; },
  analyse: () => { openAnalysis(); return false; }, lead: v => { S().lead = +v; },
  follow: () => { startReco(rally(), stage()); return false; },
  note: v => { const st = stage(); editNote(st.notes, st.notes[v], () => { save(); show(); }); return false; },
  addnote: () => { const st = stage(); st.notes ??= []; editNote(st.notes, null, () => { save(); show(); }); return false; },
  readall: () => { Host.say(stage().notes.filter(n => !n.cp).map(n => toSpeech(n.text)).join('. ')).catch(e => toast(e.message)); return false; },
  run: v => { editRun(stage(), stage().runs.find(r => r.id === v)); return false; },
  demo: async () => { await addDemo(); show(); return false; },
  export: () => { const t = csv(rally()), n = safe(rally().name) + '.csv';
    if (Host.native) Host.share(n, t).catch(e => toast(e.message));
    else navigator.clipboard.writeText(t).then(() => toast('Tableau copié : colle-le dans Excel'), () => toast('Copie refusée par le navigateur'));
    return false; },
  testftp: () => { testUpload('ftp', 'FTP'); return false; }, testsp: () => { testUpload('sp', 'SharePoint'); return false; },
  spsign: () => { if (!Host.native) toast('Disponible dans l\'appli Android'); else Host.signIn(S().sp).then(() => { $('dlg').close(); toast('SharePoint connecté'); sync(); }, e => dialog(`<h1>Connexion refusée</h1><p>${esc(e.message)}</p>`, [{ t: 'Fermer' }])); return false; }
};
Host.on.code = m => dialog(`<h1>${esc(m.code)}</h1><p>Ouvre ${esc(m.url)} sur n'importe quel appareil, saisis ce code et connecte-toi. Cette fenêtre se fermera toute seule.</p>`, [{ t: 'Masquer' }]);

$('page').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (actions[b.dataset.act](b.dataset.v) === false) return;
  save(); show();
});
$('page').addEventListener('change', e => {
  const { id, value, checked } = e.target, s = S();
  if (id === 'pickrally') { s.rally = value; s.stage = null; }
  else if (id === 'pickstage') s.stage = value;
  else if (id === 'p0' || id === 'p1') {
    const i = +id[1], old = s.pilots[i], n = value.trim();
    if (!n || s.pilots[1 - i] === n) { toast('Il faut deux noms différents'); return show(); }
    s.pilots[i] = n; if (s.pilot === old) s.pilot = n;
    db.rallies.forEach(r => r.stages.forEach(t => t.runs.forEach(x => { if (x.pilot === old) x.pilot = n; })));
  }
  else if (id === 'ftppass') { if (value && Host.native) Host.secret('ftp', value).then(() => toast('Mot de passe enregistré'), x => toast(x.message)); return; }
  else if (id === 'ftpon') s.ftp.on = checked; else if (id === 'ftptls') s.ftp.tls = checked; else if (id === 'ftpport') s.ftp.port = parseInt(value) || 21;
  else if (id === 'voice') s.voice = checked;
  else if (id === 'spon') s.sp.on = checked;
  else if (id.startsWith('ftp')) s.ftp[id.slice(3)] = value.trim(); else if (id.startsWith('sp')) s.sp[id.slice(2)] = value.trim();
  else return;
  save();
  if (/^pick|on$/.test(id)) show();
});
$('tabs').addEventListener('click', e => { const t = e.target.dataset.tab; if (t) show(t); });
$('hudgo').onclick = press; $('hudclose').onclick = askLeave;
$('dlg').addEventListener('close', () => { if (!engine && !reco && !gpsKeep) stopGps(); });
document.addEventListener('keydown', e => {   // bouton Bluetooth vu comme un clavier
  if (engine && !$('dlg').open && !e.repeat && ['Enter', ' ', 'AudioVolumeUp', 'AudioVolumeDown'].includes(e.key)) { e.preventDefault(); press(); }
});
new ResizeObserver(() => { if ($('chart')) drawChart(); }).observe($('page'));
load().then(async () => { show(); if (Host.native) build = +await Host.version() - 100; await resumeReco(); checkUpdate(); setInterval(sync, 60000); sync(); });
}
