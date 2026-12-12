/* app.js: UI, recording, playback, export. */
(function () {
  'use strict';
  const E = window.VoiceEngine, D = window.VoiceDSP;
  const $ = (id) => document.getElementById(id);

  const LAYER_COLORS = { dry: '#e6e2d8', elder: '#c98f76', low: '#7f9db3', whisper: '#a9b896', sub: '#8a86b0' };

  const state = {
    ctx: null, input: null, layers: null, graph: null, graphOut: null,
    cache: new Map(), plan: null, version: 0,
    params: { ...E.PRESETS[0].p }, presetId: 'default',
    playing: false, startedAt: 0, offset: 0, loop: true, fx: true,
    envs: null, recorder: null,
  };

  // ---------- audio context (created on a user gesture for iOS) ----------
  function ensureCtx() {
    if (!state.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      state.ctx = new AC({ latencyHint: 'playback' });
    }
    if (state.ctx.state === 'suspended') state.ctx.resume();
    return state.ctx;
  }

  function decode(ctx, arrayBuffer) {
    return new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(arrayBuffer, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
  }

  // ---------- status ----------
  function status(msg, isError) {
    const el = $('status');
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
  }
  function progress(frac) {
    const p = $('progress');
    if (frac == null) { p.hidden = true; return; }
    p.hidden = false;
    $('progressBar').style.width = Math.round(frac * 100) + '%';
  }

  // ---------- layer rendering (worker, with main-thread fallback) ----------
  let worker = null;
  try { worker = new Worker('worker.js'); } catch (e) { worker = null; }

  function runJobs(jobs, onEach) {
    return new Promise((resolve, reject) => {
      if (!jobs.length) return resolve();
      const id = ++state.version;
      const input = state.input;
      if (worker) {
        const handler = (e) => {
          if (e.data.id !== id) return;
          state.cache.set(e.data.key, e.data.out);
          onEach(e.data.done, e.data.total);
          if (e.data.done === e.data.total) { worker.removeEventListener('message', handler); resolve(); }
        };
        worker.addEventListener('message', handler);
        worker.onerror = (err) => { worker.removeEventListener('message', handler); worker = null; runJobs(jobs, onEach).then(resolve, reject); err.preventDefault && err.preventDefault(); };
        worker.postMessage({ id, samples: input.samples, sampleRate: input.sampleRate, jobs });
      } else {
        // Fallback: one job per frame so the page can repaint the progress bar.
        let i = 0;
        const step = () => {
          const j = jobs[i];
          state.cache.set(j.key, D.renderJob(input.samples, input.sampleRate, j));
          onEach(++i, jobs.length);
          if (i < jobs.length) setTimeout(step, 0); else resolve();
        };
        setTimeout(step, 0);
      }
    });
  }

  let pending = null;
  async function updateLayers() {
    if (!state.input) return;
    if (pending) { pending.again = true; return pending.promise; }
    const job = { again: false };
    pending = job;
    job.promise = (async () => {
      do {
        job.again = false;
        const plan = E.planLayers(state.input.f0, state.params);
        const missing = plan.jobs.filter((j) => !state.cache.has(j.key));
        if (missing.length) {
          const t0 = performance.now();
          status('Rendering layers…');
          progress(0.04);
          await runJobs(missing, (done, total) => progress(done / total));
          progress(null);
          status(readyText(performance.now() - t0));
        }
        if (job.again) continue;
        state.plan = plan;
        const by = {}; plan.jobs.forEach((j) => { by[j.name] = state.cache.get(j.key); });
        // Keep only what the current plan uses.
        const keep = new Set(plan.jobs.map((j) => j.key));
        [...state.cache.keys()].forEach((k) => { if (!keep.has(k)) state.cache.delete(k); });
        state.layers = { sampleRate: state.input.sampleRate, dry: state.input.samples, elderA: by.elderA, elderB: by.elderB, low: by.low, sub: by.sub };
        rebuildGraph();
        computeEnvs();
        refreshReadouts();
      } while (job.again);
      pending = null;
    })();
    return job.promise;
  }

  function readyText(ms) {
    const inp = state.input;
    const f = inp.f0 ? `Your voice sits around ${Math.round(inp.f0)} Hz.` : 'No clear pitch found; using a middle setting.';
    return `${f} Layers ready${ms ? ` in ${(ms / 1000).toFixed(1)} s` : ''}.${inp.trimmed ? ' Clip cut to the first minute.' : ''}`;
  }

  // ---------- live graph ----------
  function rebuildGraph() {
    const ctx = ensureCtx();
    const pos = position();
    const wasPlaying = state.playing;
    const old = state.graph, oldOut = state.graphOut;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    state.graph = E.buildGraph(ctx, state.layers, out);
    state.graph.setMode(state.fx);
    state.graph.set(state.params, { immediate: true });
    state.graphOut = out;
    if (old) {
      oldOut.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      setTimeout(() => { old.stop(); oldOut.disconnect(); }, 120);
    }
    if (wasPlaying) {
      out.gain.value = 0;
      out.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
      startAt(pos);
    }
    $('playBtn').disabled = false;
    $('exportBtn').disabled = false;
  }

  function duration() { return state.input ? state.input.samples.length / state.input.sampleRate : 0; }
  function position() {
    if (!state.input) return 0;
    if (!state.playing) return state.offset;
    const t = state.ctx.currentTime - state.startedAt + state.offset;
    const d = duration();
    return state.loop ? t % d : Math.min(t, d);
  }

  function startAt(offset) {
    const ctx = ensureCtx();
    const g = state.graph;
    state.offset = offset;
    state.startedAt = ctx.currentTime + 0.03;
    const src = g.start(offset, state.startedAt);
    g.setLoop(state.loop);
    state.src = src;
    src.onended = () => { if (state.src === src && state.playing && !state.loop) stopPlayback(true); };
    state.playing = true;
    $('playBtn').classList.add('playing');
    $('playBtn').setAttribute('aria-label', 'Pause');
    tick();
  }

  function stopPlayback(toStart) {
    if (!state.playing) return;
    state.offset = toStart ? 0 : position();
    state.playing = false;
    if (state.graph) state.graph.stop();
    $('playBtn').classList.remove('playing');
    $('playBtn').setAttribute('aria-label', 'Play');
    draw();
  }

  // ---------- inputs ----------
  async function useBuffer(audioBuffer, label) {
    stopPlayback(true);
    state.offset = 0;
    state.cache.clear();
    state.input = E.prepareInput(audioBuffer);
    if (state.input.samples.length < state.input.sampleRate * 0.2) { status('That clip is too short. Use at least a quarter of a second.', true); return; }
    status(`Loaded ${label}.`);
    await updateLayers();
  }

  async function loadArrayBuffer(arrayBuffer, label) {
    const ctx = ensureCtx();
    let buf;
    try { buf = await decode(ctx, arrayBuffer); }
    catch (e) { status('This file could not be decoded. Try wav, mp3 or m4a.', true); return; }
    await useBuffer(buf, label);
  }

  $('fileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    ensureCtx();
    status('Reading the file…');
    await loadArrayBuffer(await f.arrayBuffer(), `“${f.name}”`);
    e.target.value = '';
  });

  $('demoBtn').addEventListener('click', async () => {
    const ctx = ensureCtx();
    const sr = ctx.sampleRate;
    const data = D.syntheticVoice(sr, 3.2, 112);
    const b = ctx.createBuffer(1, data.length, sr);
    b.copyToChannel(data, 0);
    await useBuffer(b, 'a synthetic test voice (a buzzy stand-in; your own voice sounds far better)');
  });

  // Recording
  $('recordBtn').addEventListener('click', async () => {
    ensureCtx();
    if (state.recorder) { state.recorder.stop(); return; }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      status('Recording needs a secure page (https or localhost). Loading a clip still works.', true);
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      status(e && e.name === 'NotAllowedError'
        ? 'Microphone access was refused. Allow it in the browser’s site settings, or load a clip instead.'
        : 'No microphone could be opened. Load a clip instead.', true);
      return;
    }
    stopPlayback(false);
    const rec = new MediaRecorder(stream);
    const chunks = [];
    const t0 = Date.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const timer = setInterval(() => {
      const s = (Date.now() - t0) / 1000;
      status(`Recording ${s.toFixed(1)} s. Tap Stop when done.`);
      if (s >= E.MAX_SECONDS) rec.stop();
    }, 100);
    rec.onstop = async () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      state.recorder = null;
      $('recordBtn').classList.remove('recording');
      $('recordBtn').querySelector('.label').textContent = 'Record';
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      status('Processing the take…');
      await loadArrayBuffer(await blob.arrayBuffer(), 'your take');
    };
    state.recorder = rec;
    rec.start();
    $('recordBtn').classList.add('recording');
    $('recordBtn').querySelector('.label').textContent = 'Stop';
    status('Recording. Say a short command, then tap Stop.');
  });

  // ---------- transport ----------
  $('playBtn').addEventListener('click', () => {
    if (!state.graph) return;
    ensureCtx();
    if (state.playing) stopPlayback(false);
    else startAt(state.offset >= duration() - 0.01 ? 0 : state.offset);
  });
  function setFx(on) {
    state.fx = on;
    $('abFx').classList.toggle('on', on); $('abFx').setAttribute('aria-checked', on);
    $('abDry').classList.toggle('on', !on); $('abDry').setAttribute('aria-checked', !on);
    if (state.graph) state.graph.setMode(on);
    draw();
  }
  $('abFx').addEventListener('click', () => setFx(true));
  $('abDry').addEventListener('click', () => setFx(false));
  $('loopBtn').addEventListener('click', () => {
    state.loop = !state.loop;
    $('loopBtn').setAttribute('aria-pressed', state.loop);
    if (state.playing) { const p = position(); stopPlayback(false); startAt(p); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|BUTTON|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('playBtn').click(); }
  });

  $('exportBtn').addEventListener('click', async () => {
    if (!state.layers) return;
    const btn = $('exportBtn');
    btn.disabled = true;
    status('Rendering the WAV…');
    try {
      const out = await E.renderOffline(state.layers, state.params);
      const url = URL.createObjectURL(E.encodeWav(out));
      const a = document.createElement('a');
      a.href = url; a.download = `the-voice-${state.presetId || 'custom'}.wav`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status(`Exported ${out.duration.toFixed(1)} s, 24-bit WAV at ${out.sampleRate} Hz.`);
    } catch (e) {
      status('The export failed: ' + (e && e.message ? e.message : e), true);
    }
    btn.disabled = false;
  });

  // ---------- controls ----------
  const inputs = {};
  function presetValue(id) {
    const p = E.PRESETS.find((x) => x.id === state.presetId);
    return (p ? p.p : E.PRESETS[0].p)[id];
  }

  function fmt(c, v) {
    if (c.unit === 'dB') return v <= c.min ? 'off' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
    if (c.id === 'sync') {
      const ms = Math.round(E.syncTimes(v).elderA * 1000);
      return v >= 100 ? 'locked' : ms < 20 ? `${ms} ms, tight` : `${ms} ms late`;
    }
    if (c.unit === 'st') {
      const sh = state.plan && state.plan.shifts;
      if (sh && c.id === 'pitch') return `${signed(sh.elder)} st`;
      if (sh && c.id === 'lowPitch') return `${signed(sh.low)} st`;
      if (sh && c.id === 'age') return `${signed(Math.round(sh.elderFormant * 10) / 10)} st`;
      return `${signed(v)} st`;
    }
    return `${Math.round(v)}${c.unit}`;
  }
  const signed = (v) => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0');

  function buildControls() {
    const wrap = $('groups');
    const groups = {};
    E.CONTROLS.forEach((c) => {
      if (!groups[c.group]) {
        const fs = document.createElement('fieldset');
        fs.className = 'group';
        fs.innerHTML = `<legend>${c.group}</legend>`;
        wrap.appendChild(fs);
        groups[c.group] = fs;
      }
      const row = document.createElement('div');
      row.className = 'ctl';
      const id = 'c-' + c.id;
      row.innerHTML = `<div class="ctl-head"><label class="ctl-name" for="${id}">${c.color ? `<span class="swatch" style="background:${LAYER_COLORS[c.color]}"></span>` : ''}${c.label}</label><output class="ctl-val" for="${id}"></output></div>` +
        `<input type="range" id="${id}" min="${c.min}" max="${c.max}" step="${c.step}">` +
        (c.lo ? `<div class="ctl-ends" aria-hidden="true"><span>${c.lo}</span><span>${c.hi}</span></div>` : '');
      groups[c.group].appendChild(row);
      const input = row.querySelector('input');
      const out = row.querySelector('output');
      if (c.color) input.style.setProperty('--c', LAYER_COLORS[c.color]);
      inputs[c.id] = { input, out, c };
      input.addEventListener('input', () => {
        state.params[c.id] = parseFloat(input.value);
        markEdited();
        onParam(c);
      });
      // Reset to preset value on double-click / double-tap of the name.
      const name = row.querySelector('.ctl-name');
      let lastTap = 0;
      const reset = (e) => { e.preventDefault(); state.params[c.id] = presetValue(c.id); syncInput(c.id); onParam(c); };
      name.addEventListener('dblclick', reset);
      name.addEventListener('touchend', (e) => { const t = Date.now(); if (t - lastTap < 350) reset(e); lastTap = t; });
    });
  }

  function syncInput(id) {
    const { input, out, c } = inputs[id];
    input.value = state.params[id];
    input.style.setProperty('--fill', ((state.params[id] - c.min) / (c.max - c.min)) * 100 + '%');
    out.textContent = fmt(c, state.params[id]);
  }
  function refreshReadouts() { Object.keys(inputs).forEach(syncInput); }

  // True when the current settings need different pitch-shifted layers
  // (pitch controls, or aggression crossing the point where the older
  // voices are pushed up a semitone).
  function planChanged() {
    if (!state.input || !state.plan) return false;
    const keys = (pl) => pl.jobs.map((j) => j.key).join(',');
    return keys(E.planLayers(state.input.f0, state.params)) !== keys(state.plan);
  }

  let offlineTimer = null;
  function onParam(c) {
    syncInput(c.id);
    if (!c.offline && state.graph) state.graph.set(state.params);
    if (c.offline || planChanged()) {
      clearTimeout(offlineTimer);
      offlineTimer = setTimeout(updateLayers, 220);
    }
    draw();
  }

  function buildPresets() {
    const wrap = $('presets');
    E.PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'preset'; b.setAttribute('role', 'radio'); b.dataset.id = p.id;
      b.innerHTML = `${p.name}<small>${p.note}</small>`;
      b.addEventListener('click', () => applyPreset(p.id));
      wrap.appendChild(b);
    });
  }
  function markPresets() {
    document.querySelectorAll('.preset').forEach((b) => b.setAttribute('aria-checked', b.dataset.id === state.presetId));
  }
  function markEdited() {
    if (!state.presetId) return;
    const p = E.PRESETS.find((x) => x.id === state.presetId);
    const same = Object.keys(p.p).every((k) => p.p[k] === state.params[k]);
    if (!same) document.querySelector(`.preset[data-id="${state.presetId}"]`).classList.add('edited');
  }
  function applyPreset(id) {
    const p = E.PRESETS.find((x) => x.id === id);
    state.presetId = id;
    state.params = { ...p.p };
    const offlineChanged = planChanged();
    document.querySelectorAll('.preset').forEach((b) => b.classList.remove('edited'));
    markPresets();
    refreshReadouts();
    if (state.graph) state.graph.set(state.params);
    if (offlineChanged) updateLayers();
    draw();
  }

  // ---------- strata display ----------
  const canvas = $('strataCanvas');
  const g2 = canvas.getContext('2d');

  function envelope(arr, n) {
    const out = new Float32Array(n);
    const step = arr.length / n;
    let mx = 1e-9;
    for (let i = 0; i < n; i++) {
      let s = 0; const a = Math.floor(i * step), b = Math.floor((i + 1) * step);
      for (let j = a; j < b; j++) s += arr[j] * arr[j];
      out[i] = Math.sqrt(s / Math.max(1, b - a));
      mx = Math.max(mx, out[i]);
    }
    for (let i = 0; i < n; i++) out[i] = Math.pow(out[i] / mx, 0.6);
    return out;
  }
  function computeEnvs() {
    const L = state.layers, n = 600;
    state.envs = { dry: envelope(L.dry, n), elder: envelope(L.elderA.croak, n), low: envelope(L.low.voiced, n), whisper: envelope(L.elderA.whisper, n), sub: envelope(L.sub.voiced, n) };
    draw();
  }

  function draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    g2.setTransform(dpr, 0, 0, dpr, 0, 0);
    g2.clearRect(0, 0, W, H);
    const rows = [
      { k: 'dry', label: 'Your voice', lvl: 1, d: 0 },
      { k: 'elder', label: 'Older voices', lvl: E.db(state.params.elder) * 1.6, d: 'elderA' },
      { k: 'low', label: 'Low voice', lvl: E.db(state.params.low) * 1.6, d: 'low' },
      { k: 'whisper', label: 'Whisper', lvl: E.db(state.params.whisper) * 2.2, d: 'whisper' },
      { k: 'sub', label: 'Sub', lvl: E.db(state.params.sub) * 1.4, d: 0 },
    ];
    const padL = 14, padR = 14, top = 10, rowH = (H - top - 8) / rows.length;
    const plotW = W - padL - padR;
    const dur = duration();
    const t = E.syncTimes(state.params.sync);
    const wet = state.fx ? Math.min(1, E.db(state.params.blend, -24)) : 0;
    g2.font = '12px ' + getComputedStyle(document.body).fontFamily;
    g2.textBaseline = 'top';
    rows.forEach((r, i) => {
      const y0 = top + i * rowH, mid = y0 + 16 + (rowH - 16) / 2, amp = Math.max(4, (rowH - 20) / 2);
      const on = i === 0 ? 1 : Math.min(1, r.lvl) * wet;
      g2.fillStyle = 'rgba(230,226,216,0.45)';
      g2.fillText(r.label, padL + 8, y0 + 2);
      g2.strokeStyle = 'rgba(230,226,216,0.08)';
      g2.beginPath(); g2.moveTo(padL, mid + 0.5); g2.lineTo(W - padR, mid + 0.5); g2.stroke();
      if (!state.envs) return;
      const env = state.envs[r.k];
      const shift = dur && r.d ? (t[r.d] / dur) * plotW : 0;
      g2.globalAlpha = 0.16 + 0.84 * on;
      g2.fillStyle = LAYER_COLORS[r.k];
      g2.beginPath();
      const n = env.length;
      for (let j = 0; j < n; j++) { const x = padL + shift + (j / (n - 1)) * plotW; if (x > W - padR) break; g2.lineTo(x, mid - env[j] * amp * (0.35 + 0.65 * on)); }
      for (let j = n - 1; j >= 0; j--) { const x = padL + shift + (j / (n - 1)) * plotW; if (x > W - padR) continue; g2.lineTo(x, mid + env[j] * amp * (0.35 + 0.65 * on)); }
      g2.closePath(); g2.fill();
      g2.globalAlpha = 1;
    });
    if (state.input) {
      const x = padL + (position() / dur) * plotW;
      g2.fillStyle = '#e6e2d8';
      g2.fillRect(Math.round(x), top, 1.5, H - top - 8);
    }
    $('time').textContent = fmtTime(position());
  }
  const fmtTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

  function tick() { draw(); if (state.playing) requestAnimationFrame(tick); }

  canvas.addEventListener('pointerdown', (e) => {
    if (!state.input) return;
    const r = canvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - r.left - 14) / (r.width - 28)));
    const pos = frac * duration();
    if (state.playing) { stopPlayback(false); startAt(pos); } else { state.offset = pos; draw(); }
  });
  window.addEventListener('resize', draw);

  // ---------- init ----------
  buildPresets();
  buildControls();
  markPresets();
  refreshReadouts();
  draw();

  // Hooks for automated checks (harmless in normal use).
  window.__theVoice = {
    state,
    async loadArrayBuffer(ab) { await loadArrayBuffer(ab, 'test clip'); },
    applyPreset,
    async render(id) { if (id) applyPreset(id); await updateLayers(); return E.renderOffline(state.layers, state.params); },
  };
})();
