/* worker.js: runs the pitch/formant layer renders off the main thread. */
importScripts('dsp.js');

self.onmessage = (e) => {
  const { id, samples, sampleRate, jobs } = e.data;
  jobs.forEach((job, i) => {
    const out = runJob(samples, sampleRate, job);
    const transfer = Object.values(out).filter(Boolean).map((a) => a.buffer);
    self.postMessage({ id, key: job.key, out, done: i + 1, total: jobs.length }, transfer);
  });
};

function runJob(samples, sampleRate, job) {
  const r = self.VoiceDSP.pitchShift(samples, sampleRate, job.semis, {
    formant: job.formant, whisper: !!job.whisper, keepEnvelope: job.keepEnvelope !== false, seed: job.seed,
  });
  return {
    voiced: r.voiced,
    whisper: r.whisper,
    croak: job.croak ? self.VoiceDSP.croak(r.voiced, sampleRate, job.seed || 777) : null,
  };
}
