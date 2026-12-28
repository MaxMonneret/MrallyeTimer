// Moteur du chrono : détection GPS, comparaison en direct, voiture virtuelle.
// Aucun accès à l'écran ni au téléphone, donc testable seul (dossier tests).
const MRT = (() => {
  const R = 6371008.8, RAD = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  const local = (p, o) => [(p.lon - o.lon) * RAD * R * Math.cos(o.lat * RAD), (p.lat - o.lat) * RAD * R];
  const dist = (a, b) => Math.hypot(...local(a, b));
  /** Projette p sur le segment a-b : u = position (0 = a, 1 = b, non bornée), d = distance au segment. */
  function project(p, a, b) {
    const [ax, ay] = local(a, p), [bx, by] = local(b, p), dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return { u: 0, d: Math.hypot(ax, ay) };
    const u = -(ax * dx + ay * dy) / l2, c = clamp(u, 0, 1);
    return { u, d: Math.hypot(ax + c * dx, ay + c * dy) };
  }

  /** Passage d'une ligne. Le GPS donne une position par seconde (30 m à 110 km/h) : l'instant est interpolé. */
  class Gate {
    constructor(point, radius) { this.p = point; this.r = radius; }
    update(f) {
      const a = this.prev; this.prev = f;
      const corner = this.corner; this.corner = null;
      if (!a || f.t <= a.t || f.t - a.t > 5000) return null;
      const { u, d } = project(this.p, a, f);
      if (u <= 0) return corner ?? null;             // la ligne tombait entre deux segments, dans un virage
      if (u < 1) return d <= this.r ? a.t + u * (f.t - a.t) : null;
      if (d <= this.r) this.corner = f.t;
      return null;
    }
  }

  /**
   * Départ GPS. Voiture arrêtée dans la zone : le chrono part quand elle démarre.
   * Voiture lancée : il part au passage de la ligne.
   */
  class Start {
    constructor(point, radius) { this.p = point; this.r = radius; this.gate = new Gate(point, radius); this.stopped = null; }
    update(f) {
      const a = this.prev; this.prev = f;
      this.inZone = dist(f, this.p) <= this.r;
      const crossed = this.gate.update(f);
      if (this.moving) {
        // Deuxième mesure après le démarrage : on connaît l'accélération, on remonte à la vitesse nulle.
        const m = this.moving, acc = (f.v - m.v) / (f.t - m.t);
        this.moving = null;
        if (acc > 0) { const t = clamp(m.t - m.v / acc, this.stopped, m.t); this.stopped = null; return { t, standing: true }; }
        if (f.v < 1.2) { this.stopped = f.t; return null; }
        const t = clamp(m.t - 500, this.stopped, m.t); this.stopped = null;
        return { t, standing: true };
      }
      if (this.inZone && f.v < 1.2) { if (f.v < 0.5 || this.stopped === null) this.stopped = f.t; return null; }
      if (this.stopped !== null && a) { if (f.v >= 2) this.moving = f; return null; }
      return crossed !== null && f.v >= 2.5 ? { t: crossed, standing: false } : null;
    }
  }

  /** « À l'endroit où je suis, combien de temps avait mis le passage de référence ? » trace = [[ms, lat, lon, km/h], …] */
  class Tracker {
    constructor(trace) { this.i = 0; this.pts = trace.map(([t, lat, lon]) => ({ t, lat, lon })); }
    timeAt(p) {
      // Recherche vers l'avant dans une fenêtre limitée, pour ne pas sauter d'une épingle à l'autre.
      return this.search(p, 12, 25) ?? this.search(p, 60, 50);
    }
    search(p, n, max) {
      let time = null, at = this.i;
      for (let i = this.i; i < Math.min(this.i + n, this.pts.length - 1); i++) {
        const a = this.pts[i], b = this.pts[i + 1], { u, d } = project(p, a, b);
        if (d < max) { max = d; at = i; time = a.t + clamp(u, 0, 1) * (b.t - a.t); }
      }
      this.i = at;
      return time;
    }
  }

  /** CP1, CP2… dans l'ordre de la route ; les noms choisis à la main sont gardés. */
  const numberCps = notes => notes.filter(n => n.cp).forEach((n, i) => { if (/^CP\d*$/.test(n.text)) n.text = `CP${i + 1}`; });

  /**
   * Reconnaissance. Nouvelle spéciale : enregistre la route au GPS, un point tous les 8 m.
   * Spéciale connue (route fournie) : suit la route pour vérifier ou compléter les notes.
   * route = [[mètres, lat, lon], …], notes = [{ m, text }, …]
   */
  class Reco {
    constructor(route = null, notes = []) { this.known = !!route; this.route = route ?? []; this.notes = [...notes]; this.on = this.known; this.m = 0; if (route) this.follow = new Tracker(route); }
    fix(f) {
      if (f.acc > 60) return;
      this.last = f;
      if (this.known) { this.m = this.follow.timeAt(f) ?? this.m; return; }
      if (!this.on) return;
      const [m, lat, lon] = this.route.at(-1), d = dist({ lat, lon }, f);
      if (d >= 8) this.route.push([+(m + d).toFixed(1), +f.lat.toFixed(6), +f.lon.toFixed(6)]);
      this.m = m + d;
    }
    start() { if (!this.last) return false; this.route = [[0, +this.last.lat.toFixed(6), +this.last.lon.toFixed(6)]]; this.m = 0; this.on = true; return true; }
    /** Ferme la route sur la position actuelle. */
    finish() {
      if (!this.known) { const [m, lat, lon] = this.route.at(-1), d = dist({ lat, lon }, this.last); if (d > 0.5) this.route.push([+(m + d).toFixed(1), +this.last.lat.toFixed(6), +this.last.lon.toFixed(6)]); }
      this.on = false;
    }
    add(text, m = this.m, cp = false) { this.notes.push({ m: Math.round(m), text, ...(cp ? { cp } : {}) }); this.notes.sort((a, b) => a.m - b.m); numberCps(this.notes); }
  }

  class Engine {
    /** clock : horloge interne en ms. états : pret, gps, rebours, course, arrive */
    constructor(clock, on = {}) { this.clock = clock; this.on = on; this.state = 'pret'; this.stage = {}; this.kmh = 0; this.lastPress = -1e9; }

    prepare(stage, mode, ref, refTrace, route) { Object.assign(this, { stage, mode, ref, refTrace, route }); this.rearm(); }
    rearm() {
      this.result = this.delta = null; this.trace = []; this.max = this.metres = 0; this.pos = null;
      this.starter = this.mode === 'gps' && this.stage.start ? new Start(this.stage.start, this.stage.radius) : null;
      this.state = this.starter ? 'gps' : 'pret';
    }
    get elapsed() { return this.state === 'course' ? Math.max(0, this.clock() - this.t0) : this.result?.ms ?? 0; }
    /** Position sur la spéciale en mètres, prolongée à la vitesse actuelle entre deux mesures GPS. */
    get here() { return this.pos === null ? null : this.pos + clamp((this.clock() - this.posAt) / 1000, 0, 2) * this.kmh / 3.6; }
    get countdown() { return Math.max(0, this.zero - this.clock()); }

    /** Bouton à l'écran, bouton Bluetooth ou touche volume. */
    press(countdownMs = 10000) {
      const now = this.clock();
      if (now - this.lastPress < 1000) return;       // rebond
      this.lastPress = now;
      if (this.state === 'pret' && this.mode === 'timer') { this.zero = now + countdownMs; this.state = 'rebours'; }
      else if (this.state === 'pret' || this.state === 'gps') this.begin(now, null, 'bouton');
      else if (this.state === 'rebours') this.state = 'pret';
      else if (this.state === 'course') { if (now - this.t0 > 3000) this.end(now - this.t0, 'bouton'); }
      else this.rearm();
    }
    tick() { if (this.state === 'rebours' && this.clock() >= this.zero) this.begin(this.zero, null, 'timer'); }

    /** f = { t: heure GPS ms, lat, lon, v: m/s, acc: m } */
    fix(f) {
      if ((this.last && f.t <= this.last.t) || f.acc > 60) return;
      this.offset = this.clock() - f.t;              // horloge du téléphone − heure GPS
      this.kmh = f.v * 3.6;
      const prev = this.last; this.last = f;
      if (this.state === 'gps') {
        const s = this.starter.update(f);
        if (s) { this.begin(s.t + this.offset, s.t, 'GPS', s.standing, prev); this.point(f, prev); }
      } else if (this.state === 'course') {
        this.point(f, prev);
        if (this.standing && f.t - this.gps0 < 10000 && f.v < 0.8 && this.metres < 60) {
          this.rearm(); this.starter.update(f); this.on.falseStart?.();   // la voiture a seulement avancé dans la file
        } else this.finish(f);
      }
    }
    begin(t0, gps0, by, standing = false, from = this.last) {
      Object.assign(this, { t0, gps0, by, standing, state: 'course', result: null, delta: null, max: 0, metres: 0, left: false, pos: null, splits: [] });
      this.onRoute = this.route?.length > 1 ? new Tracker(this.route) : null;
      this.trace = from ? [[0, from.lat, from.lon, Math.round(from.v * 3.6)]] : [];
      this.tracker = this.refTrace?.length > 4 ? new Tracker(this.refTrace) : null;
      this.gate = this.mode !== 'bouton' && this.stage.finish ? new Gate(this.stage.finish, this.stage.radius) : null;
      this.on.start?.();
    }
    at(t) { return this.gps0 !== null ? t - this.gps0 : t + this.offset - this.t0; }
    point(f, prev) {
      const t = this.at(f.t);
      if (t < 0) return;
      if (prev && f.v > 0.5) this.metres += dist(prev, f);   // à l'arrêt, le bruit GPS n'est pas de la distance
      this.max = Math.max(this.max, f.v * 3.6);
      this.trace.push([Math.round(t), +f.lat.toFixed(6), +f.lon.toFixed(6), Math.round(f.v * 3.6)]);
      if (this.onRoute) {
        const before = this.pos, tBefore = this.posT;
        this.pos = this.onRoute.timeAt(f) ?? this.pos; this.posAt = this.clock(); this.posT = t;
        for (const c of this.stage.notes ?? []) if (c.cp && before !== null && before < c.m && this.pos >= c.m && !this.splits.some(s => s.m === c.m)) {
          const ms = Math.round(tBefore + (c.m - before) / (this.pos - before) * (t - tBefore));
          this.splits.push({ m: c.m, ms }); this.on.split?.(c, ms);
        }
      }
      const ref = this.tracker?.timeAt(f);
      if (ref != null) this.delta = t - ref;
    }
    finish(f) {
      if (!this.gate) return;
      const c = this.gate.update(f);
      // Départ et arrivée peuvent être au même endroit : il faut d'abord s'être éloigné.
      if (!this.left) { this.left = dist(f, this.stage.finish) > this.stage.radius * 1.5; if (!this.left) return; }
      if (c !== null && this.at(c) > 5000) this.end(this.at(c), 'GPS');
    }
    end(ms, stopBy) {
      ms = Math.round(ms);
      this.trace = this.trace.filter(p => p[0] <= ms);
      this.result = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), ms,
        max: Math.round(this.max), metres: Math.round(this.metres), startBy: this.by, stopBy };
      if (this.ref) this.delta = ms - this.ref.ms;
      this.state = 'arrive';
      this.on.finish?.(this.result, this.trace);
    }
  }

  /** Trace vue le long de la route : temps et vitesse tous les « step » mètres. */
  const STEP = 20;
  function profile(trace, route, ms) {
    const f = new Tracker(route), pts = [];
    for (const [t, lat, lon, v] of trace) { const m = f.timeAt({ lat, lon }); if (m !== null && (!pts.length || m > pts.at(-1).m + 0.5)) pts.push({ m, t, v }); }
    if (pts.length < 2) return null;
    const len = route.at(-1)[0], z = pts.at(-1);
    if (ms > z.t && len > z.m) pts.push({ m: len, t: ms, v: z.v });   // l'arrivée tombe entre deux positions GPS
    const out = []; let i = 0;
    for (let m = 0; m <= route.at(-1)[0]; m += STEP) {
      while (i < pts.length - 2 && pts[i + 1].m < m) i++;
      const a = pts[i], b = pts[i + 1], u = clamp((m - a.m) / (b.m - a.m), 0, 1);
      out.push({ m, t: a.t + u * (b.t - a.t), v: a.v + u * (b.v - a.v) });
    }
    return out;
  }
  const atM = (p, m) => { const i = clamp(m / STEP, 0, p.length - 1), k = Math.min(Math.floor(i), p.length - 2); return p[k].t + (i - k) * (p[k + 1].t - p[k].t); };
  /** Route déduite d'une trace, si la spéciale n'a pas été reconnue. */
  const roadFrom = trace => { const r = []; let m = 0, p; for (const [, lat, lon] of trace) { const q = { lat, lon }; if (p) { const d = dist(p, q); if (d < 3) continue; m += d; } r.push([m, lat, lon]); p = q; } return r; };
  /** Temps par secteur. Le premier et le dernier s'appuient sur le chrono officiel du passage. */
  function sectors(p, ms, cuts) { const t = [0, ...cuts.map(m => atM(p, m)), ms]; return t.slice(1).map((x, i) => x - t[i]); }
  /**
   * Compare un passage à une référence. runs = [{ ms, trace }] sert au temps idéal (somme des meilleurs secteurs).
   * Rend les profils, les secteurs et les endroits où le temps se perd ou se gagne.
   */
  function analyse(run, ref, all, route, notes = []) {
    const len = route.at(-1)[0], A = profile(run.trace, route, run.ms), B = profile(ref.trace, route, ref.ms);
    if (!A || !B) return null;
    let cuts = notes.filter(n => n.cp && n.m > 30 && n.m < len - 30).map(n => n.m); const auto = !cuts.length;
    if (auto) cuts = [1, 2, 3].map(k => len * k / 4);
    const a = sectors(A, run.ms, cuts), b = sectors(B, ref.ms, cuts);
    const every = all.map(r => { const p = profile(r.trace, route, r.ms); return p && sectors(p, r.ms, cuts); }).filter(Boolean);
    const bestOf = a.map((_, i) => Math.min(...every.map(s => s[i])));
    // Zones : d'une note à la suivante, sinon tous les 100 m
    let marks = notes.filter(n => !n.cp).map(n => ({ m: n.m, text: n.text })); if (marks.length < 3) marks = [];
    if (!marks.length) for (let m = 0; m < len - 40; m += 100) marks.push({ m, text: '' });
    const zones = marks.map((n, i) => {
      const end = marks[i + 1]?.m ?? len, inside = p => p.filter(x => x.m >= n.m && x.m <= end).map(x => x.v);
      return { ...n, end, loss: (atM(A, end) - atM(A, n.m)) - (atM(B, end) - atM(B, n.m)), slow: Math.round(Math.min(...inside(A), 999)), refSlow: Math.round(Math.min(...inside(B), 999)) };
    }).filter(z => z.end - z.m >= 20 && z.slow < 999);
    return { A, B, len, auto, cuts, a, b, bestOf, ideal: bestOf.reduce((x, y) => x + y, 0), zones };
  }

  /* Notes : de la parole à l'écriture abrégée, et l'inverse */
  const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6 };
  const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function fromSpeech(said) {
    let w = said.toLowerCase().replace(/[.,;:!?]/g, ' ').replace(/(\d)\s*m(ètres?)?\b/g, '$1').split(/\s+/).filter(Boolean);
    let s = w.map(x => NUM[x] ?? x).join(' ');
    s = s.replace(/\bgauches?\b/g, 'G').replace(/\b(droites?|droits?)\b/g, 'D').replace(/\bplus\b/g, '+').replace(/\bmoins\b/g, '−')
      .replace(/([GD]) ([1-6])(?!\d)/g, '$1$2').replace(/([GD][1-6]) ([+−])/g, '$1$2')
      .replace(/\bcent cinquante\b/g, '150').replace(/(^|\s)(\d) cents?\b/g, (_, a, n) => a + n * 100).replace(/\bcents?\b/g, '100')
      .replace(/\bcinquante\b/g, '50').replace(/\btrente\b/g, '30').replace(/\bsoixante[ -]dix\b/g, '70');
    return s.trim();
  }
  const isCheckpoint = said => /^(check ?point|point de controle|intermediaire)\b/.test(plain(said.toLowerCase().trim()));
  const SAY = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six'];
  const toSpeech = t => t.replace(/([GD])([1-6])/g, (_, c, n) => `${c === 'G' ? 'gauche' : 'droite'} ${SAY[n]}`).replace(/\bG\b/g, 'gauche').replace(/\bD\b/g, 'droite').replace(/\+/g, ' plus').replace(/−/g, ' moins').replace(/\s+/g, ' ').trim();

  /** Voiture virtuelle : 4 s d'arrêt sur la ligne, puis 1,2 km de route sinueuse. */
  class Sim {
    static LENGTH = 1200;
    static at(s) {
      const lat0 = 45.76;
      return { lat: lat0 + s * 0.85 / 111195, lon: 4.62 + (110 * Math.sin(s / 190) + 25 * Math.sin(s / 60)) / (111195 * Math.cos(lat0 * RAD)) };
    }
    static stage(id) { return { id, name: 'ES démo', km: 1.2, start: Sim.at(0), finish: Sim.at(Sim.LENGTH), radius: 30, demo: true, runs: [] }; }
    constructor(rnd = Math.random, pace = 1) { this.pace = pace * (0.93 + rnd() * 0.14); this.phase = rnd() * 6; this.s = -5; this.v = 0; this.t = 0; }
    step(dt) {
      const s0 = this.s, n = Math.max(1, Math.round(dt * 20)), h = dt / n;
      for (let i = 0; i < n; i++) {
        this.t += h;
        if (this.t < 4) continue;
        const target = this.s > Sim.LENGTH + 80 ? 0 : this.pace * (24 + 7 * Math.sin(this.s / 95 + this.phase * 0.2));
        this.v = Math.max(0, this.v + clamp((target - this.v) * 1.2, -8, 5) * h);
        this.s += this.v * h;
      }
      const p = Sim.at(this.s), ds = this.s - s0;
      return { ...p, v: ds > 0.001 ? this.v * dist(Sim.at(s0), p) / ds : 0 };
    }
  }

  /** Route et notes de la spéciale démo, tirées du dessin de la route. */
  Sim.book = () => {   // avec deux points de contrôle
    const route = [], notes = []; let m = 0, last = Sim.at(0), dir = 0, peak = 0, from = 0;
    const head = s => { const [x, y] = local(Sim.at(s + 4), Sim.at(s - 4)); return Math.atan2(x, y); };
    for (let s = 0; s <= Sim.LENGTH; s += 8) {
      const p = Sim.at(s); m += dist(last, p); last = p; route.push([+m.toFixed(1), +p.lat.toFixed(6), +p.lon.toFixed(6)]);
      const bend = (head(s + 8) - head(s - 8)) / 16, d = Math.abs(bend) < 0.0022 ? 0 : Math.sign(bend);
      if (d !== dir) { if (dir) notes.push({ m: Math.round(from), text: `${dir > 0 ? 'D' : 'G'}${peak > .0085 ? 3 : peak > .0065 ? 4 : 5}${m - from > 130 ? ' long' : ''}` }); dir = d; peak = 0; from = m; }
      peak = Math.max(peak, Math.abs(bend));
    }
    notes.push({ m: 400, text: 'CP1', cp: true }, { m: 800, text: 'CP2', cp: true }); notes.sort((a, b) => a.m - b.m);
    return { route, notes };
  };

  const two = n => String(n).padStart(2, '0');
  const fmt = (ms, digits = 3) => {
    ms = Math.floor(ms);
    return `${Math.floor(ms / 60000)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0').slice(0, digits)}`;
  };
  const fmtDelta = (ms, digits = 1) => {
    const k = 10 ** digits, n = Math.round(Math.abs(ms) / 1000 * k), sec = n / k;
    return (n === 0 ? '±' : ms < 0 ? '−' : '+') + (sec < 60 ? sec.toFixed(digits) : `${Math.floor(sec / 60)}:${(sec % 60).toFixed(digits).padStart(3 + digits, '0')}`);
  };
  return { Engine, Reco, Sim, analyse, roadFrom, fromSpeech, isCheckpoint, toSpeech, dist, fmt, fmtDelta };
})();
if (typeof module !== 'undefined') module.exports = MRT;
