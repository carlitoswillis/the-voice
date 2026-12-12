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
The films cast performers; an app has only your voice. So each layer is your own take, pitch-shifted with its duration kept and its formants moved separately (phase vocoder with identity phase locking plus a cepstral envelope, written from scratch in `dsp.js`).

| App part | Follows | Values |
|---|---|---|
| Dry voice in front, untouched apart from a 70 Hz high-pass | §1, §2 "actor heard first" | Our choice: dry at full level, layers below it |
| Older voices: two copies aimed at an older woman's pitch (about 175 Hz), formants up for a male input, slightly down for a female one, panned a little apart | §2 | **Our choice**: interval set from your detected pitch (e.g. +6 and +4 st for a 122 Hz voice), formant +2.2 / +1.0 st (male input) |
| Croak: vocal-fry style roughness, the older voices gated by an irregular 30-75 Hz pulse train | §2 "croaky", "crackly" | **Our choice** (the films used performers) |
| Low voice: pitched-down double | §6 | -5 st for a male voice (Prophecy's figure), lower for a higher voice; formants -2 to -3 st (**our choice**) |
| Whisper: random-phase resynthesis of the older voice, high-passed | §6 (Prophecy's airy whispers), §2 "witchy bubbles" | **Our choice** for level and filter |
| Sub: your voice two octaves down, only below about 110 Hz kept, driven, then through a generated resonant-room response (seven low modes, 38-126 Hz) | §3 | **Our choice** for modes, drive and level; capped by its own limiter |
| Sync: tight (layers 3-12 ms behind, inside the fusion window, faster compressor attack) to late (voices 150-300 ms behind and drifting; the sub stays on time, so bass comes first) | §4 | **Our choice** of times |
| Drive and compression on the layer bus, then a glue compressor on everything | §5 | **Our choice** |
| Room: small, dark, 0.45 s generated space, low by default | none for Part One | **Our choice**; no delay or echo anywhere (owner's instruction) |
| Output: limiter plus a soft ceiling at -1 dBFS | none | Our choice, to protect phone speakers |

Not built: syllable-level level rides (§5) and the "air sucked out" moment (§7). Both depend on a performance and a picture.
