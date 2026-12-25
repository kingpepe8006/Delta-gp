# Macau Guia GP

Offline street-circuit racing game for Android: Three.js inside a minimal WebView shell.

## Modes
- **Grand Prix**: 3 laps against 11 AI rivals (Rookie / Pro / Legend).
- **Time Trial**: flying laps with sector and delta timing.
- **Practice**: free running.
- **Ghost Run**: race your best (blue) and last (orange) recorded laps.

## Controls
Touch buttons, slider or tilt; optional auto throttle, steering and braking assists, manual gears.
Keyboard: arrows/WASD, Shift boost, Space DRS, C camera, B look back, R reset, P pause. Gamepads work too.

## Develop
    npm install
    npm run dev                # browser
    node test/sim.mjs          # headless gameplay test of every mode
    KEYSTORE=... KS_PASS=... npm run apk   # signed APK, see android/build.sh

## Layout
    data/macau           OSM GeoPackage, verified CSVs, reference video links (not shipped in the APK)
    tools                extract_sectors.py (map), prep_textures.py, extract_studios.py
    public               banners, textures/low, textures/high, tracks/macau/sectors
    src/config store     presets, defaults, central state
    src/audio physics    synth; car, AI, timing/modes/ghosts
    src/scene tracks     renderer, camera, culling; circuit model and world builder
    src/cars effects ui  cars and liveries; skid marks, speed lines; screens and controls
    src/vendor_studio    models extracted from the provided 3D studios
    android, test        WebView shell and build script; headless gameplay test

## Differences from the original build checklist
- Plain WebView wrapper (`android/`) instead of Capacitor.
- Individual textures in `low`/`high` tiers instead of 5 packed atlases, so road and walls can tile.
- Chunks are culled by distance and camera frustum, not a fixed [-1, +5] sector window.
- No weather/rain, `particles.js` (smoke and sparks come with the car model) or `dispose.js` (a map change reloads the page).
- `docs/` art and 3D model prompt files were not among the supplied files.
- No Copernicus DEM or contours in `data/macau/dem`; elevation is hand-modelled.

## Notes on accuracy
The layout follows real OSM roads and is scaled to 6.120 km. Elevation is modelled by hand (no DEM was
available at build time) and most building heights are estimated, because OSM has few of them.
Map data (c) OpenStreetMap contributors, ODbL.
