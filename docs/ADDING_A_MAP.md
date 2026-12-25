# Adding a new circuit

1. Get an OpenStreetMap GeoPackage for the area (e.g. from download.geofabrik.de, "free" gpkg) and save it as `data/<id>/<id>.gpkg`.
2. Copy `tools/maps/macau.json` to `tools/maps/<id>.json` and edit:
   - `routed`: waypoints `{p:[lon,lat], ele, w, name}`. The builder follows real roads between them.
   - `routed2` / `traced`: further waypoints; `traced` points are joined with straight lines (use for dual carriageways). The last point connects back to the first.
   - `start` (lon,lat of the line), `lengthM` (official length, the world is scaled to match), `summit`, `landmarks`.
3. `python3 tools/extract_sectors.py <id>` writes `public/tracks/<id>/map.json`, 28 files in `sectors/` and a `map_preview.png` to check the layout.
4. Add `src/tracks/circuits/<id>.js` and list it in `src/tracks/registry.js`. The menu, records and ghosts pick it up automatically.

The builder and `src/scene/landmarks.js` still contain Macau-specific landmarks (Grand Lisboa, Guia lighthouse,
Macau Tower). For another city, give the `landmarks` entries your own coordinates and replace the models in
`src/scene/landmarks.js` (branch on `data.id`).
