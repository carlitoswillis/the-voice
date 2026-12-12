# The Voice

A small browser tool that puts a yelling crowd of older voices, a pitched-down double and a room-shaking sub under your own voice. It is static, plain HTML/CSS/JS on the Web Audio API, with no dependencies and nothing uploaded. Background and sources: [RESEARCH.md](RESEARCH.md).

## Run it locally

```sh
cd the-voice
python3 -m http.server 8000
```

Open <http://localhost:8000/>. Serve it rather than opening `index.html` as a file: the layer renderer runs in a Web Worker, and browsers block workers on `file://`.

Every path is relative, so the folder also works from a subpath such as `https://example.github.io/the-voice/`.

## Use

1. **Record** (mic) or **Load a clip** (wav, mp3, m4a; up to 60 s). Short spoken commands work best. **Use a test voice** loads a synthetic buzz, good only for checking that sound comes out.
2. Press play. **Effect / Dry** compares the two. Tap the layer view to move the playhead. Space bar plays and pauses.
3. Pick a preset or move the controls. Levels, aggression, croak, sync, drive, room, lead, layers and output change live. Pitch, formant and low pitch re-render the layers in the background (about a second per few seconds of audio), and so does aggression when it crosses 50 %, where the older voices go up a semitone.
4. **Export WAV** renders 24-bit stereo at the clip's sample rate, the same length as the input.

The pitch controls are offsets. The older voices aim at about 175 Hz and the low voice at a deep male range, both measured from your voice, so a high or a low voice both get sensible intervals. The readouts show the actual interval.

## Open it from a phone

Browsers allow the microphone only on `https://` pages or on `localhost`. A phone on the same Wi-Fi opening `http://<computer-ip>:8000` can load clips but **cannot record**.

For recording from the phone, serve the page over HTTPS. One private route is your Tailscale tailnet:

1. Start the local server as above (port 8000).
2. On the computer, run `tailscale serve --bg 8000`. This proxies the port at `https://<machine-name>.<tailnet>.ts.net/`, with a certificate, visible only to devices on your tailnet. Check `tailscale serve status` for the URL. `tailscale serve --https=443 off` (or `tailscale serve reset`) stops it.
3. Open that URL on the phone while it is signed in to the same tailnet.

This is described here, not set up. It needs HTTPS certificates enabled for the tailnet in the Tailscale admin console. Do not use `tailscale funnel`, which makes the page public.

iPhone notes: sound starts only after a tap (the app creates its audio engine on your first tap). If you hear nothing, check the ring/silent switch, because iOS mutes Web Audio in silent mode. If you refuse the microphone, loading a clip still works. You can turn access back on under Settings > Safari > Microphone, or in the page's "aA" menu.

## Files

- `index.html`, `style.css`: page and layout
- `app.js`: UI, recording, playback, export
- `engine.js`: the signal chain (one graph for live playback and export), presets, WAV encoder
- `dsp.js`: phase-vocoder pitch shift with formant control, pitch detection, croak and crackle textures, per-layer pitch movement
- `worker.js`: runs `dsp.js` off the main thread
- `research/`: long-form research notes; `RESEARCH.md` is the summary
