# How the films built the Voice, and what the app takes from it

Short synthesis, 2026-12-11. The long-form notes, with every source and what could and could not be read, are in [research/](research/). Pages were read through a fetch tool that returns extracts, so quotes may differ slightly from the page wording. No audio or video was played.

Labels: **Maker** = a member of the sound team, director or mixer, in their own words as printed. **Secondary** = a journalist's paraphrase, a blog, or a different production.

## Ingredients and how they sound

### 1. Performance, not a plug-in, on the lead voice
- Maker (Mangini): "electronically processing the Voice was not going to yield a satisfying result" ([Entertainment Weekly via Yahoo, Oct 2021](https://www.yahoo.com/news/sound-sand-hans-zimmer-dune-171727543.html)). The first processed demos (pitch shifting, time stretching, EQ) failed: "None of them felt human or powerful"; "the answer was going to be in performance" ([Tonebenders #177, transcript p.2](https://tonebenderspodcast.com/177-the-sound-of-dune/2/)).
- Maker (Villeneuve): the user should be "channeling ancient voice inside yourself"; "very ancient, powerful grandmothers" (Vanity Fair, quoted by [Showbiz Cheat Sheet](https://www.cheatsheet.com/news/how-dune-created-the-voice-scenes-without-help-cgi.html), secondhand).

### 2. Ancestor layers: older women with croaky, smoky voices
- Maker (Green): "croaky, smoky female voices" ([Variety, Jan 2022](https://www.yahoo.com/entertainment/dune-sound-designers-built-universe-150029766.html)); "an ancient, sort of crackly voice which carries the ancestors" ([TheWrap, Jan 2022](https://thewrap.com/dune-sound-mark-mangini-giant-worm-magic-voice)).
- Maker (Mangini): "two or three really gifted women", leaning on Jean Gilpin, "the embodiment of our ancient voice" (Tonebenders). His blog: the ancient voice overlays or replaces the speaker, with "witchy bubbles" around it and a subharmonic carrier tone riding with the voice ([Mangini blog, Nov 2021](https://markmangini.com/Mark_Mangini/Blog/Entries/2021/11/1_Dune_-_The_Voice.html)).
- Secondary: three older women (Marianne Faithfull, Jean Gilpin, Ellen Dubin) layered over the actors; the actor is heard first, then the women (Variety; [NYT via Artdaily](https://artdaily.com/news/144697/The-secret-sounds-of--Dune---Rice-Krispies-and-Marianne-Faithfull)).

### 3. The sub: pitched down two octaves, played into a resonant room
- Maker (Green): "the first thing I tried was... pitching it down a couple of octaves", keeping only the sub, then playing it through a subwoofer in a room and recording the room, so the room resonates (Tonebenders). On the method: it "enhances the resonance of the bass, and you also hear something of the shaking of the room" ([No Film School, Jul 2022](https://nofilmschool.com/dune-oscar-winning-sound-design)).
- Secondary: bass raised "to the point that the room rattles" (No Film School; [student blog](https://harrycharltonssoundnotes.myblog.arts.ac.uk/2022/01/07/sound-of-dune-2021)). The Lee "Scratch" Perry attribution comes only from these write-ups.

### 4. Sync as skill
- Maker (Green, crediting Villeneuve and editor Joe Walker): "slipping the sync". Early on, Paul's voice carries only the bass layer and the ancestral voices come late; the Reverend Mother's is "an absolutely weaponized version, thunderous, completely in sync" (Tonebenders).
- Secondary: layers out of sync when Paul is not proficient (Variety); "lags a few seconds" for Paul and "completely in sync, percussive and immediate" for the Reverend Mother (student blog).

### 5. Mixing it into one voice
- Maker (Bartlett): "I was fading up and down on syllables" ([A Sound Effect, Mar 2022](https://www.asoundeffect.com/dune-film-sound)).
- Maker (Kimmel, Dune: Prophecy, a different production that studied the films): the goal was "making sure that it sounded like one specific voice, even though it's so layered"; Scibelli: "it was all synced up tightly so you couldn't hear all those layers" ([A Sound Effect, Feb 2025](https://www.asoundeffect.com/dune-prophecy-sound/)).

### 6. Pitch-down doubles (later productions)
- Maker (Bartlett, Part Two): recorded his own voice to Jessica's lines, pitched it down (zplane Elastique), shaped it with dynamic EQ, added "witchy" Bene Gesserit voices ([Mix, Apr 2024](https://www.mixonline.com/post-and-broadcast/the-dynamic-sound-of-dune-part-two)). Lines varied from echoing to "very sharp and short", "like a weapon".
- Maker (Prophecy): a male voice pitched down "about five semitones", plus sub enhancers, plus airy whispered versions (A Sound Effect, Prophecy). This is the only interval number found in any source.

### 7. Atmosphere
- Maker (Green): "the atmosphere kind of sucked out of the room when someone's about to use that voice" (Tonebenders); "dimming and vacuuming out the air in the space" (TheWrap, extract).

## Open contradictions
- **Processing or not.** Mangini says processing failed and performance was the answer. Yet Green's sub layer is processing, and Part Two and Prophecy pitch down human doubles. They agree if the rule is "no electronic effect on the lead voice; processed layers under it are fine".
- **How many women.** One actress recorded many lines (TheWrap) against three named women (Variety, NYT) against "two or three", leaning on Gilpin (Tonebenders).
- **How late is late.** "Slipped" (Green) against "a few seconds" (student blog). Seconds of offset only make sense against picture, not in an audio-only tool.
- **Re-amping.** "Played through subwoofers and re-recorded" is Green's own account for Part One. A Part Two Substack credits the same trick to Part Two, without a source.
- **Development time.** About a year and a half (Mangini, Variety and TheWrap) against 16 months (an unverified Dolby summary).

## What no maker states
No source gives any of these. In the app they are **our choices**, tuned by measurement, not by ear:
- pitch amounts for the female layers (the films cast real women and pitched nothing; Prophecy's "about five semitones" is for a male layer)
- formant amounts
- saturation or distortion type and amount
- reverb or room on the Part One Voice (Part Two's Margot used delays and reverb, a different character effect)
- ducking of the dry voice or the room, compression settings, LFE routing
- the croak texture as a signal process (the makers got croak from older performers)

## How this maps to the app
The films cast performers; an app has only your voice. So each layer is your own take, pitch-shifted with its duration kept and its formants moved separately (phase vocoder with identity phase locking plus a cepstral envelope, written from scratch in `dsp.js`; 87.5 % frame overlap and peak picking over +-2 bins to keep it from sounding phasey).

The app ships one tuned setting and one **Intensity** control (0-100, default 70) that scales it: towards 0 the layers drop up to 16 dB and lose most of their aggression and croak; towards 100 they come up 3 dB and push harder. Everything else sits behind **Tweak**. Default values: older voices -4 dB, low voice -8 dB, sub -7 dB, layers vs lead -4.5 dB, aggression 60 %, croak 30 %, sync 90, room 10 %.

| App part | Follows | Values |
|---|---|---|
| Input gate ahead of the lead and every layer: two-band level (above 120 Hz, and above 2.5 kHz for soft fricatives), thresholds from the take's own noise floor with 4 dB hysteresis, 90 ms look-ahead, 70 ms hold, 160 ms release, up to 28 dB of range | none | **Our choice**, after listening feedback ("lots of noise"). Dry compare plays the ungated take |
| Compressors without hidden makeup: the browser's compressor adds automatic makeup gain that also lifts the noise between words (about 23 dB across the old chain); each compressor's makeup is cancelled and levels are set explicitly | none | **Our choice** |
| Lead (your voice) in front, centre and dry: rumble filter, low-mid cleanup (-3 dB at 280 Hz), a firm compressor (4:1, 3 ms attack, 80 ms release) with explicit makeup, a 3 kHz clarity lift, a slight cut above 9 kHz, a dynamic de-esser around 7 kHz | §1, §2 "actor heard first" | **The owner's call**. The lead stays a performance; the chain only holds it steady and clear on top of the layers |
| Older voices: two copies aimed at an older woman's pitch (about 175 Hz), each a different "person": A small and bright (formant +4 st for a male input, +2.2 for a female one), B larger and darker (formant 0 / -3 st, nasal 900 Hz peak, dark top); panned apart | §2 | **Our choice**: interval set from your detected pitch (e.g. +8 and +6 st for a 108 Hz voice) |
| Each layer moves on its own: slow pitch drift, vibrato, jitter and shimmer (older voices 14-20 cents drift, 9-16 cents vibrato, 0.9-1.4 % jitter; low voice less), and its own small offset inside the fusion window (4-16 ms) | §5 "one voice" from many people | **Our choice**, so the layers stop sounding like copies of you |
| Croak: partial vocal-fry style unevenness (irregular 30-75 Hz soft pulses with period doubling; the voice never drops below about 45 %) plus a trace of soft ticks inside the words; default 30 % | §2 "croaky", "crackly" | **Our choice** (the films used performers). Turned down after feedback: the old full-depth gating and dense pops measured as the main noise in the layers |
| Low voice: pitched-down double, chesty | §6 | -5 st for a male voice (Prophecy's figure), lower for a higher voice; formants -4 to -4.5 st (**our choice**) |
| Sub: your voice taken down to about 42 Hz (one to two octaves, depending on your pitch), only below about 110 Hz kept, driven, through a short generated resonant-room response (seven low modes, 38-126 Hz), plus its own 60-180 Hz harmonics so phones still carry it, gated by your voice | §3 | **Our choice** for interval, modes, harmonics, gate and level; capped by its own limiter |
| Aggression: vocal-effort processing on the older voices and the low voice (not on the lead, not on the sub): flatter spectral tilt and a lift centred on 2.2 kHz, harder compression, light drive, a trace of band-limited rasp, slightly sharper word onsets, and +1 st on the older voices from 50 % up (shouting raises pitch). The tilt and compression carry it, not noise-like distortion | §4 "thunderous", "percussive and immediate"; §6 "very sharp and short", "like a weapon" | **Our choice**; default 60 % |
| Sync: tight (layers 4-16 ms behind, inside the fusion window) to late (voices 150-300 ms behind and drifting; the sub stays on time, so bass comes first) | §4 | **Our choice** of times |
| Layers vs lead: one control for the whole crowd; the layers are carved 6-9 dB around 3.6 kHz so the lead's consonants stay clear | §5 | **Our choice** |
| Glue compressor on everything, small dark 0.45 s generated room on the layers, limiter plus a soft ceiling at -1 dBFS | none for Part One | **Our choice**; no delay or echo anywhere (owner's instruction) |

Dropped after feedback: the whisper layer (a random-phase copy, mostly hiss), the preset list, and separate drive, formant, lead and output controls.

Not built: syllable-level level rides (§5) and the "air sucked out" moment (§7). Both depend on a performance and a picture.
