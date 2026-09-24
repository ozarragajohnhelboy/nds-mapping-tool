# National pricing map

The company pricing map, drawn in the app as a **reference layer** behind the
user's work. Analysts switch it from the **Pricing Map** entry of the **Layers**
panel to see which pricing tier their pins fall in.

The entry is the file's own folder tree, Google Earth style: the same folders
(Local Office Address, SOUTHEAST, NORTHEAST … FLORIDA and everything under
them), nested and ordered as the file has them, with a checkbox on every folder
and every placemark. Ticking a folder shows everything in it; a single
placemark — a hub, a region boundary, one tier's polygon — can be shown or
hidden on its own, and a folder whose contents disagree shows a partly-ticked
box. Every session starts with the entry and all its folders shut and nothing
of the pricing map on the map; nothing about it is remembered across reloads.
The file is only fetched once the entry is first opened or ticked.

It is a backdrop and nothing more:

- nothing in it can be dragged or edited — its points take a right-click for
  "Directions from/to here", and that is all;
- it is never part of the map being built, so switching it leaves no undo step;
- **it is never included in an export**, whatever of it is showing. A
  generated KMZ is built from the user's pins, areas, paths and cameras alone —
  this layer cannot reach it.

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
- If the folder is empty the Pricing Map entry simply says that no pricing map
  is installed, with a "Check again" button; a file that cannot be read is
  reported there too, with "Retry". Nothing else in the app is affected.
- Keep the folder structure in Google Earth the way analysts should see it:
  the Layers panel shows it as it is. The one exception is the wrapper Google
  Earth's "Save Place As" adds — the file's document and the single folder
  inside it ("National Pricing Map (UPDATED) 8.19.2026") are the Pricing Map
  entry itself, so its groups appear directly under it.

## What the app does with the file

`backend/app/reference_layer.py` converts the KML into plain geometry the
browser can draw — placemarks, lines and polygons with their Google Earth
colours — and serves it from `GET /api/reference-layer`. Each piece carries its
folder path, the folders' own numbers and its placemark's number, which is what
the Layers panel rebuilds the tree from (`frontend/src/pricingMap.ts`). The
conversion drops what a flat basemap cannot use (camera viewpoints, altitudes,
excess coordinate precision), which is what turns a 17 MB KML into a couple of
MB over the wire.

Tier fills are drawn at half the opacity the KML asks for. Google Earth can
afford solid washes because nothing else is on the map; here the user's own pins
have to stay readable through them.

Compose bind-mounts this folder into the backend read-only
(`./national_pricing_map:/app/national_pricing_map:ro`), which is what lets a
file swap take effect without touching the image.
