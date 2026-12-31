# Delta GP

**Lights out on the streets of Macau and the hills of Spa-Francorchamps.** Delta GP is an offline open-wheel racing game for Android. Take on 11 rivals, manage your tyres and launch off the grid with no driving aids to bail you out. Built with Three.js in a minimal WebView shell.

## Trailer
[![Watch the Delta GP trailer](docs/trailer/poster.jpg)](docs/trailer/DeltaGP-trailer.mp4)

*48 seconds, with sound. Choreographed in-engine footage; direction and music written in [Blood](https://github.com/anomalyco/blood).*

## The circuits
- **Macau (Guia Circuit)**: narrow streets and barriers close on both sides. One mistake and you're in the wall.
- **Spa-Francorchamps**: long, fast and hilly, through the Belgian forest.

## What you get
- **A full grid**: you against 11 rivals who defend, make small mistakes and use DRS. Pick Rookie, Pro or Legend.
- **Real race starts**: five lights, a random hold, then lights out. Get the revs wrong and you bog down or spin the wheels.
- **Tyres that matter**: soft for grip, hard for life, medium in between. They warm up and wear out.
- **No driving aids**: braking and throttle are yours.
- **Your look**: eight liveries, four cameras, and day, dusk or night.
- **Offline**: no connection needed.

## Ways to play
- **Grand Prix**: 3 laps, wheel to wheel.
- **Time Trial**: flying laps with sector and delta timing.
- **Practice**: learn the track with the fastest line drawn on it. Red means brake.
- **Ghost Run**: chase your best lap (blue) and your last one (orange).

## Controls
Steer with buttons, a slider or by tilting your phone. Manual gears are optional.
Keyboard: arrows/WASD, Shift boost, Space DRS, C camera, B look back, R reset, P pause. Gamepads work too.

## Develop
    npm install
    npm run dev                # browser
    node test/sim.mjs          # headless gameplay test of every mode
    KEYSTORE=... KS_PASS=... npm run apk   # signed APK, see android/build.sh

## Layout
    data/macau           OSM GeoPackage, verified CSVs, reference video links (not shipped in the APK)
    data/spa_francorchamps  centreline, verified specs, reference video links (not shipped in the APK)
    tools                extract_sectors.py (map), prep_textures.py, extract_studios.py
    public               banners, textures/low, textures/high, models/tracks, tracks/<id>/sectors
    src/config store     presets, defaults, central state
    src/audio physics    synth; car, AI, timing/modes/ghosts
    src/scene tracks     renderer, camera, culling; circuit model and world builder
    src/cars effects ui  cars and liveries; skid marks, speed lines; screens and controls
    src/vendor_studio    models extracted from the provided 3D studios, unused parts removed (tools/prune_vendor.mjs)
    android, test        WebView shell and build script; headless gameplay test

## Notes on accuracy
The layout follows real OSM roads and is scaled to 6.120 km. Elevation is modelled by hand (no DEM was
available at build time) and most building heights are estimated, because OSM has few of them.
Map data (c) OpenStreetMap contributors, ODbL.

Spa-Francorchamps uses the TUMFTM racetrack-database centreline (LGPL-3.0); its elevation is modelled by hand.

## Downloads

Version numbers are `major.minor.patch`: major for a new circuit, minor for new features or a rework,
patch for fixes and small tweaks.

| Version | File | Status |
|---|---|---|
| 2.4.0 | [releases/DeltaGP-2.4.0.apk](releases/DeltaGP-2.4.0.apk) | **Current.** Tyre temperature and wear, timed grid launch, hills, lock-ups and wheelspin, smarter rivals. Installs over 2.3.1. |
| 2.3.1 | [releases/DeltaGP-2.3.1.apk](releases/DeltaGP-2.3.1.apk) | Tilt steering rewritten: hold the phone level to go straight, no calibration. Installs over 2.3.0. |
| 2.3.0 | [releases/DeltaGP-2.3.0.apk](releases/DeltaGP-2.3.0.apk) | All driving aids removed. Practice shows the fastest line. Installs over 2.2.1. |
| 2.2.1 | [releases/DeltaGP-2.2.1.apk](releases/DeltaGP-2.2.1.apk) | Start menu setup panel is one scrolling column and more see-through. Installs over 2.2.0. |
| 2.2.0 | [releases/DeltaGP-2.2.0.apk](releases/DeltaGP-2.2.0.apk) | Driving aids choice (Easy, Standard, Pro), much stronger Easy help, BRAKE warning with braking assist off. Installs over 2.1.0. |
| 2.1.0 | [releases/DeltaGP-2.1.0.apk](releases/DeltaGP-2.1.0.apk) | 2026-style handling, soft/medium/hard tyres, rivals with their own driving styles. Installs over 2.0.0. |
| 2.0.0 | [releases/DeltaGP-2.0.0.apk](releases/DeltaGP-2.0.0.apk) | Older. Adds Spa-Francorchamps. Installs over 1.3.0. |
| 1.3.0 | [releases/DeltaGP-1.3.0.apk](releases/DeltaGP-1.3.0.apk) | Older. Rival AI rewritten: no left-right twitching behind slower cars, passing side is held briefly and falls back to the other side when blocked, side-by-side cars keep clearance and take priority over passing, a pass only goes into a clear lane, braking starts earlier from closing speed, rubber-banding ramps smoothly and stops at the finish, rivals no longer crab sideways when stopped, and the track edge is checked against the current section. |
| 1.2.0 | [releases/DeltaGP-1.2.0.apk](releases/DeltaGP-1.2.0.apk) | Older. Car handling reworked: wall hits cost speed once per collision (not every tick), braking steers smoothly, tighter 4.8 m low-speed turning radius, grip budget shared between braking/throttle and cornering with a kerb penalty, engine braking when lifting off, reverse only after holding brake at a stop, speed-dependent steering rate, and slip that builds only near the grip limit. Signed with a new key: uninstall 1.1.2 or older before installing (saved records are lost). |
| 1.1.2 | [releases/DeltaGP-1.1.2.apk](releases/DeltaGP-1.1.2.apk) | Older. Menu and settings CSS rebuilt on a cleaner layout: settings columns fit any phone width with no clipping, the switch is redrawn with a sliding thumb (OFF left and muted, ON right and glowing), and the left setup panel scrolls to RIVALS. |
| 1.1.1 | [releases/DeltaGP-1.1.1.apk](releases/DeltaGP-1.1.1.apk) | Older. Switches redone: OFF thumb left and muted, ON thumb right with a glowing accent. Left setup panel scrolls so RIVALS is reachable. Settings rows no longer overflow on phone-width screens. |
| 1.1.0 | [releases/DeltaGP-1.1.0.apk](releases/DeltaGP-1.1.0.apk) | Older. New start menu and settings screen in the new style: circuit chip, livery swatches, time-of-day and rivals segments, icon mode cards, dropdowns, switches and sliders. Logo reads DELTA GP. |
| 1.0.2 (Delta GP) | [releases/DeltaGP-1.0.2.apk](releases/DeltaGP-1.0.2.apk) | Older. Renamed to Delta GP (package `com.deltagp.gp`, installs beside the old app). New red F1 app icon. Building overlaps fixed. Gear-shift crackle softened. |
| 1.0.1 | Not kept | Superseded. Sector split and texture tiers, wall hits cost speed, AI, ghost, fence, camera and menu fixes, Android back opens pause. |
| 1.0.0 (Macau Guia GP) | [releases/MacauGuiaGP-1.0.0-original.apk](releases/MacauGuiaGP-1.0.0-original.apk) | Original, kept unchanged. Package `com.macauguia.gp`. |

APKs up to 1.1.2 are signed with the original release key, 1.2.0 onwards with a new one. Neither key is in this repo.

## Tests

`npm test` runs the property tests for past gameplay bugs (`test/properties.mjs`) and the headless lap simulation (`test/sim.mjs`). Screen layout, audio and 3D placement bugs are not covered and need a manual check.
