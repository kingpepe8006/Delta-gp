# Delta GP — Stage 1 GIS Research Pack (`spa_francorchamps`)

## Pack Status & Contents

### Included in this Archive
- `verified_specs.csv` — Verified circuit & visual specs (`VERIFY` flags preserved for unconfirmed measurements).
- `youtube_links.txt` — 4 audited onboard POV URLs + extra aerial/track-walk search queries.
- `visual_reference_audit.md` — Frame-by-frame visual extraction from all 4 onboard videos (kerbs, permanent vs. F1 barriers, runoff paint, asphalt PBR notes, landmarks, Ardennes flora).
- `overpass_query.overpassql` — Ready-to-run Overpass Turbo QL script for the working BBox.
- `bbox_spa_francorchamps.geojson` — Working scenery bounding box polygon (`EPSG:4326`) for QGIS / Geoportail Wallonie DEM clipping.

### External GIS Binaries Still Required (Download Locally & Add to Zip)
Because raw GIS rasters and live OSM exports must be fetched from official portals, drop these files into this archive once exported:
1. `centerline.geojson` — Run `overpass_query.overpassql`, filter in QGIS to the single closed **7.004 km clockwise GP loop** (excluding F1/Endurance pit lanes, karting track, and 2022 FIM moto bypass at Speaker's Corner).
2. `osm_context.gpkg` — Export the Overpass layers (roads, buildings, landuse, water, bridges, tunnels) to GeoPackage.
3. `dem_wallonia_1m.tif` — Download **Relief de la Wallonie – MNT (DTM) 2021–2022** (1 m LiDAR, CC BY 4.0) from `geoportail.wallonie.be`, clip to `bbox_spa_francorchamps.geojson`.
4. `dem_glo30_surround.tif` — Optional Copernicus GLO-30 (30 m) GeoTIFF for distant horizon hills.

## Build Hygiene Reminder
Keep `spa_francorchamps_gis_pack.zip` and all raw GIS files (`.tif`, `.gpkg`, `.geojson`) strictly **out of `public/`, `dist/`, and Android APK builds**.
