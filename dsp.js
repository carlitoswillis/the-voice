/*
 * dsp.js: time-preserving pitch and formant shifting, written from scratch.
 *
 * Method: a phase vocoder with identity phase locking time-stretches the
 * signal by the pitch ratio r, then the result is resampled by r, which
 * restores the original duration and moves the pitch by r. Formants are
 * handled in the stretch stage: a cepstral spectral envelope is measured per
 * frame and the bins are re-weighted so that, after resampling, the envelope
 * lands at (original envelope scaled by formantRatio). Frames are centred so
 * the output is sample-aligned with the input (no added latency).
 *
 * Works in the browser (window.VoiceDSP) and in node (module.exports).
 */
(function (root) {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const tables = new Map();

  function fftTables(n) {
    let t = tables.get(n);
    if (t) return t;
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(TWO_PI * i / n); sin[i] = Math.sin(TWO_PI * i / n); }
    const rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      rev[i] = j;
    }
    t = { cos, sin, rev };
    tables.set(n, t);
    return t;
  }

  // In-place complex radix-2 FFT. inverse=true scales by 1/n.
  function fft(re, im, inverse) {
    const n = re.length;
    const { cos, sin, rev } = fftTables(n);
    for (let i = 1; i < n; i++) {
      const j = rev[i];
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step], wi = sgn * sin[k * step];
          const a = i + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  function princarg(p) { return p - TWO_PI * Math.round(p / TWO_PI); }

  // Small deterministic PRNG so renders are repeatable.
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  }

  /**
   * pitchShift(input, sampleRate, semitones, options) -> { voiced, whisper }
   * options.formant  : formant ratio (1 = keep the original formants)
   * options.whisper  : also return a random-phase (breathy) version
   * options.voiced   : return the normal version (default true)
   * options.fftSize  : default 2048 (4096 above 64 kHz)
   * Both outputs have exactly input.length samples.
   */
  function pitchShift(input, sampleRate, semitones, options) {
    const opt = options || {};
    const formant = opt.formant || 1;
    const keepEnvelope = opt.keepEnvelope !== false; // false: formants move with pitch (tape style)
    const wantVoiced = opt.voiced !== false;
    const wantWhisper = !!opt.whisper;
    const N = opt.fftSize || (sampleRate > 64000 ? 4096 : 2048);
    const half = N >> 1;
    const r = Math.pow(2, semitones / 12); // pitch ratio = stretch factor
    // Synthesis hop: 75 % overlap, made denser for downward shifts so the
    // analysis hop (Hs / r) never exceeds N / 4 (keeps phase estimates valid).
    const Hs = Math.max(16, Math.round((N >> 2) * Math.min(1, r)));
    const Ha = Hs / r;                     // analysis hop (fractional)
    const L = input.length;
    const random = rng(opt.seed || 12345);

    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / N);

    const frames = Math.ceil(L / Ha) + 2;
    const pad = N;
    const stretchLen = frames * Hs + 2 * pad;
    const outV = wantVoiced ? new Float64Array(stretchLen) : null;
    const outW = wantWhisper ? new Float64Array(stretchLen) : null;
    const norm = new Float64Array(stretchLen);

    // Cepstral lifter: keep quefrencies below ~1 ms (under any voice's pitch period).
    const lifter = Math.max(8, Math.round(sampleRate * 0.0009));
    const envScale = r / formant;          // read envelope at k * r / formant
    const cutoff = r > 1 ? Math.floor(half / r * 0.97) : half; // anti-alias for the resample

    const re = new Float64Array(N), im = new Float64Array(N);
    const cre = new Float64Array(N), cim = new Float64Array(N);
    const mag = new Float64Array(half + 1), ph = new Float64Array(half + 1);
    const prevPh = new Float64Array(half + 1), synPh = new Float64Array(half + 1);
    const omega = new Float64Array(half + 1), logEnv = new Float64Array(half + 1);
    const gain = new Float64Array(half + 1);
    const peakOf = new Int32Array(half + 1);
    const peakPh = new Float64Array(half + 1);
    let prevPos = 0;

    for (let f = 0; f < frames; f++) {
      const centre = Math.round(f * Ha);
      const start = centre - half;
      for (let i = 0; i < N; i++) {
        const idx = start + i;
        re[i] = (idx >= 0 && idx < L ? input[idx] : 0) * win[i];
        im[i] = 0;
      }
      fft(re, im, false);
      let maxMag = 0;
      for (let k = 0; k <= half; k++) {
        mag[k] = Math.hypot(re[k], im[k]);
        ph[k] = Math.atan2(im[k], re[k]);
        if (mag[k] > maxMag) maxMag = mag[k];
      }
      const outPos = f * Hs + pad - half;
      if (maxMag < 1e-9) {
        // Silent frame: keep phases running, add only to the normaliser.
        for (let i = 0; i < N; i++) norm[outPos + i] += win[i] * win[i];
        for (let k = 0; k <= half; k++) prevPh[k] = ph[k];
        prevPos = centre;
        continue;
      }

      // True frequency per bin (rad/sample).
      const dt = f === 0 ? 0 : centre - prevPos;
      for (let k = 0; k <= half; k++) {
        const bin = TWO_PI * k / N;
        if (dt > 0) omega[k] = bin + princarg(ph[k] - prevPh[k] - bin * dt) / dt;
        else omega[k] = bin;
        prevPh[k] = ph[k];
      }
      prevPos = centre;

      // Spectral envelope via the real cepstrum.
      if (!keepEnvelope) gain.fill(1);
      else {
        for (let k = 0; k <= half; k++) {
          const lm = Math.log(mag[k] + 1e-9 * maxMag + 1e-12);
          cre[k] = lm; cim[k] = 0;
          if (k > 0 && k < half) { cre[N - k] = lm; cim[N - k] = 0; }
        }
        fft(cre, cim, true);
        for (let q = lifter + 1; q < N - lifter; q++) { cre[q] = 0; cim[q] = 0; }
        fft(cre, cim, false);
        for (let k = 0; k <= half; k++) logEnv[k] = cre[k];
        for (let k = 0; k <= half && keepEnvelope; k++) {
          const src = k * envScale;
          let le;
          if (src >= half) le = logEnv[half] - 6;
          else { const i0 = Math.floor(src), fr = src - i0; le = logEnv[i0] * (1 - fr) + logEnv[i0 + 1] * fr; }
          let g = Math.exp(le - logEnv[k]);
          if (g > 8) g = 8;
          gain[k] = g;
        }
      }
      for (let k = cutoff + 1; k <= half; k++) gain[k] = 0;

      // Identity phase locking: peaks advance by their true frequency,
      // other bins keep their phase offset to the nearest peak.
      if (wantVoiced) {
        if (f === 0) {
          for (let k = 0; k <= half; k++) synPh[k] = ph[k];
        } else {
          const peaks = [];
          for (let k = 1; k < half; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) peaks.push(k);
          if (peaks.length === 0) peaks.push(0);
          let p = 0;
          for (let k = 0; k <= half; k++) {
            while (p < peaks.length - 1 && Math.abs(peaks[p + 1] - k) < Math.abs(peaks[p] - k)) p++;
            peakOf[k] = peaks[p];
          }
          for (const kp of peaks) peakPh[kp] = synPh[kp] + Hs * omega[kp];
          for (let k = 0; k <= half; k++) {
            const kp = peakOf[k];
            synPh[k] = peakPh[kp] + (ph[k] - ph[kp]);
          }
        }
        for (let k = 0; k <= half; k++) {
          const m = mag[k] * gain[k];
          re[k] = m * Math.cos(synPh[k]); im[k] = m * Math.sin(synPh[k]);
          if (k > 0 && k < half) { re[N - k] = re[k]; im[N - k] = -im[k]; }
        }
        im[0] = 0; im[half] = 0;
        fft(re, im, true);
        for (let i = 0; i < N; i++) outV[outPos + i] += re[i] * win[i];
      }
      if (wantWhisper) {
        for (let k = 0; k <= half; k++) {
          const m = mag[k] * gain[k];
          const a = random() * TWO_PI;
          re[k] = m * Math.cos(a); im[k] = m * Math.sin(a);
          if (k > 0 && k < half) { re[N - k] = re[k]; im[N - k] = -im[k]; }
        }
        im[0] = 0; im[half] = 0;
        fft(re, im, true);
        for (let i = 0; i < N; i++) outW[outPos + i] += re[i] * win[i];
      }
      for (let i = 0; i < N; i++) norm[outPos + i] += win[i] * win[i];
    }

    // Overlap-add normalisation (Hann^2 at 75 % sums to 1.5 in steady state).
    for (let i = 0; i < stretchLen; i++) {
      const d = Math.max(norm[i], 0.75);
      if (outV) outV[i] /= d;
      if (outW) outW[i] /= d;
    }

    // Resample by r back to the original length (4-point cubic Hermite).
    // Output sample n reads stretched position n * r (+ pad).
    function resample(src) {
      const out = new Float32Array(L);
      for (let n = 0; n < L; n++) {
        const pos = n * r + pad;
        const i = Math.floor(pos), t = pos - i;
        const y0 = src[i - 1] || 0, y1 = src[i] || 0, y2 = src[i + 1] || 0, y3 = src[i + 2] || 0;
        const c1 = 0.5 * (y2 - y0);
        const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
        const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
        out[n] = ((c3 * t + c2) * t + c1) * t + y1;
      }
      return out;
    }
    function scale(a, g) { for (let i = 0; i < a.length; i++) a[i] *= g; return a; }
    return {
      voiced: outV ? resample(outV) : null,
      // Random phases add incoherently: x2 brings the whisper up to the voiced level.
      whisper: outW ? scale(resample(outW), 2 * Math.sqrt((N >> 2) / Hs)) : null,
    };
  }

  // Synthetic test voice: glottal pulses with vibrato and a falling contour,
  // through three vowel formant resonators. Used for the demo button and tests.
  function syntheticVoice(sampleRate, seconds, f0) {
    const L = Math.round(sampleRate * seconds);
    const out = new Float32Array(L);
    const base = f0 || 110;
    let phase = 0;
    const vowels = [[700, 1220, 2600], [400, 2000, 2550], [500, 900, 2400], [300, 870, 2250]];
    const res = [0, 1, 2].map(() => ({ y1: 0, y2: 0 }));
    for (let n = 0; n < L; n++) {
      const t = n / sampleRate;
      const syll = Math.floor(t / 0.42);
      const inSyll = (t % 0.42) / 0.42;
      const env = Math.sin(Math.PI * Math.min(1, inSyll * 1.15)) ** 0.6 * (inSyll < 0.87 ? 1 : 0);
      const f = base * (1 + 0.15 * Math.sin(syll * 1.7)) * (1 + 0.006 * Math.sin(TWO_PI * 5.5 * t));
      phase += f / sampleRate;
      let src = 0;
      if (phase >= 1) { phase -= 1; src = 1; }
      const v = vowels[syll % vowels.length];
      let y = 0;
      for (let j = 0; j < 3; j++) {
        const fc = v[j], bw = 80 + 40 * j;
        const R = Math.exp(-Math.PI * bw / sampleRate);
        const a1 = 2 * R * Math.cos(TWO_PI * fc / sampleRate), a2 = -R * R;
        const s = res[j];
        const o = (1 - R) * src + a1 * s.y1 + a2 * s.y2;
        s.y2 = s.y1; s.y1 = o;
        y += o * (j === 0 ? 1 : j === 1 ? 0.6 : 0.3);
      }
      out[n] = y * env;
    }
    let peak = 0;
    for (let n = 0; n < L; n++) peak = Math.max(peak, Math.abs(out[n]));
    for (let n = 0; n < L; n++) out[n] *= 0.7 / (peak || 1);
    return out;
  }

  /**
   * analyseF0(samples, sampleRate) -> { median, frames:[{t,f0}] }
   * Normalised autocorrelation on a 12 kHz copy, 40 ms frames every 20 ms,
   * 60-500 Hz. Unvoiced or quiet frames are skipped. median is 0 if none.
   */
  function analyseF0(x, sr) {
    const D = Math.max(1, Math.round(sr / 12000)), fs = sr / D;
    const M = Math.floor(x.length / D), y = new Float32Array(M);
    let a = 0, b = 0;
    const c = Math.exp(-TWO_PI * 2500 / sr);
    for (let i = 0, j = 0; j < M; i++) {
      a = a * c + (1 - c) * (x[i] || 0); b = b * c + (1 - c) * a;
      if (i % D === D - 1) y[j++] = b;
    }
    const W = Math.round(fs * 0.04), hop = Math.round(fs * 0.02);
    const minLag = Math.floor(fs / 500), maxLag = Math.ceil(fs / 60);
    let gsum = 0; for (let i = 0; i < M; i++) gsum += y[i] * y[i];
    const grms = Math.sqrt(gsum / (M || 1));
    const frames = [];
    for (let s = 0; s + W + maxLag < M; s += hop) {
      let e0 = 0; for (let i = 0; i < W; i++) e0 += y[s + i] * y[s + i];
      if (Math.sqrt(e0 / W) < grms * 0.3) continue;
      let best = 0, bestLag = 0;
      const nc = new Float32Array(maxLag + 2);
      for (let lag = minLag; lag <= maxLag + 1; lag++) {
        let r = 0, e1 = 0;
        for (let i = 0; i < W; i++) { const v = y[s + i + lag]; r += y[s + i] * v; e1 += v * v; }
        nc[lag] = r / Math.sqrt(e0 * e1 + 1e-12);
      }
      // First strong peak (avoids octave-down errors).
      let gmax = 0; for (let lag = minLag; lag <= maxLag; lag++) gmax = Math.max(gmax, nc[lag]);
      for (let lag = minLag + 1; lag <= maxLag; lag++) {
        if (nc[lag] >= nc[lag - 1] && nc[lag] >= nc[lag + 1] && nc[lag] > 0.85 * gmax) { best = nc[lag]; bestLag = lag; break; }
      }
      if (best < 0.6 || !bestLag) continue;
      const p0 = nc[bestLag - 1], p1 = nc[bestLag], p2 = nc[bestLag + 1];
      const d = (p0 - p2) / (2 * (p0 - 2 * p1 + p2) || 1);
      frames.push({ t: (s + W / 2) / fs, f0: fs / (bestLag + (Math.abs(d) < 1 ? d : 0)) });
    }
    const sorted = frames.map((f) => f.f0).sort((p, q) => p - q);
    return { median: sorted.length ? sorted[sorted.length >> 1] : 0, frames };
  }

  /**
   * croak(voiced, sampleRate, seed) -> Float32Array
   * Vocal-fry style roughness: the voice is gated by an irregular train of
   * glottal-like pulses at 30-75 Hz with random spacing and height, so it
   * rattles like a creaky older voice. RMS is matched to the input.
   */
  function croak(x, sr, seed) {
    const random = rng(seed || 777);
    const L = x.length, out = new Float32Array(L);
    let n = 0;
    while (n < L) {
      const T = Math.round(sr * (0.013 + random() * 0.02));     // 13-33 ms
      const amp = 0.45 + random() * 0.85;
      const tau = T * (0.25 + random() * 0.2);
      const rise = Math.max(1, Math.round(sr * 0.0008));
      for (let i = 0; i < T && n + i < L; i++) {
        const e = i < rise ? i / rise : Math.exp(-(i - rise) / tau);
        out[n + i] = x[n + i] * (0.12 + amp * e);
      }
      n += T;
    }
    let si = 0, so = 0;
    for (let i = 0; i < L; i++) { si += x[i] * x[i]; so += out[i] * out[i]; }
    const g = so > 0 ? Math.sqrt(si / so) : 1;
    for (let i = 0; i < L; i++) out[i] *= g;
    return out;
  }

  const api = { fft, pitchShift, syntheticVoice, analyseF0, croak };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VoiceDSP = api;
})(typeof self !== 'undefined' ? self : this);
