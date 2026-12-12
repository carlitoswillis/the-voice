/* worker.js: runs the pitch/formant layer renders off the main thread. */
importScripts('dsp.js');

self.onmessage = (e) => {
  const { id, samples, sampleRate, jobs } = e.data;
  jobs.forEach((job, i) => {
    const out = self.VoiceDSP.renderJob(samples, sampleRate, job);
    const transfer = Object.values(out).filter(Boolean).map((a) => a.buffer);
    self.postMessage({ id, key: job.key, out, done: i + 1, total: jobs.length }, transfer);
  });
};
