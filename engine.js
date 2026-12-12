/*
 * engine.js: the signal chain (see RESEARCH.md, "How this maps to the app").
 *
 * Pitch/formant layers are rendered once per setting by dsp.js (in a worker).
 * Everything else is a Web Audio graph, built by the same function for live
 * playback (AudioContext, controls move in real time) and for export
 * (OfflineAudioContext), so the exported WAV matches what you hear.
 */
(function (root) {
  'use strict';

  // ---------- controls ----------
  // Levels are dB relative to the dry voice; the minimum means off.
  const CONTROLS = [
    { id: 'elder', group: 'Layers', label: 'Older voices', min: -40, max: 0, step: 0.5, unit: 'dB', color: 'elder' },
    { id: 'low', group: 'Layers', label: 'Low voice', min: -40, max: 0, step: 0.5, unit: 'dB', color: 'low' },
    { id: 'whisper', group: 'Layers', label: 'Whisper', min: -40, max: 0, step: 0.5, unit: 'dB', color: 'whisper' },
    { id: 'sub', group: 'Layers', label: 'Sub', min: -40, max: 0, step: 0.5, unit: 'dB', color: 'sub' },
    { id: 'aggression', group: 'Voice', label: 'Aggression', min: 0, max: 100, step: 1, unit: '%', lo: 'spoken', hi: 'yelled' },
    { id: 'pitch', group: 'Voice', label: 'Older pitch', min: -6, max: 6, step: 1, unit: 'st', offline: true },
    { id: 'age', group: 'Voice', label: 'Formant / age', min: -4, max: 4, step: 0.5, unit: 'st', offline: true },
    { id: 'lowPitch', group: 'Voice', label: 'Low pitch', min: -6, max: 4, step: 1, unit: 'st', offline: true },
    { id: 'croak', group: 'Voice', label: 'Croak and crackle', min: 0, max: 100, step: 1, unit: '%' },
    { id: 'sync', group: 'Glue', label: 'Sync', min: 0, max: 100, step: 1, unit: '', lo: 'late', hi: 'tight' },
    { id: 'drive', group: 'Glue', label: 'Drive', min: 0, max: 100, step: 1, unit: '%' },
    { id: 'room', group: 'Glue', label: 'Room', min: 0, max: 100, step: 1, unit: '%' },
    { id: 'lead', group: 'Output', label: 'Lead', min: -24, max: 12, step: 0.5, unit: 'dB' },
    { id: 'blend', group: 'Output', label: 'Layers vs lead', min: -24, max: 12, step: 0.5, unit: 'dB' },
    { id: 'output', group: 'Output', label: 'Output', min: -24, max: 6, step: 0.5, unit: 'dB' },
  ];

  const BASE = { elder: -3, low: -7, whisper: -22, sub: -6, aggression: 65, pitch: 0, age: 0, lowPitch: 0, croak: 65, sync: 88, drive: 38, room: 14, lead: 0, blend: 0, output: 0 };
  const PRESETS = [
    { id: 'default', name: 'Default', note: 'A yelling crowd, close, in step', p: { ...BASE } },
    { id: 'thunder', name: 'Tight and thunderous', note: 'Locked, percussive, heavy floor', p: { ...BASE, elder: -4, low: -6, sub: -2, aggression: 85, croak: 55, sync: 100, drive: 55, room: 10 } },
    { id: 'late', name: 'Late, bass first', note: 'Rumble on time, voices trail', p: { ...BASE, elder: -9, low: -14, whisper: -26, sub: -1, aggression: 45, croak: 75, sync: 0, drive: 25, room: 18 } },
    { id: 'whisper', name: 'Whispered', note: 'Breath around the words', p: { ...BASE, elder: -11, low: -20, whisper: -7, sub: -16, aggression: 10, croak: 45, sync: 80, drive: 15, room: 24, blend: -1 } },
    { id: 'lowmale', name: 'Low male', note: 'A deep double under you', p: { ...BASE, elder: -18, low: -3, whisper: -30, sub: -5, aggression: 60, croak: 35, sync: 92, drive: 45, room: 12 } },
  ];

  const CEILING = 0.891;  // -1 dBFS
  const AGG_MAKEUP_DB = 3;  // layer level gained at full aggression (after the harder compression)
  const MAX_SECONDS = 60;
  const db = (v, min) => (v <= (min == null ? -40 : min) ? 0 : Math.pow(10, v / 20));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- input ----------
  function prepareInput(audioBuffer) {
    const sr = audioBuffer.sampleRate;
    const L = Math.min(audioBuffer.length, Math.round(sr * MAX_SECONDS));
    const mono = new Float32Array(L);
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const d = audioBuffer.getChannelData(c);
      for (let i = 0; i < L; i++) mono[i] += d[i] / audioBuffer.numberOfChannels;
    }
    const f0 = root.VoiceDSP.analyseF0(mono, sr).median;
    return { samples: normalise(mono), sampleRate: sr, trimmed: audioBuffer.length > L, f0 };
  }

  // Remove DC, peak to -3 dBFS but never louder than -18 dBFS RMS.
  function normalise(x) {
    let mean = 0;
    for (let i = 0; i < x.length; i++) mean += x[i];
    mean /= x.length || 1;
    let peak = 0, sum = 0;
    for (let i = 0; i < x.length; i++) { x[i] -= mean; peak = Math.max(peak, Math.abs(x[i])); sum += x[i] * x[i]; }
    const rms = Math.sqrt(sum / (x.length || 1));
    if (peak < 1e-6) return x;
    const g = Math.min(0.708 / peak, 0.126 / rms);
    for (let i = 0; i < x.length; i++) x[i] *= g;
    return x;
  }

  // ---------- layer plan ----------
  // The intervals adapt to the input's own pitch: the older voices aim at an
  // older woman's speaking pitch (~175 Hz), the low voice at a deep male one
  // (at least 5 semitones down), the sub at ~42 Hz (one to two octaves down).
  // Our choice; no maker states pitch amounts.
  // Each layer gets its own vocal-tract size (formant ratio), so they read as
  // different people: older voice A small and bright, B larger and darker,
  // the low voice a big chest.
  function autoShifts(f0) {
    const f = f0 > 0 ? f0 : 140;
    const elder = clamp(Math.round(12 * Math.log2(175 / f)), -4, 9);
    const low = clamp(Math.round(12 * Math.log2(92 / f)), -12, -5);
    const sub = clamp(Math.round(12 * Math.log2(42 / f)), -24, -12);
    const male = f < 155;
    return { elder, low, sub, elderFormant: male ? 4 : 2.2, elderBFormant: male ? 0 : -3, lowFormant: male ? -4 : -4.5 };
  }

  // Shouting raises the voice's pitch; above half aggression the older voices
  // go up one semitone (kept small so it reads as effort, not as a cartoon).
  const shoutPush = (p) => ((p.aggression || 0) >= 50 ? 1 : 0);

  // Independent pitch movement per layer (dsp.js humanize): older voices
  // wobble and waver more than the low voice. Our choice of amounts.
  const HUMAN = {
    elderA: { driftCents: 14, vibratoHz: 5.3, vibratoCents: 9, jitterPct: 0.9, shimmerDb: 1.6 },
    elderB: { driftCents: 20, vibratoHz: 4.2, vibratoCents: 16, jitterPct: 1.4, shimmerDb: 2.4 },
    low: { driftCents: 8, vibratoHz: 0, vibratoCents: 0, jitterPct: 0.4, shimmerDb: 0.8 },
  };

  function planLayers(f0, p) {
    const a = autoShifts(f0);
    const eSemis = clamp(a.elder + p.pitch + shoutPush(p), -12, 12);
    const eForm = a.elderFormant + p.age, eBForm = a.elderBFormant + p.age;
    const lSemis = clamp(a.low + p.lowPitch, -14, 4);
    const r = (st) => Math.round(Math.pow(2, st / 12) * 1000) / 1000;
    const jobs = [
      { name: 'elderA', semis: eSemis, formant: r(eForm), whisper: true, croak: true, seed: 11, human: HUMAN.elderA },
      { name: 'elderB', semis: eSemis - 2, formant: r(eBForm), croak: true, seed: 23, human: HUMAN.elderB },
      { name: 'low', semis: lSemis, formant: r(a.lowFormant), seed: 37, human: HUMAN.low },
      { name: 'sub', semis: a.sub, keepEnvelope: false, seed: 41 },
    ];
    jobs.forEach((j) => { j.key = [j.name, j.semis, j.formant, j.keepEnvelope === false ? 't' : 'f', 'v2'].join('|'); });
    return { jobs, shifts: { elder: eSemis, elderB: eSemis - 2, low: lSemis, sub: a.sub, elderFormant: eForm, elderBFormant: eBForm, lowFormant: a.lowFormant, push: shoutPush(p) } };
  }

  // Sync: 100 = tight (layers fuse with the dry voice: each layer sits at its
  // own offset between 4 and 16 ms, inside the fusion window, so the lead is
  // heard first and the layers do not comb against each other), 0 = late and
  // loose (voices trail by up to ~0.3 s and drift; the sub stays on time, so
  // the bass arrives first).
  function syncTimes(sync) {
    const u = Math.pow(1 - sync / 100, 2);
    const lerp = (a, b) => a + (b - a) * u;
    return {
      elderA: lerp(0.007, 0.21), elderB: lerp(0.016, 0.26), low: lerp(0.004, 0.15), whisper: lerp(0.011, 0.30),
      wobble: (1 - sync / 100) * 0.003,
      attack: lerp(0.002, 0.03),
    };
  }

  // ---------- control envelopes (computed once per take from the dry voice) ----------
  // hit: 0..1, high only in the first tens of ms of each word (fast envelope
  // over slow envelope), used to make word onsets land harder on the layers.
  function hitEnvelope(x, sr) {
    const L = x.length, out = new Float32Array(L);
    const c = (ms) => Math.exp(-1 / (sr * ms / 1000));
    const fa = c(0.5), fr = c(15), sa = c(30), sr2 = c(250), ha = c(1), hr = c(60);
    let peak = 0; for (let i = 0; i < L; i++) peak = Math.max(peak, Math.abs(x[i]));
    const floor = Math.max(peak * 0.03, 1e-6);
    let f = 0, s = 0, h = 0;
    for (let i = 0; i < L; i++) {
      const v = Math.abs(x[i]);
      f = v > f ? fa * f + (1 - fa) * v : fr * f + (1 - fr) * v;
      s = f > s ? sa * s + (1 - sa) * f : sr2 * s + (1 - sr2) * f;
      const raw = Math.min(1, Math.max(0, f / (s + floor) - 1) / 1.5);
      h = raw > h ? ha * h + (1 - ha) * raw : hr * h + (1 - hr) * raw;
      out[i] = h;
    }
    return out;
  }
  // gate: 0..1, open while the dry voice is within openDb of its peak, closed
  // (openDb + rangeDb) down; 2 ms attack, relMs release. The sub follows a
  // fast one, so the rumble starts and stops with the words instead of
  // booming on; the layers follow a slower one, so their tails stay but the
  // silence between phrases stays silent (heavy compression would otherwise
  // lift the recording's noise floor).
  function gateEnvelope(x, sr, openDb, rangeDb, relMs) {
    const env = root.VoiceDSP.follow(x, sr, 2, 15);
    let peak = 0; for (let i = 0; i < env.length; i++) peak = Math.max(peak, env[i]);
    const g = new Float32Array(env.length);
    if (peak <= 0) return g;
    const closed = openDb - rangeDb;
    for (let i = 0; i < env.length; i++) g[i] = clamp((20 * Math.log10(env[i] / peak + 1e-9) - closed) / rangeDb, 0, 1);
    return root.VoiceDSP.follow(g, sr, 2, relMs);
  }

  // deEss: 0..1, how strongly the dry voice is sibilant at each moment
  // (5-10 kHz energy well above its share of the whole), smoothed 1 ms /
  // 40 ms. Drives a dynamic cut around 7 kHz on the lead only.
  function sibilanceEnvelope(x, sr) {
    const L = x.length, out = new Float32Array(L);
    // band: one-pole high-pass 5 kHz then low-pass 10 kHz
    const ah = Math.exp(-2 * Math.PI * 5000 / sr), al = Math.exp(-2 * Math.PI * Math.min(10000, sr * 0.45) / sr);
    const c = (ms) => Math.exp(-1 / (sr * ms / 1000));
    const ea = c(1), er = c(40);
    let hp = 0, prev = 0, lp = 0, eb = 0, ef = 0, g = 0;
    let peak = 0; for (let i = 0; i < L; i++) peak = Math.max(peak, Math.abs(x[i]));
    const floor = Math.max(peak * 0.01, 1e-6);
    for (let i = 0; i < L; i++) {
      hp = ah * (hp + x[i] - prev); prev = x[i]; lp = al * lp + (1 - al) * hp;
      const b = Math.abs(lp), f = Math.abs(x[i]);
      eb = b > eb ? ea * eb + (1 - ea) * b : er * eb + (1 - er) * b;
      ef = f > ef ? ea * ef + (1 - ea) * f : er * ef + (1 - er) * f;
      const ratio = eb / (ef + floor);          // ~0.1 in vowels, 0.5+ in "s", "sh"
      const raw = clamp((ratio - 0.3) / 0.3, 0, 1);
      g = raw > g ? ea * g + (1 - ea) * raw : er * g + (1 - er) * raw;
      out[i] = g;
    }
    return out;
  }

  // ---------- generated impulse responses (original) ----------
  function smallRoomIR(ctx) {
    // ~0.45 s dense, dark decay with no discrete reflections: space, not echo.
    const sr = ctx.sampleRate, L = Math.round(sr * 0.45);
    const b = ctx.createBuffer(2, L, sr);
    for (let c = 0; c < 2; c++) {
      let s = 1234 + c * 977;
      const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) / 4294967296) * 2 - 1; };
      const d = b.getChannelData(c);
      let lp = 0;
      for (let n = 0; n < L; n++) {
        const t = n / sr;
        lp += (0.55 - 0.4 * Math.min(1, t / 0.4)) * (rnd() - lp);
        d[n] = lp * Math.exp(-t / 0.09) * Math.min(1, t / 0.004);
      }
    }
    return b;
  }

  function resonantRoomIR(ctx) {
    // Stand-in for a subwoofer played into a resonant room and re-recorded:
    // direct sound plus a handful of decaying low room modes.
    const sr = ctx.sampleRate, L = Math.round(sr * 0.4);
    const b = ctx.createBuffer(2, L, sr);
    const modes = [38, 47, 57, 69, 84, 103, 126];
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      modes.forEach((f, i) => {
        const ph = (i * 1.7 + c * 0.9) % (Math.PI * 2);
        const decay = 0.03 + 0.012 * ((i + c) % 3);   // short: weight, not boom
        const w = 2 * Math.PI * f / sr;
        // A decaying sine of amplitude A peaks at about A * decay * sr / 2 at
        // its own frequency; scale so each mode lifts its band by ~+6 dB.
        const A = 2 / (decay * sr);
        for (let n = 0; n < L; n++) d[n] += A * Math.sin(w * n + ph) * Math.exp(-n / sr / decay);
      });
      d[0] += 1;
    }
    return b;
  }

  function curve(fn, n) { const c = new Float32Array(n || 2048); for (let i = 0; i < c.length; i++) c[i] = fn((i / (c.length - 1)) * 2 - 1); return c; }
  // Slightly asymmetric tanh: tape/tube-like even harmonics.
  const driveCurve = (k) => { const nrm = Math.tanh(k * 1.1); return curve((x) => Math.tanh(k * (x + 0.1 * x * x)) / nrm, 4096); };
  // Rasp: hard knee on the positive side, softer on the negative side, so it
  // adds strong odd and even harmonics (a grittier edge than the drive).
  const raspCurve = () => curve((x) => {
    if (x >= 0) { const v = 2.2 * x; return v < 0.6 ? v : 0.6 + 0.25 * Math.tanh((v - 0.6) / 0.25); }
    return -0.75 * Math.tanh(1.6 * -x);
  }, 8192);
  // Sub harmonics: full-wave rectification (2nd, 4th) plus saturation (3rd).
  const harmCurve = () => curve((x) => 0.6 * Math.tanh(2.5 * x) + 0.8 * Math.abs(x), 4096);
  const ceilingCurve = () => curve((x) => {
    const a = Math.abs(x), knee = 0.75;
    const y = a <= knee ? a : knee + (CEILING - knee) * Math.tanh((a - knee) / (CEILING - knee));
    return Math.sign(x) * Math.min(y, CEILING);
  }, 8192);

  // ---------- the graph ----------
  /**
   * buildGraph(ctx, layers, destination) -> { set(p, opts), start(offset, when), stop(), setMode(fx) }
   * layers: { dry, elderA:{voiced,croak,crackle,whisper}, elderB:{voiced,croak,crackle}, low:{voiced}, sub:{voiced} } Float32Arrays.
   */
  function buildGraph(ctx, layers, destination) {
    const sr = layers.sampleRate;
    const toBuf = (data) => { const b = ctx.createBuffer(1, data.length, sr); b.copyToChannel(data, 0); return b; };
    const G = (v) => { const g = ctx.createGain(); g.gain.value = v == null ? 1 : v; return g; };
    const F = (type, f, q, gain) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; if (gain != null) b.gain.value = gain; return b; };
    const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };
    const comp = (th, ratio, knee, att, rel) => { const c = ctx.createDynamicsCompressor(); c.threshold.value = th; c.ratio.value = ratio; c.knee.value = knee; c.attack.value = att; c.release.value = rel; return c; };

    const zeros = (n) => new Float32Array(n);
    const L = layers.dry.length;
    if (!layers.env) {
      const gate = gateEnvelope(layers.dry, sr, -25, 15, 20);
      const hit = hitEnvelope(layers.dry, sr);
      for (let i = 0; i < hit.length; i++) hit[i] *= gate[i];   // no onset boost on quiet events (breaths, a final plosive)
      layers.env = { hit, gate, layerGate: gateEnvelope(layers.dry, sr, -30, 15, 80), sib: sibilanceEnvelope(layers.dry, sr) };
    }
    const bufs = {
      dry: toBuf(layers.dry),
      eAv: toBuf(layers.elderA.voiced), eAc: toBuf(layers.elderA.croak), eAw: toBuf(layers.elderA.whisper), eAk: toBuf(layers.elderA.crackle || zeros(L)),
      eBv: toBuf(layers.elderB.voiced), eBc: toBuf(layers.elderB.croak), eBk: toBuf(layers.elderB.crackle || zeros(L)),
      low: toBuf(layers.low.voiced), sub: toBuf(layers.sub.voiced),
      hit: toBuf(layers.env.hit), gate: toBuf(layers.env.gate), layerGate: toBuf(layers.env.layerGate), sib: toBuf(layers.env.sib),
    };
    const ins = {}; Object.keys(bufs).forEach((k) => { ins[k] = G(1); });

    // Busses
    const glueBus = G(1), wetBus = G(1), layerBus = G(1), cleanBus = G(1), roomSend = G(1);
    const dryGain = G(1), wetGain = G(1);

    // 1. Lead (your own voice): its own vocal chain, centre and dry (no room).
    //    Rumble filter, low-mid cleanup so it does not cloud against the
    //    layers, a firm compressor with makeup, a 2-5 kHz clarity lift and a
    //    dynamic de-esser (a 7 kHz cut that opens only on sibilants).
    const leadComp = comp(-32, 5, 6, 0.002, 0.06);
    const deEss = F('peaking', 7000, 1.0, 0);
    const deEssDepth = G(-9);                 // dB of cut at full sibilance
    chain(ins.sib, deEssDepth, deEss.gain);
    chain(ins.dry, F('highpass', 80, 0.7), F('peaking', 280, 1.0, -3), F('peaking', 500, 1.4, -1.5), leadComp,
      F('peaking', 3200, 0.8, 6), deEss, dryGain, glueBus);

    // 2. Older voices A and B: smooth / croaked crossfade plus crackle, each
    //    with its own tone (a different "person"), sync delay and pan.
    const lfo = (rate, delayNode, depthGain) => { const o = ctx.createOscillator(); o.frequency.value = rate; o.connect(depthGain).connect(delayNode.delayTime); o.start(0); return o; };
    const mkDelay = () => ctx.createDelay(1);
    // Rasp (part of Aggression), one per voice so each keeps its own tone:
    // pre-emphasis, a hard-knee asymmetric shaper at 4x oversampling, de-
    // emphasis and a 4.8 kHz low-pass (no fizz), with roughness modulation
    // at 47 and 71 Hz, mixed in parallel with the clean voice.
    const raspCurveData = raspCurve(), rasps = [];
    const rough = [47, 71].map((hz) => { const o = ctx.createOscillator(); o.frequency.value = hz; const g = G(0); o.connect(g); o.start(0); return g; });
    const withRasp = (input) => {
      const clean = G(1), out = G(1), drv = G(3), sh = ctx.createWaveShaper(), mod = G(1), lvl = G(0);
      sh.curve = raspCurveData; sh.oversample = '4x';
      chain(input, clean, out);
      chain(input, F('highpass', 250, 0.7), F('peaking', 1800, 0.7, 6), F('lowpass', 6000, 0.7), drv, sh,
        F('highpass', 150, 0.7), F('peaking', 1800, 0.7, -6), F('lowpass', 4800, 0.7), F('lowpass', 4800, 0.7), mod, lvl, out);
      rough.forEach((g) => g.connect(mod.gain));
      rasps.push({ clean, drv, lvl });
      return out;
    };
    const elder = (v, c, k, pan, rate, tone) => {
      const gv = G(1), gc = G(0), gk = G(0), sum = G(1);
      ins[v].connect(gv).connect(sum); ins[c].connect(gc).connect(sum);
      chain(ins[k], F('highpass', 1200, 0.7), F('lowpass', 7000, 0.7), F('lowpass', 7000, 0.7), gk, sum);
      const d = mkDelay(), wob = G(0); lfo(rate, d, wob);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      const lvl = G(0);
      chain(withRasp(sum), ...tone, d, p, lvl, layerBus);
      return { gv, gc, gk, d, wob, lvl, sum };
    };
    // A: small, thin, bright, breathy.  B: larger, hollow and nasal, dark.
    const eA = elder('eAv', 'eAc', 'eAk', -0.45, 0.31, [F('highpass', 220, 0.7), F('peaking', 800, 1.0, -4), F('peaking', 3000, 1.0, 4), F('highshelf', 5000, null, 5), F('lowpass', 9000, 0.7)]);
    const eB = elder('eBv', 'eBc', 'eBk', 0.45, 0.43, [F('highpass', 150, 0.7), F('peaking', 900, 1.2, 6), F('peaking', 2600, 1.0, -5), F('lowpass', 3800, 0.7)]);
    const breathA = G(0.2); chain(ins.eAw, F('highpass', 1500, 0.7), breathA, eA.sum);

    // 3. Whisper: breathy copy of A, kept out of the drive.
    const wD = mkDelay(), wWob = G(0); lfo(0.23, wD, wWob);
    const wLvl = G(0);
    chain(ins.eAw, F('highpass', 900, 0.6), F('lowpass', 9000, 0.6), wD, wLvl, cleanBus);

    // 4. Low voice: the pitched-down double, centre, chesty.
    const lD = mkDelay(), lWob = G(0); lfo(0.19, lD, lWob);
    const lLvl = G(0);
    chain(withRasp(chain(ins.low, F('highpass', 55, 0.7))), F('lowshelf', 200, null, 4), F('peaking', 500, 1.0, 3), F('peaking', 2200, 1.0, -3), F('lowpass', 3500, 0.7), lD, lLvl, layerBus);

    // 5. Aggression (vocal effort) on the older voices and the low voice:
    //    the per-voice rasp above, then effort tilt (less low end, a lift
    //    centred on 2 kHz), harder compression with fast release, then onset
    //    emphasis so words land. Drive and compression glue the layers into
    //    one crowd. The layers are carved 6 dB (9 dB at full aggression)
    //    around 3.6 kHz, so the lead keeps that band for its consonants.
    const tiltLow = F('lowshelf', 450, null, 0), presence = F('peaking', 2000, 0.8, 0), carve = F('peaking', 3600, 1.0, -6);
    const aggSum = chain(layerBus, tiltLow, presence, carve);
    const driveIn = G(1), shaper = ctx.createWaveShaper(); shaper.oversample = '4x';
    const driveOut = G(1);
    const layerComp = comp(-26, 4, 6, 0.004, 0.14);
    const hitGain = G(1), hitDepth = G(0), hitDelay = mkDelay();
    chain(ins.hit, hitDelay, hitDepth, hitGain.gain);
    const layerGate = G(0), layerGateDelay = mkDelay();
    chain(ins.layerGate, layerGateDelay, layerGate.gain);
    const layerMake = G(1.6);
    const layersOut = chain(aggSum, driveIn, shaper, driveOut, F('lowpass', 9000, 0.6), layerComp, hitGain, layerGate, layerMake, F('lowpass', 10000, 0.7), F('lowpass', 10000, 0.7));
    layersOut.connect(wetBus); cleanBus.connect(wetBus);
    const layersToRoom = G(1); layersOut.connect(layersToRoom).connect(roomSend);

    // 6. Sub: one to two octaves down (aimed at ~42 Hz), only the sub kept,
    //    driven into a short resonant room, plus its own 60-180 Hz harmonics
    //    so small speakers still feel it, capped by its own limiter and gated
    //    by the voice so it starts and stops with the words.
    const subDrive = G(4), subShaper = ctx.createWaveShaper(); subShaper.curve = driveCurve(2.2); subShaper.oversample = '2x';
    const subRoom = ctx.createConvolver(); subRoom.normalize = false; subRoom.buffer = resonantRoomIR(ctx);
    const subSum = G(1), harmLvl = G(0.8);
    const subPre = chain(ins.sub, F('lowpass', 110, 0.7), F('lowpass', 110, 0.7), subDrive, subShaper);
    chain(subPre, subRoom, F('lowpass', 320, 0.7), F('highpass', 28, 0.7), F('highpass', 28, 0.7), subSum);
    const harmShaper = ctx.createWaveShaper(); harmShaper.curve = harmCurve(); harmShaper.oversample = '2x';
    chain(subPre, G(0.6), harmShaper, F('highpass', 60, 0.7), F('highpass', 60, 0.7), F('lowpass', 180, 0.7), F('lowpass', 180, 0.7), harmLvl, subSum);
    const subGate = G(0), gateDelay = mkDelay(); gateDelay.delayTime.value = 0.006;  // matches the limiter's look-ahead
    chain(ins.gate, gateDelay, subGate.gain);
    const subLvl = G(0);
    chain(subSum, comp(-20, 20, 0, 0.003, 0.06), G(0.75), subGate, subLvl, wetBus);

    // 7. Room: small and dark, low in the mix.
    const room = ctx.createConvolver(); room.buffer = smallRoomIR(ctx);
    const roomLvl = G(0);
    chain(roomSend, F('highpass', 250, 0.7), room, roomLvl, wetBus);

    // 8. Glue, output, safety.
    chain(wetBus, wetGain, glueBus);
    const glue = comp(-20, 2.5, 8, 0.008, 0.2);
    const outGain = G(1), limBus = G(1), rawGain = G(0);
    ins.dry.connect(rawGain); rawGain.connect(limBus);   // Dry compare: the untouched take, straight to the limiter
    const limiter = comp(-6, 20, 0, 0.001, 0.12);
    const ceiling = ctx.createWaveShaper(); ceiling.curve = ceilingCurve();
    chain(glueBus, glue, G(0.6), outGain, limBus, limiter, G(1.0), ceiling, destination);

    let fx = true, last = null, sources = [];
    const now = () => ctx.currentTime;
    function setParam(param, v, smooth) {
      if (smooth) param.setTargetAtTime(v, now(), 0.03);
      else param.value = v;
    }

    function set(p, opts) {
      last = p;
      const s = !(opts && opts.immediate);
      const t = syncTimes(p.sync);
      const c = p.croak / 100;
      const ag = (p.aggression || 0) / 100;
      [eA, eB].forEach((e, i) => {
        setParam(e.gv.gain, Math.cos(c * Math.PI / 2 * 0.9), s);
        setParam(e.gc.gain, Math.sin(c * Math.PI / 2) * 1.1, s);
        setParam(e.gk.gain, c * 0.45, s);
        setParam(e.d.delayTime, i ? t.elderB : t.elderA, s);
        setParam(e.wob.gain, t.wobble * (i ? 0.8 : 1), s);
        setParam(e.lvl.gain, db(p.elder) * (i ? 0.8 : 1), s);
      });
      setParam(wD.delayTime, t.whisper, s); setParam(wWob.gain, t.wobble, s);
      setParam(wLvl.gain, db(p.whisper) * 1.4, s);
      setParam(lD.delayTime, t.low, s); setParam(lWob.gain, t.wobble * 0.6, s);
      setParam(lLvl.gain, db(p.low), s);
      setParam(subLvl.gain, db(p.sub), s);
      // Aggression (0 = the layers as performed).
      setParam(tiltLow.gain, -6 * ag, s);
      setParam(presence.gain, 8 * ag, s);
      setParam(carve.gain, -6 - 3 * ag, s);
      rasps.forEach((r) => { setParam(r.drv.gain, 1 + 4 * ag, s); setParam(r.lvl.gain, 0.16 * ag, s); setParam(r.clean.gain, 1 - 0.15 * ag, s); });
      setParam(rough[0].gain, 0.35 * ag, s); setParam(rough[1].gain, 0.25 * ag, s);
      setParam(hitDepth.gain, 2.4 * ag, s);
      const lag = (t.elderA + t.elderB + t.low) / 3 + 0.001;   // layers' mean delay, measured alignment
      setParam(hitDelay.delayTime, lag, s);
      setParam(layerGateDelay.delayTime, lag, s);
      setParam(layerComp.threshold, -26 - 12 * ag, s);
      setParam(layerComp.ratio, 4 + 8 * ag, s);
      setParam(layerComp.knee, 6 - 3 * ag, s);
      setParam(layerComp.release, 0.14 - 0.08 * ag, s);
      // Slower attack with aggression lets the word's front through; low threshold, high ratio and fast release keep the rest dense.
      setParam(layerComp.attack, t.attack + 0.008 * ag, s);
      setParam(layerMake.gain, 1.6 * Math.pow(10, (AGG_MAKEUP_DB * ag) / 20), s);
      // Drive: curve changes are instant; small zipper risk only while dragging.
      const d = p.drive / 100;
      shaper.curve = driveCurve(1 + d * 6);
      setParam(driveIn.gain, 0.8 + d * 1.2, s);
      setParam(driveOut.gain, 1 / (1 + d * 0.9), s);
      setParam(roomLvl.gain, Math.pow(p.room / 100, 1.5) * 0.9, s);
      setParam(wetGain.gain, fx ? db(p.blend, -24) : 0, s);
      setParam(dryGain.gain, fx ? 2 * db(p.lead || 0, -24) : 0, s);
      setParam(rawGain.gain, fx ? 0 : 1, s);   // +6 dB makeup after the lead compressor
      setParam(outGain.gain, db(p.output, -99), s);
    }

    function setMode(isFx) { fx = isFx; if (last) set(last); }

    function start(offset, when) {
      stop();
      const at = when == null ? now() : when;
      sources = Object.keys(bufs).map((k) => {
        const s = ctx.createBufferSource(); s.buffer = bufs[k]; s.connect(ins[k]);
        s.start(at, offset || 0);
        return s;
      });
      return sources[0];
    }
    function setLoop(on) { sources.forEach((s) => { s.loop = on; }); }
    function stop() { sources.forEach((s) => { try { s.stop(); } catch (e) { /* not started */ } s.disconnect(); }); sources = []; }

    return { set, setMode, start, stop, setLoop };
  }

  async function renderOffline(layers, p) {
    const L = layers.dry.length, sr = layers.sampleRate;
    const ctx = new OfflineAudioContext(2, L, sr);
    const fade = ctx.createGain();
    fade.connect(ctx.destination);
    const end = L / sr;
    fade.gain.setValueAtTime(1, Math.max(0, end - 0.02));
    fade.gain.linearRampToValueAtTime(0, end);
    const g = buildGraph(ctx, layers, fade);
    g.set(p, { immediate: true });
    g.start(0, 0);
    return ctx.startRendering();
  }

  // ---------- WAV export (24-bit PCM) ----------
  function encodeWav(audioBuffer) {
    const ch = audioBuffer.numberOfChannels, L = audioBuffer.length, sr = audioBuffer.sampleRate;
    const bytes = 3, dataLen = L * ch * bytes;
    const buf = new ArrayBuffer(44 + dataLen), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * bytes, true); v.setUint16(32, ch * bytes, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, dataLen, true);
    const chans = []; for (let c = 0; c < ch; c++) chans.push(audioBuffer.getChannelData(c));
    let o = 44;
    for (let i = 0; i < L; i++) {
      for (let c = 0; c < ch; c++) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        let x = Math.round(s * 8388607);
        if (x < 0) x += 16777216;
        v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255);
        o += 3;
      }
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  root.VoiceEngine = { sibilanceEnvelope, hitEnvelope, gateEnvelope, resonantRoomIR, smallRoomIR, CONTROLS, PRESETS, CEILING, MAX_SECONDS, prepareInput, normalise, planLayers, autoShifts, syncTimes, buildGraph, renderOffline, encodeWav, db };
})(typeof self !== 'undefined' ? self : this);
