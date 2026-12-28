// Pont entre l'interface et l'appareil. Appli Android : tout passe par C# (MainPage.xaml.cs).
// Navigateur : remplacé par ce qui existe (stockage local, géolocalisation si autorisée).
const Host = (() => {
  const native = !!window.HybridWebView, waiting = new Map(), on = {};
  let seq = 0, mem = {};
  const call = (op, args = {}) => new Promise((ok, ko) => {
    const id = ++seq;
    waiting.set(id, { ok, ko });
    window.HybridWebView.SendRawMessage(JSON.stringify({ id, op, ...args }));
  });
  if (native) window.addEventListener('HybridWebViewMessageReceived', e => {
    const m = JSON.parse(e.detail.message);
    if (m.ev) return on[m.ev]?.(m);
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.ko(new Error(m.error)); else w?.ok(m.result);
  });

  let watch = null, ctx = null, rec = null;
  const web = {
    async get(k) { try { return localStorage.getItem('mrt.' + k); } catch { return mem[k] ?? null; } },
    async set(k, v) { try { localStorage.setItem('mrt.' + k, v); } catch { mem[k] = v; } },
    async del(k) { try { localStorage.removeItem('mrt.' + k); } catch { delete mem[k]; } },
    async gps(start) {
      if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
      if (!start) return;
      if (!navigator.geolocation) throw new Error('GPS absent');
      watch = navigator.geolocation.watchPosition(
        ({ coords: c, timestamp }) => on.fix?.({ t: timestamp, lat: c.latitude, lon: c.longitude, v: c.speed, acc: c.accuracy }),
        () => on.gpsError?.({ message: 'GPS non autorisé dans cette page' }), { enableHighAccuracy: true, maximumAge: 0 });
    },
    async race() {},
    async awake() {},
    async listen(start) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) throw new Error('Dictée absente de ce navigateur');
      if (!start) return rec?.stop();
      rec = new SR(); rec.lang = 'fr-FR'; rec.interimResults = true;
      const say = (kind, text = '') => on.speech?.({ kind, text });
      rec.onstart = () => say('ready'); rec.onspeechstart = () => say('start');
      rec.onresult = e => { const r = e.results[e.results.length - 1]; say(r.isFinal ? 'text' : 'partial', r[0].transcript); };
      rec.onerror = e => say('error', e.error === 'not-allowed' ? 'Micro non autorisé dans cette page' : e.error === 'no-speech' ? 'Rien entendu, recommence' : 'Dictée interrompue');
      rec.start();
    },
    async say(text) { if (!window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; u.rate = 1.1; speechSynthesis.speak(u); },
    async beep(ms) {
      ctx ??= new AudioContext();
      const o = ctx.createOscillator(); o.frequency.value = ms > 300 ? 1320 : 880; o.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + ms / 1000);
    }
  };
  const app = {
    get: k => call('get', { key: k }), set: (k, v) => call('set', { key: k, value: v }), del: k => call('del', { key: k }),
    gps: start => call('gps', { on: start }), gpsSettings: () => call('gpssettings'), listen: start => call('listen', { on: start }), say: text => call('say', { text }), race: active => call('race', { on: active }), awake: active => call('awake', { on: active }), beep: ms => call('beep', { ms }),
    version: () => call('version'), checkUpdate: () => call('checkupdate'), update: version => call('update', { version }),
    secret: (key, value) => call('secret', { key, value }),
    upload: (target, config, files) => call('upload', { target, config, files }),
    signIn: config => call('signin', { config }), share: (name, text) => call('share', { name, text })
  };
  return { native, on, ...(native ? app : web) };
})();
