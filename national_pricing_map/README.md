# National pricing map

The company pricing map, drawn in the app as a **reference layer** behind the
user's work. Analysts switch it on with the **Pricing map** button in the map
toolbar to see which pricing tier their pins fall in.

It is a backdrop and nothing more:

- nothing in it can be clicked, dragged or edited;
- it is never part of the map being built, so it leaves no undo step;
- **it is never included in an export.** A generated KMZ is built from the
  user's pins, areas, paths and cameras alone — this layer cannot reach it.

## Replacing it when pricing changes

Drop the new file in this folder and delete the old one. That is the whole
procedure — no rebuild, no restart, no code change:

```bash
cp "National Pricing Map updated 11.1.2026.kmz" national_pricing_map/
```

The backend notices the new file on the next request and re-reads it. Browsers
cache the layer for an hour, so a user who already had it open sees the change
within the hour or on a hard refresh.

Notes:

- `.kmz` and `.kml` are both accepted.
- If more than one file is present, **the most recently modified one wins** —
  so a forgotten older file cannot quietly take over. Still, deleting the old
  one is the tidier habit.
- If the folder is empty the toggle simply reports that no pricing map is
  installed; nothing else in the app is affected.

## What the app does with the file

`backend/app/reference_layer.py` converts the KML into plain geometry the
browser can draw — placemarks, lines and polygons with their Google Earth
colours — and serves it from `GET /api/reference-layer`. The conversion drops
what a flat basemap cannot use (camera viewpoints, altitudes, excess coordinate
precision), which is what turns a 17 MB KML into a few hundred KB over the wire.

Tier fills are drawn at half the opacity the KML asks for. Google Earth can
afford solid washes because nothing else is on the map; here the user's own pins
have to stay readable through them.

Compose bind-mounts this folder into the backend read-only
(`./national_pricing_map:/app/national_pricing_map:ro`), which is what lets a
file swap take effect without touching the image.
