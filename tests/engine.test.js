// node tests/engine.test.js
const { Engine, Reco, Sim, dist, fmt, fmtDelta } = require('../MrallyeTimer/Resources/Raw/wwwroot/engine.js');
let bad = 0;
const check = (n, ok, d = '') => { console.log(ok ? 'OK   ' : 'ECHEC', n, d); if (!ok) bad++; };
const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;

function drive(stage, seed, ref, trace, phase, noise = 1) {
  let now = 0; const r = rng(seed * 991 + 7), e = new Engine(() => now), car = new Sim(rng(seed * 313 + 5));
  e.prepare(stage, 'gps', ref, trace);
  let t0, t1, best = 1e9, mid = null;
  for (let i = 1; i < 120000 && e.state !== 'arrive'; i++) {
    const p = car.step(.001), t = i;
    if (!t0 && p.v > 0) t0 = t;
    const d = dist(p, stage.finish); if (t > 20000 && d < best) { best = d; t1 = t; }
    if ((i + Math.round(phase * 1000)) % 1000) continue;
    now = t + 80 + r() * 40;                                       // retard de réception
    const n = () => (r() - .5) * noise * 2;
    e.fix({ t: 1.7e12 + t, lat: p.lat + n() / 111195, lon: p.lon + n() / 77700, v: Math.max(0, p.v + n() * .15), acc: 4 });
    if (e.metres > 600 && mid === null) mid = e.delta;
  }
  return { e, truth: t1 - t0, mid };
}
const st = Sim.stage('x');
const errs = []; for (let s = 1; s <= 200; s++) { const { e, truth } = drive(st, s, null, null, s / 200); errs.push(e.result ? Math.abs(e.result.ms - truth) : 1e9); }
errs.sort((a, b) => a - b);
check('200 passages GPS comparés au temps réel', errs[199] < 400, `médiane ${errs[100]} ms, 95 % sous ${errs[190]} ms, pire ${errs[199]} ms`);
const a = drive(st, 3, null, null, 0), b = drive(st, 8, a.e.result, a.e.trace, .4), c = drive(st, 3, a.e.result, a.e.trace, .5);
check('Écart final', Math.abs(b.e.delta - (b.e.result.ms - a.e.result.ms)) < 1, fmtDelta(b.e.delta, 3));
check('Écart en direct à mi-parcours, bon signe', Math.sign(b.mid) === Math.sign(b.truth - a.truth), fmtDelta(b.mid));
check('Même passage contre lui-même', Math.abs(c.mid) < 400, Math.round(c.mid) + ' ms');
check('Distance', Math.abs(a.e.result.metres - 1200) < 60, a.e.result.metres + ' m');
{ let n = 0; const e = new Engine(() => n); e.prepare({}, 'bouton');
  n = 5000; e.press(); check('Bouton : départ', e.state === 'course'); n = 5300; e.press(); n = 7500; e.press(); check('Bouton : rebonds ignorés', e.state === 'course');
  n = 159812; e.press(); check('Bouton : arrêt', e.result.ms === 154812, fmt(e.result.ms)); n = 170000; e.press(); check('Bouton : prêt pour la suite', e.state === 'pret'); }
{ let n = 0; const e = new Engine(() => n); e.prepare({}, 'timer'); n = 2000; e.press(10000); n = 11990; e.tick(); check('Timer : attend zéro', e.state === 'rebours');
  n = 12016; e.tick(); check('Timer : départ exact malgré 16 ms de retard d\'écran', e.state === 'course' && e.elapsed === 16); }
{ let n = 0, f = 0; const e = new Engine(() => n, { falseStart: () => f++ }); e.prepare(st, 'gps'); let s = -22;
  [0, 0, 3, 3, 0, 0, 0, 5, 10, 15, 20, 20].forEach((v, i) => { s += v; n = i * 1000 + 100; e.fix({ t: i * 1000 + 1, ...Sim.at(s), v, acc: 4 }); });
  check('File d\'attente : le faux départ est annulé, le vrai est pris', f <= 1 && e.state === 'course' && e.elapsed > 4000 && e.elapsed < 5300, `${Math.round(e.elapsed)} ms`); }
{ let n = 0; const e = new Engine(() => n); e.prepare(st, 'gps');
  for (let i = 0; i < 8; i++) { n = i * 1000 + 100; e.fix({ t: i * 1000 + 1, ...Sim.at(-100 + 27 * i), v: 25, acc: 4 }); }
  check('Départ lancé', Math.abs(e.elapsed - 3297) < 120, Math.round(e.elapsed) + ' ms'); }
{ let n = 0; const p = { lat: 45, lon: 4 }, e = new Engine(() => n); e.prepare({ start: p, finish: p, radius: 30 }, 'gps');
  for (let i = 0; i < 80 && e.state !== 'arrive'; i++) { const w = Math.max(0, i - 3) * .1; n = i * 1000 + 100;
    e.fix({ t: i * 1000 + 1, lat: 45 + 200 * Math.sin(w) / 111195, lon: 4 + 200 * (1 - Math.cos(w)) / (111195 * Math.cos(Math.PI / 4)), v: i < 4 ? 0 : 20, acc: 4 }); }
  check('Boucle : arrivée = départ, un tour complet', Math.abs(e.result?.ms - 62832) < 900, `${e.result?.ms} ms (théorie 62832)`); }
{ // Reco avec un GPS bruité, puis passage chronométré : la position sur la spéciale doit rester juste
  const r = new Reco(), car = new Sim(() => .5, .5), g = rng(77), nz = () => (g() - .5) * 2; let noteTrue;
  for (let i = 0; i < 300 && car.s < 1200; i++) { const p = car.step(1); r.fix({ t: i, lat: p.lat + nz() / 111195, lon: p.lon + nz() / 77700, v: p.v, acc: 4 }); if (i === 3) r.start(); if (!noteTrue && car.s > 600) { noteTrue = p; r.add('D4'); } }
  r.finish(); const len = r.route.at(-1)[0];
  check('Reco : longueur mesurée', Math.abs(len - 1200) < 60, len + ' m');
  let n = 0, err = null; const e = new Engine(() => n); e.prepare(st, 'gps', null, null, r.route); const c2 = new Sim(() => .2);
  for (let i = 1; i < 90 && err === null; i++) { const p = c2.step(1); n = i * 1000; e.fix({ t: n, ...p, acc: 4 }); if (c2.s > 680) err = e.here - r.notes[0].m - dist(p, noteTrue); }
  check('Reco : la note tombe au bon endroit pendant la course', Math.abs(err) < 15, Math.round(err) + ' m'); }
check('Formats', fmt(154812) === '2:34.812' && fmt(5999, 1) === '0:05.9' && fmtDelta(-3365) === '−3.4' && fmtDelta(65200) === '+1:05.2');
console.log(bad ? `\n${bad} échec(s)` : '\nTous les tests passent.'); process.exit(bad ? 1 : 0);
