/*
  Delta GP — Stage 1 OSM Context & Centerline Query
  Track: Circuit de Spa-Francorchamps (spa_francorchamps)
  Working Scenery BBox (S, W, N, E): 50.4150, 5.9450, 50.4550, 5.9950
  Usage: Paste into https://overpass-turbo.eu/ -> Run -> Export as GeoJSON ->
         Load in QGIS -> Filter GP loop to centerline.geojson & save context to osm_context.gpkg
*/
[out:json][timeout:120];
(
  // 1. Track & Roads
  way["highway"~"^(raceway|service|secondary|tertiary|unclassified)$"](50.4150,5.9450,50.4550,5.9950);
  relation["highway"="raceway"](50.4150,5.9450,50.4550,5.9950);

  // 2. Buildings & Grandstands
  way["building"](50.4150,5.9450,50.4550,5.9950);
  relation["building"](50.4150,5.9450,50.4550,5.9950);
  way["leisure"="stadium"](50.4150,5.9450,50.4550,5.9950);

  // 3. Landuse, Forest & Surfaces
  way["landuse"~"^(forest|grass|meadow)$"](50.4150,5.9450,50.4550,5.9950);
  relation["landuse"~"^(forest|grass|meadow)$"](50.4150,5.9450,50.4550,5.9950);
  way["natural"="wood"](50.4150,5.9450,50.4550,5.9950);
  relation["natural"="wood"](50.4150,5.9450,50.4550,5.9950);
  way["surface"~"^(gravel|asphalt)$"](50.4150,5.9450,50.4550,5.9950);

  // 4. Water (Eau Rouge stream & tributaries)
  way["waterway"~"^(stream|river)$"](50.4150,5.9450,50.4550,5.9950);
  way["natural"="water"](50.4150,5.9450,50.4550,5.9950);

  // 5. Bridges & Tunnels
  way["bridge"="yes"](50.4150,5.9450,50.4550,5.9950);
  way["tunnel"="yes"](50.4150,5.9450,50.4550,5.9950);
);
out body;
>;
out skel qt;
