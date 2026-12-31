# 🎛️ LaserRave — Real-Time 3D Laser Show Simulator

> A browser-based, audio-reactive 3D laser stage simulator built with Three.js and the Web Audio API.
> Load your music, hit play, and watch the stage erupt.

---

## ⚠️ License & Usage Restrictions

This project is **for private / personal use only**.

- ✅ You may run, study, and modify this project for **personal, non-commercial use**.
- ❌ You may **not** use this project, its visuals, recordings, or any derivative work for **commercial purposes**, **public performances**, **social media content** (TikTok, YouTube, Instagram, Twitch…), or **any monetised platform** without **explicit written permission from the author**.
- ❌ You may **not** redistribute or re-publish this project or any part of it without permission.

To request permission — for content creation or live events, say — open a GitHub Issue or contact the author directly.

See the [LICENSE](./LICENSE) file for full terms.

---

## 🎥 See it in Action

Videos and photos of the simulator in action are on TikTok:
👉 **[@strikerlulu1](https://www.tiktok.com/@strikerlulu1)**

---

## ✨ Features

### Audio & Show Logic

| Feature | Description |
|---|---|
| 🎵 **Full Song Analysis** | Uploaded tracks are analysed offline with AI stem separation — bass, drums, melody and vocals each drive different visual elements. A fast FFT-only mode is available when you don't want to wait. |
| 🧠 **Musical Structure Detection** | The analyser labels the song structure — intro, verse, chorus, bridge, build-up, drop, break, outro — and each section triggers its own lighting choreography. |
| ⚡ **Peak Drop Chaos** | When the bass drops, the lasers go wide and erratic, strobes flicker and the CO₂ jets fire on the beat. |
| 🤖 **Live Pattern Engine** | A pattern decider picks from 14+ choreographies (fan, wave, scatter, tunnel, strobe, salvo, zigzag, chase, sparkle…) from the real-time audio signal. |
| 🥁 **Manual BPM Tap** | Tap the beat by hand when the automatic detection disagrees with you. |
| 🥁 **Drum & Bass Tempo** | DnB found at half tempo (87 instead of 174 BPM) is doubled automatically when the off-beats or the snare give it away; a button next to the BPM takes it back. |
| 🧲 **Beat-Raster per Klick** | „Raster ✎“ in the timeline: click a beat onto the kick, pin it, and the grid between the pins follows. Songs that change their tempo get their own grid per stretch. |
| 📝 **Songtext-Effekte** | Words of the lyrics fire effects (flames, fireworks, CO₂ …) at the moment they are sung. |
| 🎧 **Musik finden** | Suggests songs that fit the genre, tempo and mood of the loaded one, finds them in your own music folder and starts the fitting show file or an auto show. Optional Spotify login for your playlists, liked songs and search. |
| 🎤 **Live Input** | Microphone / line-in or the sound of another browser tab drive the show live (beat tracking, drops). |

### Stage & Fixtures

| Feature | Description |
|---|---|
| 🏗️ **Custom Stage Builder** | Top-down orthographic editor with a 0.5 m snapping grid. Place trusses, screens, lasers, moving heads, CO₂ jets and up-lights, then compile the layout into a live show. Saved to `localStorage`. |
| 🏟️ **21 stages** | Open-air festival, festival mainstage, concert hall, night club with an LED ceiling, forest clearing, Berghain bunker, arena in the round, basement club; LED stages (curved wall, tunnel, cube, columns, pyramid); castle, LED arches, claw, UFO, warehouse, cathedral, beach, rooftop. Every stage is a list of solid parts plus mount points for the lights (`src/stages/`); `npm test` checks that nothing sticks in anything else, whatever formation or number of lights is set. |
| 💡 **Instanced Laser Fixtures** | Front, twin, side, surround, corner, aerial and dancefloor formations with zone-aware choreography. Beams stop at trusses, screens and the floor and fade out softly into the haze. |
| 🔦 **Instanced Moving Heads** | Spring-physics pan/tilt with an ADSR envelope and gobo textures. |
| 🌑 **Real-Time Shadows** | A pool of shadow-casting spotlights is re-aimed each frame at the brightest active heads, so structures block light instead of glowing through it. Resolution scales down automatically when the frame rate drops. |
| 🎇 **Bodenlichter (floor lights)** | Uplights with soft beams and light pools plus pixel tubes, placed per stage. They follow the song part (calm intro, chase on the beat in verses, faster chase in build-ups, fan with a wave in drops) and share one light cue with LED bars, blinders and moving heads: same beat grid, blackout and colours as the lasers. Mode select „Bodenlicht-Modus“. |
| 🪩 **Discokugel** | Mirror ball above the crowd: turns slowly and throws light spots over the floor and the people, bright in calm parts, almost gone in a drop. Switch + brightness in „Bühnenlicht“. |
| 📱 **Handylichter & Jubel** | In calm parts people hold up phones and lighters; on a drop the crowd cheers (synthesised, quiet under the music, own volume). |
| 🤘 **Moshpit** | In rock and metal songs (recognised by the band in the file name, or „Bei jedem Drop“) a circle opens in the crowd before the drop and everybody runs into it when the drop comes. |
| 🎆 **Feuerwerk & Sonnenuntergang** | On open-air stages the set starts at dusk and gets darker song by song until night (or a fixed time of day); fireworks go up at the strongest drop of each song, at the end of the playlist or by button. |
| 🔥 **Pyrotechnics** | Curl-noise flame and spark particles, simulated in a Web Worker over `SharedArrayBuffer` so the physics never blocks the render loop. |
| ⚠️ **Pyro-Sicherheitsabstand** | The stage editor draws the safety distance around flames and CO₂ jets and warns when people, trusses or screens are too close (a planning help, not a permit). |
| 🌫️ **Haze & CO₂ Jets** | Volumetric haze plus cryo-jet bursts that fire on drops. |
| 🌧️ **Weather Effects** | 2,000–8,000 GPU rain streaks with wind drift, floor splash bursts, laser-tinted droplets, and a procedural rain sound synthesised from filtered white noise. |
| ⛈️ **Wetter & Tageszeit** | Clear, clouds, fog, rain, thunderstorm (lightning on the drop) or snow over the open-air stages; dusk, sunset, evening, night with a moon, dawn. |
| 💡 **Lichthöfe** | A soft glow around every lamp that flares up when it shines into the camera. |
| 🕺 **Live Crowd** | Up to 900 people with moving arms: they clap over their heads in the build-up, duck before the drop, jump with fists and open hands in it and sway in calm parts. You see backs from the audience and faces from the stage. One draw call for the whole crowd, lit by the stage lights and casting/receiving shadows; the slider „Größe der Menge“ makes it smaller. |
| 👥 **Volumetric Crowd Lighting** | When a beam sweeps over a crowd member they light up in that beam's exact colour; overlapping beams blend (red + blue = magenta) and fade out on a glow trail. |
| 🎧 **Procedural DJ Avatar** | Low-poly rig at the booth — head nod on the BPM, arms working the mixer on bass/mid, shoulder bounce on the kick, fist pump on the drop. |

### Camera, Capture & Control

| Feature | Description |
|---|---|
| 🎬 **TV-Modus** | Several cameras cut like a live broadcast: camera 1 flies through the song (the show file's flight, or one made for the song), in between the picture cuts on the downbeat to the crowd, the front rows, the moshpit, the DJ or the rig. Camera 1 always keeps the push-in, the drop and the fireworks. Same cuts in the video export; the flight of a show file gets them too (switch „Publikum und Nahaufnahmen einschneiden“). |
| 🎥 **Auto-Camera** | Orbit sweeps synced to beats and section changes. |
| 🎮 **VJ Camera Drone** | Free-flight first-person camera with inertia, aerodynamic banking and spring-damped bass rumble on every kick. |
| 🔢 **Kamera-Presets** | Keys 1–7: Totale, Publikum, Bühnenrand, Drohne, Graben, Kran, DJ-Sicht; 0 = free. They fit themselves to each stage. |
| 👤 **Audience POV** | Eye-level camera (1.75 m) attached to a crowd member, with beat-synced head bob, kick shake, and a hop to a new person every fourth beat. Portrait 9:16 supported. |
| 📸 **Photo Mode** | Freezes the show and audio, gives you a free-look camera with FOV/roll/depth-of-field, six creative filters (Raw, VHS, Film, Analog, Neon, Hologram) and a high-resolution PNG export. |
| 🎹 **Web MIDI** | Connect a Launchpad, APC40 or any controller. Default CC and note mappings plus an interactive MIDI Learn dialog, persisted to `localStorage`. |
| 🔮 **Laser Text & SVG Projection** | Type text or upload an SVG and a dedicated array projects it with simulated galvo-scanner physics — mechanical inertia, corner dwell flicker and beam blanking between glyphs. |
| 🎨 **Colour Themes & Video Sync** | Dynamic, RGB, Cyberpunk, Warm, Matrix and more. Upload a background video and the lasers and screens mirror its colours. |
| 📹 **Video Recording** | Capture the show as MP4 (or WebM, depending on the browser) straight from the browser at up to 35 Mbps. |
| 🎬 **Video-Export** | Renders the show frame by frame, independent of how fast the computer is: 4K or Full HD landscape, or 9:16 portrait for TikTok / Reels / Shorts, as MP4 or WebM, the whole song or only the drop (30 seconds with the build-up). Fireworks and pyro are in the video, and it can be cancelled. |
| ⏩ **Schnelle Vorschau** | Renders a small video first (a few seconds of every song part) and plays it in the app, before the long 4K export starts. |
| 🕹️ **TikTok Mode** | Jumps to the highest-energy drop and formats the capture for 9:16, with optional muted export to avoid Content-ID matches. |
| 📱 **Offline PWA** | Installable web app with a service worker: network-first navigation, cache-first hashed assets, and an offline fallback. |
| 🌐 **Multiplayer** | Host or join a room over PeerJS to share a session. |
| 🥽 **VR Mode** | With a WebXR headset (Quest browser, SteamVR + Chrome/Edge) you stand in the crowd in front of the stage. The button only shows up when a headset is available. |
| 🔊 **Tab Audio** | Use the sound of another browser tab (YouTube, Spotify Web …) as the source, next to the microphone / line-in. Tick *Share tab audio* in the browser's dialog. |
| 🖥️ **Beamer-Fenster** | A second window with only the show (no buttons) for a projector or second screen; double-click = fullscreen. |
| ⚠️ **Blitz-Schutz** | Limits strobe and blinder flashes to 3 per second (photosensitive epilepsy limit), also in recorded videos. |
| ⇅ **Setlist sortieren** | Sorts the playlist after the current song by tempo and key (Camelot wheel); optional automatic re-sort. Every song shows its BPM and key. |
| 📺 **LED-Wand: Titel & Countdown** | The LED walls show the song name when a song starts and count the last 8 beats down to each drop. |
| 🖼️ **LED-Wand-Bilder** | The LED walls show moving pictures in the lasers' colours, in time with the beat: tunnel, waves, rays, tiles, plasma. „Automatisch“ picks one per song part (a tunnel that speeds up in the build-up, rays and tiles in the drop) and changes every 8 bars; „Klassisch“ keeps the old bars and ring. Select „LED-Wand-Bild“ in „Nebel & Leinwände“. |
| 🏷️ **Eigene Bilder, Videos, Logo** | Own pictures and videos on the LED walls, and a logo in a corner that pulses on the beat. Stays on your computer. |
| ✨ **Show automatisch erstellen** | Studio → Cues: one click writes a whole show for the loaded song (patterns and colours per part, strobe + blackout before each drop), style Ruhig / Normal / Wild and genre Techno / House / Hardstyle / Drum & Bass / Pop (or guessed from the tempo). Optional: effect cues (pyro and CO₂ on the drops, fireworks at the strongest drop, LED-wall picture per part) and a camera path (push-in in the build-up, cuts in the drop) for live and the video export. Click again for another draft, „Rückgängig“ brings back the cues from before. „Ganze Playlist programmieren“ does every song of the playlist in one go. |
| 🎯 **Effekt-Cues** | Besides pattern / colour / blackout / strobe / drop, cues can fire pyro, CO₂ jets and fireworks and switch the LED-wall picture (cue list and timeline markers P, C, W, L). |
| 📋 **Cues in der Timeline** | Cues appear as coloured markers on the waveform: drag to move (snaps to the beat, Shift = free), click to jump, right-click to delete. In the cue list ✎ changes a cue (time, effect, value), ↶ ↷ or Ctrl+Z undo. |
| 🧩 **Cue-Blöcke & Vorlagen** | Select several cues (Shift / Ctrl), copy, paste and move them as a block, or save a whole show as a template for other songs. |
| 👁️ **Laser-Vorschau & Presets** | A small moving preview of the look you are about to place; ready-made laser looks per genre. |
| 🎨 **Übersichtliche Seitenleiste** | Every area has its own colour and icon, a jump bar under the search leads to each area, and on/off settings are real switches (also new: „Laser an“, „Nebel an“, „Leinwände an“). |
| 💾 **Autosave** | The session (stage look, custom stage, studio laser settings, unsaved stage-builder draft, loaded songs and position) is saved every few seconds; after a crash or reload a bar offers to restore it. |
| ↶ **Undo / Redo** | `Ctrl+Z` / `Ctrl+Y` (and ↶ ↷ buttons) in the stage builder and the pattern editor. |

---

## 🕹️ VJ Console Controls

| Control | Function |
|---|---|
| 🎥 **Auto-Cam** | Cinematic camera movement synced to the music |
| 📺 **TV Mode** | Broadcast-style cuts between the flight, the crowd and close-ups |
| 🎮 **Drone Cam** | Fly the camera freely |
| 💡 **Heads** | Toggle moving head fixtures |
| 🕺 **Crowd** | Toggle the animated crowd |
| 👥 **Dynamic Light** | Volumetric per-person crowd lighting vs. flat silhouettes |
| 🎇 **Bodenlichter** | Toggle floor lights (uplights) |
| 🪞 **Bounce** | Ray-bounce reflections off the mirror floor |
| 📼 **VHS FX** | RGB chromatic shift + film grain |
| 🌪️ **Blur FX** | After-image motion trail |
| ✨ **Flares** | Lens flares on bright sources |
| 🔮 **Laser Writing** | Toggle the galvo-scanner text/SVG projector |

### Keyboard

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `F` | Fullscreen (or double-click the 3D view) |
| `C` | Toggle Auto-Cam |
| `T` | Toggle TV Mode |
| `X` | ⛔ NOT-AUS (panic): everything dark, press again to release |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo in the stage builder and the pattern editor |
| `H` | Show / hide the UI panels |

### Drone Cam

| Key | Action |
|---|---|
| `W` / `S` | Forward / backward |
| `A` / `D` | Strafe left / right |
| `Space` | Ascend |
| `Shift` | Descend |
| Arrow keys | Pan / tilt |
| Mouse drag | Look around |

---

## 🛠️ Tech Stack

- **[Three.js](https://threejs.org/)** (WebGL renderer) — 3D rendering and instanced fixtures
- **EffectComposer** — bloom, after-image, film grain and RGB shift, with music-reactive bloom strength
- **[Vite](https://vitejs.dev/)** — dev server and build
- **Web Audio API** — real-time FFT plus offline full-song stem analysis
- **Web Workers** — audio analysis and pyro particle physics off the main thread
- **Web MIDI API** — hardware controller input
- **Vanilla JavaScript** — no framework, plain ES modules

> **On WebGPU:** earlier versions attempted a WebGPU/TSL post-processing pipeline. It never actually ran — the show is built on raw GLSL `ShaderMaterial` (beams, volumetric haze, fog, LED wall), which `WebGPURenderer` cannot compile, so the code path was disabled by an unconditional `throw` and the renderer always fell back to WebGL. That dead path has been removed and post-processing now runs through `EffectComposer` on WebGL. Porting the shaders to TSL would be a prerequisite for revisiting WebGPU.

---

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) v18 or newer
- npm (ships with Node.js)
- A modern browser with WebGL 2 — Chrome or Edge recommended (Web MIDI and file-system recording are Chromium-only)

### Installation

```bash
git clone https://github.com/StrikerLUL/LaserRave.git
cd LaserRave
npm install
npm run dev
```

Then open the URL shown in the terminal (usually `http://localhost:5173`).

> **Windows / PowerShell:** if you hit a script execution error, run
> ```powershell
> Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
> ```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the test suite (Node's built-in test runner) |

---

## 💡 DMX / Art-Net / sACN output

Browsers cannot send UDP, so real fixtures are driven through a small bridge that ships with the repo (no extra dependencies):

```bash
npm run bridge                          # broadcasts Art-Net to 2.255.255.255
npm run bridge -- --host 192.168.1.50   # or send to one Art-Net node / interface
npm run bridge -- --sacn                # sACN (E1.31) multicast instead of Art-Net
npm run bridge -- --sacn --host 192.168.1.50   # sACN unicast to one node
```

Then open the **Live** tab → **DMX / Art-Net**, tick *DMX-Ausgabe an*, and pick the fixture profile and start address. Lasers are patched first, moving heads follow (or start at their own address). One universe holds 512 channels, so a big virtual rig only partly fits; the panel shows the patch range. With sACN, LaserRave's universe 0 is sACN universe 1.

### 🛡️ Audience safety and ⛔ panic

Real lasers must never hit the audience. **Publikums-Schutz** (on by default, in the DMX panel) blanks every laser beam in the DMX output that would come lower than the *safe height* over the audience area, points further down than the allowed angle, or falls into one of your no-go zones (pan/tilt ranges in degrees). The panel shows how many beams are blocked right now, and an optional red plane shows the safe height in the 3D view. This is a helper, not a certified safety system: follow the laser safety rules of your country and use the fixture's own zoning where it has one.

**⛔ NOT-AUS** (button in the header, key `X`, also on the phone remote) makes everything dark at once, including all DMX channels, and stays dark until it is pressed again.

### 📚 Fixture library and 🎞️ ILDA export

- The profile lists include typical DMX modes of lasers (7/8/11 ch), moving-head spots and washes (6/9/11/14 ch), LED pars, RGBW bars and strobes. Under **📚 Geräte-Bibliothek** you add your own device: the channels in the order of its manual (`dimmer, red, green, blue, white, amber, uv, pan, panFine, tilt, tiltFine, strobe, shutter, zero, full, const:0–255`). Own profiles can be exported and imported as JSON.
- **🎞️ ILDA-Export** records the running show for a few seconds and saves it as an `.ild` file (ILDA format 5, 30 frames/s) for laser software and projectors. Every beam becomes a scanned point; audience safety and panic apply to the file as well.

## ⏱️ Timecode, MIDI clock & Ableton Link

Live tab → **Timecode & Sync**:

- **MIDI-Timecode folgen**: the loaded song jumps, starts and stops with incoming MTC (with an offset in seconds).
- **MIDI-Clock / MIDI-Timecode senden**: LaserRave becomes the master. The clock follows the analysed beat grid (24 pulses per beat, Start/Stop and Song Position), MTC sends the song position, both with exact Web MIDI timestamps.
- **Ableton Link**: browsers cannot join a Link session, so the bridge does it. Install the optional native module once and start the bridge with `--link`:

```bash
npm install abletonlink      # needs a C++ build toolchain
npm run bridge -- --link
```

## 🎫 Setlists, camera path & sharing

- **Setlist**: under the playlist, save the queue with its order, the transition into the next song (crossfade with its own length, hard cut or a blackout pause) and the cues as one show. Saved setlists keep the audio in the browser (IndexedDB); the export file has everything but the audio and is matched to loaded songs by file name.
- **Kamerafahrt** (Studio tab): set camera points on the song timeline; the camera flies a smooth curve through them during playback and in the 4K export.
- **Szene teilen**: stage & look, custom patterns, cues and camera path as a link (`#preset=…`, compressed, never uploaded) or as a file.

## 🎼 Show files: a whole show for one song

A show file (`*.laserrave-show.json`, format in `src/ShowFile.js`) holds the programmed cues of one song plus the beat grid they were written against. In the app: **Studio → Cues → „Song + Show laden“**, pick the audio file and the show file together; „Show-Datei speichern“ exports the current song's show.

Generate one from a song on the command line (needs ffmpeg for MP3 etc.):

```bash
node scripts/song-to-show.mjs song.mp3 --bars --style normal   # analysis, parts per bar, first draft
node scripts/song-to-show.mjs song.mp3 --parts "1:intro,17:strophe,33:buildup,41:drop,57:break,73:buildup,81:drop,97:outro"
node scripts/validate-show.mjs song.laserrave-show.json song.mp3
```

Every show file also brings a camera flight that belongs to the show (`cameraPath`, made by `src/AutoCamera.js`): push-in during the build-up, a cut to the whole stage exactly on the drop, cuts only on downbeats where the laser looks change. The shots are stored relative to the stage, so they fit every stage. After loading it plays right away (switch „Kamerafahrt der Show abspielen“), also in the video export. `node scripts/camera-for-show.mjs show.laserrave-show.json` makes it again after the cues were edited, or adds one to an older show file; `--ohne-kamera` leaves it out.

Shows can steer single lasers or groups with `laser` cues (own pattern, colour, aim, brightness, flashing on kick / snare / hi-hat or on the notes of bass / melody / vocal, brightness following an instrument, beams rising with the melody, chases, waves; format in `src/LaserLayers.js`). The song analysis takes the music apart into instrument tracks (`src/Stems.js`: kick, snare, hi-hat, bass, melody, vocal), finds the drum pattern of every bar (`src/DrumPatterns.js`) and fits a steady beat grid to the kicks of dance music. `song-to-show.mjs` writes a first set of laser cues from that: every 4 bars each instrument that plays gets its own group of lasers (`src/InstrumentLanes.js`; leave out with `--ohne-einzeln`); `node scripts/laser-matrix.mjs song.mp3 show.laserrave-show.json --png matrix.png` shows what every laser does over time. In the Studio cue editor: action „Laser einzeln“.

The generator lives in `src/ShowGenerator.js`. The Claude skill `.claude/skills/song-zu-lasershow/SKILL.md` walks through the whole flow (analyse → check parts → refine → validate).

## 🎧 Musik finden & Spotify

**Live → „🎧 Musik finden & Spotify“** opens a panel on the right.

- **Vorschläge**: songs from a built-in list (`src/MusicCatalog.js`) by genre, mood and tempo, sorted by how well they fit the loaded song. ↗ opens the song on Spotify, YouTube, Apple Music and others. With a free Last.fm API key it also asks Last.fm for similar songs.
- **Eigene Musik**: pick your music folder. Songs in the lists that you have as a file get a ▶ button, matched by artist and title in the file name; a `*.laserrave-show.json` for the song is loaded with it. Without one, an auto show is written (can be switched off). The files are not uploaded, and the folder has to be picked again after a reload.
- **Spotify**: shows your playlists, liked songs, top songs and a search, and saves the suggestions as a private playlist.

Set up Spotify once (the account that creates the app needs Premium):

1. Open <https://developer.spotify.com/dashboard> and click „Create app“.
2. Enter the redirect URI shown in the panel, e.g. `http://127.0.0.1:5173/spotify-callback.html`. Spotify does not accept `localhost`; the app handles the way back.
3. Tick „Web API“, save, copy the Client ID into the panel and connect. The client secret is not needed.

Up to five more people can use the same Client ID once they are added under „User Management“ in the dashboard. Spotify ends a login after six months; then connect again.

What Spotify does not allow: apps get neither the audio nor tempo/beat data, and its developer policy forbids light shows synchronised to streamed music. The show therefore always runs on your own audio file. Spotify's own editorial playlists cannot be read either.

## 🧰 Setup checklist

The **🧰 Checkliste** button in the header shows what still has to be started, installed or allowed, and checks it live: song loaded, the Art-Net bridge running (`npm run bridge`), DMX output, the Ableton Link module (`npm install abletonlink`, then `npm run bridge -- --link`), MIDI permission and devices, phone remote, Spotify login, 4K export support and persistent storage. Items you switched on but that are not ready are marked ⚠️ and counted on the button; commands can be copied with one click.

| What | Needed for | How |
|---|---|---|
| Node.js 18+ and `npm install` | running LaserRave locally | see *Getting Started* |
| Art-Net bridge | real lasers/lights (DMX), Ableton Link | `npm run bridge` (keep the terminal open) |
| `abletonlink` module | Ableton Link | `npm install abletonlink` (C++ build tools), then `npm run bridge -- --link` |
| MIDI permission / virtual port | controllers, MTC, MIDI clock | allow in the 🎹 MIDI panel; IAC driver (macOS) or loopMIDI (Windows) for software |
| Spotify Client ID | own Spotify playlists and search in „Musik finden“ | see *Musik finden & Spotify* |
| Chrome or Edge | 4K export (WebCodecs), Web MIDI | — |

## 🎮 How to Use

1. Click **🎵 Load Audio (MP3/WAV)** in the left panel and pick a file.
2. Wait for the analysis to finish (progress bar at the bottom). Tick **⚡ Fast Analysis (No AI)** to skip stem separation.
3. Hit **▶ Play**.
4. Optionally upload a background **video** — screens and lasers will follow its colours.
5. Drag to orbit the camera, scroll to zoom.
6. Tune the show live: stage size, formation, intensity, speed, spread, angle, haze, beams per laser, colour theme, FX toggles.
7. Switch camera with **Auto-Cam**, **TV Mode**, **Drone Cam** or **Audience POV**.
8. Hit **🔴 Record Video** to capture, or open **Photo Mode** for a still.

---

## 📁 Project Structure

```
LaserRave/
├── index.html              # App entry point and UI layout
├── src/
│   ├── main.js             # Simulator core: render loop, fixtures, camera, UI wiring
│   ├── FeatureRegistry.js  # Loads src/features/*, hooks main.js calls
│   ├── features/           # Self-contained features (one file each), loaded automatically
│   │   ├── autosave.js     # 💾 save the session, restore bar after a crash
│   │   ├── fixtureLibrary.js # 📚 own DMX device profiles
│   │   ├── ildaExport.js   # 🎞️ record the show as an .ild file
│   │   ├── laserSafety.js  # 🛡️ audience safety settings for the DMX output
│   │   ├── musicFinder.js  # 🎧 song suggestions, own music folder, Spotify
│   │   ├── panic.js        # ⛔ NOT-AUS
│   │   ├── setupChecklist.js # 🧰 Checkliste: what still needs starting/installing
│   │   ├── showTools.js    # Setlists, timecode/Link sync, camera path, preset sharing
│   │   └── vrMode.js       # 🥽 WebXR
│   ├── SetupChecks.js      # Checklist logic (pure, tested)
│   ├── MusicCatalog.js · MusicSuggest.js · LocalLibrary.js · SimilarSongs.js  # song suggestions, file matching
│   ├── SpotifyAuth.js · SpotifyApi.js  # Spotify login (PKCE) and Web API
│   ├── LaserSafety.js · Ilda.js · Sacn.js · ArtNet.js · DMXOutput.js  # hardware output logic
│   ├── Autosave.js · UndoStack.js · VRView.js  # session, editor and VR helpers
│   ├── Crowd.js            # Instanced, lit crowd (two draw calls)
│   ├── BeamOcclusion.js    # Stage boxes that stop the beams (shader uniforms)
│   ├── StageBuilderController.js # The stage builder editor (palette, drag, undo)
│   ├── Setlist.js · Timecode.js · CameraPath.js · PresetShare.js  # show-tool logic
│   ├── config.js           # Global parameters, presets, colour themes
│   ├── State.js            # Runtime state store
│   ├── StageBuilder.js     # Builder maths, schema, serialisation, compilation
│   ├── StagePresets.js     # The four venue presets and their procedural props
│   ├── WeatherEffects.js   # Rain physics, splashes, laser reflections
│   ├── AudiencePOV.js      # Crowd-level camera, head bob, hop transitions
│   ├── PhotoMode.js        # Freeze-frame, free-look camera, filters, PNG export
│   ├── DJAvatar.js         # Procedural DJ rig and audio-reactive animation
│   ├── MIDIController.js   # Web MIDI access, mappings, MIDI Learn
│   ├── AudioProcessor.js   # Web Audio graph and procedural rain synth
│   ├── LaserEngine.js      # Laser generation and choreography
│   ├── NewFixtures.js      # Additional fixture types
│   ├── Multiplayer.js      # PeerJS session sharing
│   ├── PWA.js              # Service worker registration and manifest validation
│   ├── ai-worker.js        # Optional AI lyrics worker (loads transformers.js on demand)
│   ├── pyro-worker.js      # Pyro particle physics worker
│   └── style.css           # Glassmorphism UI styles
├── public/
│   ├── manifest.json       # Web app manifest
│   ├── sw.js               # Service worker
│   └── icons/              # PWA icons
├── tests/                  # Test suite (node --test)
├── vite.config.js
└── package.json
```

> `songs/` (personal audio), `node_modules/`, `dist/` and local scratch files are excluded from the repository.

---

## 🧪 Tests

```bash
npm test
```

The suite runs on Node's built-in test runner and covers the stage builder, venue presets, weather effects, audience POV, photo mode, DJ avatar, MIDI controller, the real service worker, and cross-feature scenarios.

Tests import the modules under `src/` directly. Several suites previously carried a private copy of the implementation inside the test file and asserted against that copy, which meant they stayed green no matter what the shipped code did; those have been rewired to the real modules. `tests/serviceWorker.real.test.js` goes further and executes the actual `public/sw.js` inside a service-worker-shaped sandbox.

---

## 🔧 Debug Handle

The app exposes a small read-mostly handle on `window` for performance work. In the browser console:

```js
__laserrave.info              // draw calls, triangles, programs, geometries, textures
__laserrave.fps               // smoothed frame rate
__laserrave.shadows           // shadow state: enabled, map size, casters in use
__laserrave.setShadows(false) // A/B shadow cost in a single session
__laserrave.setBeamBrightness(1.4) // live trim for additive beam brightness
```

`renderer.info` resets itself on every `render()` call, and the post chain issues several per frame — so the renderer is put into manual reset mode and cleared once per frame. Without that, the counters only ever report the last fullscreen pass.

---

## 🐛 Notes & Known Limitations

- **Floor albedo** — the floor is nearly black (`0x050505`), so shadow-cast light pools barely register on it. Lifting the albedo makes them visible but changes the overall look, so it has been left as an explicit choice.
- **AI lyrics** — the optional Whisper lyrics (untick *Fast Analysis*) load transformers.js, its ONNX runtime (from jsDelivr) and the model (from Hugging Face) on first use, so they need a network connection once. The 22 MB runtime is no longer copied into the build.
- **Beam occlusion** — beams stop at the 24 largest stage boxes and at the floor. Very detailed custom stages are reduced to their biggest parts.
- **VR** — in the headset the show is drawn without bloom and after-image (the post chain is mono only).
- **Tab audio** — sharing another tab's sound works in Chrome and Edge; Firefox and Safari only offer the microphone.

---

## 🔮 Planned

- Anamorphic lens flares and streaks
- Volumetric raymarched haze
- Real fixture profiles with motor inertia (°/s limits)
- Offline 4K render with accumulated motion blur

---

## 👤 Author

**StrikerLUL**
GitHub: [@StrikerLUL](https://github.com/StrikerLUL)

---

*© 2025 StrikerLUL — All rights reserved. Private use only. See [LICENSE](./LICENSE) for full terms.*
