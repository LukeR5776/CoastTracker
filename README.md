# Block Island Coastal Risk & Bluff Explorer

A full-screen map and live coastal-telemetry app for Block Island (Town of New Shoreham, RI), built for
residents, ferry commuters, students and the Coastal Resilience Committee.

- **Live conditions:** NOAA CO-OPS tide predictions at Old Harbor (8459338), a live storm-surge residual from
  Newport (8452660) and Montauk (8510560), and Open-Meteo marine swell. Cached for 15 minutes, with a mock
  fallback when you're offline.
- **Scenario scrubber:** Live conditions, the RI STORMTOOLS scenarios (+1/+2/+3/+5/+7 ft SLR, 100-year storm,
  1938 Hurricane) and NOAA SLR Viewer projections (2030/2050/2075, Intermediate and High curves).
- **Map layers:** road chokepoints with MLLW flood thresholds, STORMTOOLS flood tiers, 15 ECSU/URI-style
  bluff-to-beach transects with projected crest positions, and community erosion reports.
- **Analytics drawer:** a 72-hour tide + surge chart against the Corn Neck Rd (5.2 ft) and Old Harbor Pier
  (6.0 ft) thresholds, plus a transect inspector.
- **"+ Log Storm Observation":** drop a pin, pick an issue type, add notes and a photo. Photos are saved to
  `backend/uploads/`.
- **Drop-in GIS pipeline:** put STORMTOOLS, NOAA SLR or transect files in `raw_gis/` (or paste an ArcGIS REST
  URL). They are reprojected, clipped to the island, simplified and added to the map automatically.

---

## 1. Quick start

You need **Node.js 18.18+** and **Python 3.10+** (tested with Node 22 and Python 3.13).

### Backend: FastAPI on port 8000

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

API docs: <http://localhost:8000/docs>

### Frontend: Next.js on port 3000 (in a second terminal)

```bash
cd frontend
npm install
npm run dev
```

Then open <http://localhost:3000>.

### Or start both with one command

Do the `pip install` step above first. Then, from the repo root:

```bash
npm install        # also installs frontend/ dependencies
npm run dev        # starts the API (:8000) and the web app (:3000) together
```

`npm run dev` uses `backend/.venv` if it exists, and otherwise uses `python3` from your PATH.

### Production build

```bash
cd frontend && npm run build && npm start      # serves on :3000
cd backend && uvicorn main:app --host 0.0.0.0 --port 8000
```

---

## 2. Project layout

```
.
├── backend/                     FastAPI service
│   ├── main.py                  routes: /api/conditions, /api/tides, /api/risk, /api/observations …
│   ├── services/noaa.py         NOAA CO-OPS + Open-Meteo client, 15-min TTL cache, mock fallback
│   ├── services/cache.py        async TTL cache (stale-on-error)
│   ├── risk.py                  plain-English chokepoint risk summaries
│   ├── storage.py               observations: SQLite (default) or PostGIS
│   ├── scripts/ingest_gis.py    GIS ingestion & clipping pipeline + ArcGIS REST fetcher
│   ├── scripts/generate_starter_data.py   rebuilds the starter GeoJSON
│   ├── scripts/reference/       OSM shoreline used to snap the starter layers
│   ├── uploads/                 observation photos
│   └── data/                    SQLite database (created on first run)
├── frontend/                    Next.js 14 App Router + TypeScript + Tailwind
│   ├── app/page.tsx             app shell & state
│   ├── components/              MapView (MapLibre), TelemetryBar, ControlDock, AnalyticsDrawer …
│   ├── lib/                     API client, scenarios, geometry helpers
│   └── public/data/             starter GeoJSON + imported/ (pipeline output + manifest.json)
├── raw_gis/                     drop zone for downloaded GIS data
└── scripts/dev.mjs              runs both servers
```

The browser only talks to `:3000`. Next.js proxies `/api/*` and `/uploads/*` to the backend (see
`frontend/next.config.mjs`). To point the frontend at another backend, set `BACKEND_URL`.

---

## 3. Configuration

Every setting is optional. Copy `backend/.env.example` to `backend/.env` to change any of them.

| Variable            | Default                         | Purpose                                             |
|---------------------|---------------------------------|-----------------------------------------------------|
| `DATABASE_URL`      | *(empty → SQLite)*              | `postgresql://…` to store observations in PostGIS   |
| `CACHE_TTL_SECONDS` | `900`                           | How long NOAA / Open-Meteo responses are cached     |
| `OFFLINE_MODE`      | `0`                             | `1` = never call external APIs; serve mock data     |
| `MAX_UPLOAD_MB`     | `10`                            | Photo size limit                                    |
| `GIS_DATA_DIR`      | `../frontend/public/data`       | GeoJSON that the risk summaries read                |
| `CORS_ORIGINS`      | `http://localhost:3000,…`       | Origins allowed to call the API directly            |

**PostGIS (optional).** Run `pip install -r requirements-postgis.txt` and set `DATABASE_URL`. The table and
the `postgis` extension are created on startup. If the connection fails, the app logs a warning and keeps
using SQLite.

---

## 4. Real GIS data: download, drop in `raw_gis/`, ingest

The map works on first boot with the starter layers in `frontend/public/data/`. To replace or add to them
with official data:

```bash
cd backend && source .venv/bin/activate
python scripts/ingest_gis.py             # process new or changed files in raw_gis/ once
python scripts/ingest_gis.py --watch     # keep watching raw_gis/ and process new drops
python scripts/ingest_gis.py --force     # reprocess everything
```

What the pipeline does to every layer:

1. Reads GeoJSON, Esri JSON, Shapefile (also zipped), GeoPackage (all layers), KML, or CSV. CSVs can hold a
   WKT `geometry` column, `start_lon,start_lat,end_lon,end_lat` columns for transects, or `lat,lon` columns
   for points.
2. Reprojects to **EPSG:4326** and repairs invalid geometries.
3. Clips to the Block Island box **`minx=-71.62, miny=41.14, maxx=-71.53, maxy=41.24`**.
4. Simplifies in metres (3 m for flood polygons, 0.5 m for transects; change it with `--tolerance`) and
   writes 6-decimal GeoJSON.
5. Writes `frontend/public/data/imported/<category>__<name>.geojson` and updates `manifest.json`. Reload the
   web app and the layers appear under **Layers → Imported GIS layers**.

Category comes from the sub-folder (`raw_gis/stormtools`, `raw_gis/slr`, `raw_gis/transects`) or from
keywords in the file name. **Put the scenario in the file name** (`stormtools_3ft_slr.shp`,
`slr_2ft.geojson`, `stormtools_100yr.geojson`) and the pipeline adds `trigger_ft_mllw`, which makes the
layer fill in when the scenario scrubber reaches that water level. You can also set it by hand with
`--trigger-ft 6.22`.

### 4a. RI STORMTOOLS (URI / RI CRMC)

1. Open the STORMTOOLS hub, <https://stormtools-mainpage-crc-uri.hub.arcgis.com/>, and search for the
   inundation layers you want (sea-level-rise scenarios, 100-year storm, and so on). You can also search
   RIGIS, <https://www.rigis.org/>, for "STORMTOOLS" or "inundation".
2. Choose one option:
   - **Download** the layer as a Shapefile or GeoJSON and save it to `raw_gis/stormtools/`, with the
     scenario in the file name (for example `stormtools_3ft_slr.zip`). Then run
     `python scripts/ingest_gis.py`.
   - **Pull it straight from ArcGIS REST.** On the item page, open *View → URL / Service URL*. Copy the
     FeatureServer or MapServer **layer** URL, which ends in a layer number like `/0`, and run:
     ```bash
     python scripts/ingest_gis.py --fetch "https://…/FeatureServer/0" --name stormtools_3ft_slr --category stormtools
     ```
     The fetcher sends `where=1=1`, `geometry=-71.62,41.14,-71.53,41.24`, `geometryType=esriGeometryEnvelope`,
     `inSR=4326`, `outSR=4326`, `outFields=*` and `f=geojson`. It pages through `exceededTransferLimit`,
     falls back to Esri JSON on older servers, and saves the raw download in `raw_gis/` before processing.

### 4b. NOAA Sea Level Rise Viewer

1. Download polygons from <https://coast.noaa.gov/slrdata/>: choose **Rhode Island**, then download the
   sea-level-rise inundation data (zipped shapefile or geodatabase per foot of SLR). Unzip it and copy the
   layers you want into `raw_gis/slr/`, named by scenario (for example `slr_1ft.shp`, `slr_3ft.shp`).
2. Or pull from NOAA's map services, listed at <https://coast.noaa.gov/arcgis/rest/services/dc_slr>.
   This command was tested:
   ```bash
   python scripts/ingest_gis.py --fetch "https://coast.noaa.gov/arcgis/rest/services/dc_slr/slr_3ft/MapServer/0" \
       --name noaa_slr_3ft_lowlying --category slr
   ```
   Layer 0 of each `slr_Nft` service is the vector "Low-lying Areas" layer. The depth layers are rasters;
   use the downloads in step 1 for the full inundation extent.
3. FEMA flood zones work the same way. This command was also tested and returns 59 polygons for the island:
   ```bash
   python scripts/ingest_gis.py --fetch "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28" \
       --name fema_nfhl_flood_zones --category other
   ```

### 4c. ECSU/URI bluff-to-beach transects and shoreline change

1. Get the transect shapefile or CSV from the ECSU/URI bluff-to-beach monitoring program (the Coastal
   Resilience Committee or the program leads), or download RI shoreline-change transects from RIGIS
   (search "shoreline change"). USGS DSAS outputs also work.
2. Save the file to `raw_gis/transects/` and run `python scripts/ingest_gis.py`.
3. The pipeline normalises the fields so the Transect Inspector can read them:
   - **Rate:** taken from `retreat_rate_ft_yr`, `rate_ft_yr`, `LRR`, `WLR`, `EPR`, `rate` and similar.
     DSAS `LRR`/`EPR`/`WLR` values are in m/yr and are converted to ft/yr. Override with
     `--rate-units m|ft`.
   - **Crest position and landward bearing:** derived from each line. The pipeline assumes the line starts
     on land, as DSAS baselines usually do. If your lines start offshore, pass `--seaward-start`.

Imported transects are clickable and open in the Transect Inspector, just like the starter ones.

---

## 5. Starter data: what's real and what's approximate

| Item | Status |
|------|--------|
| Tide, surge residual, swell | **Live** from NOAA CO-OPS and Open-Meteo (mock only when offline) |
| Old Harbor datums | **Real:** MHHW = 3.22 ft above MLLW (NOAA 8459338) |
| Shoreline, Great Salt Pond, Corn Neck Rd | **Real geometry** from OpenStreetMap (ODbL), in `backend/scripts/reference/` |
| Flood-tier polygons | **Approximate:** land bands measured inland from the real shoreline, modelled on STORMTOOLS tiers |
| Chokepoint thresholds (5.2 / 6.0 / 5.6 / 6.3 / 6.5 / 7.4 ft MLLW) | **Starter estimates.** Corn Neck and Old Harbor come from the project spec; verify all six against town survey or RI LiDAR |
| Transect rates (−3.2 ft/yr at Mohegan Bluffs to +0.8 ft/yr at Sandy Point) | **Representative starter values.** Replace them with the monitoring program's data |
| NOAA SLR curve values, 100-yr and 1938 still-water levels | **Planning approximations** in `frontend/lib/scenarios.ts` |
| Seeded community reports (4) | **Examples,** labelled "Example report" |

Starter values are labelled as such in the app. Don't use them for engineering, permitting or emergency
decisions. To change the starter geometry, edit `backend/scripts/generate_starter_data.py` and run it again.
It prints a check that each chokepoint first floods in the tier that matches its threshold.

**How scenarios map to water level:** each scenario resolves to a still-water level in ft MLLW at Old
Harbor.
- STORMTOOLS "+N ft" = MHHW + N.
- NOAA scenarios = MHHW + the curve's SLR for that year.
- Live = the peak predicted tide + surge over the next 72 hours.

That level decides which flood tiers fill in, what colour each chokepoint is, and what the risk card says.

**Bluff projection:** the projected crest = historical rate × years since 2024. The "SLR-accelerated" case
multiplies erosion by (1 + 0.35 × ft of SLR since 2024) on the selected NOAA curve. This is a planning
heuristic, and the app says so.

---

## 6. API reference (backend, port 8000)

| Method & path | Returns |
|---------------|---------|
| `GET /api/health` | status, storage backend, offline mode |
| `GET /api/conditions` | status badge (Normal / King Tide Watch / Overwash Risk) with reasons, tide now and trend, surge residual per station, swell, next high tide, 72-h peak |
| `GET /api/tides` | hourly series for the past 12 h and next 72 h: `predicted`, `residual` (observed or forecast), `combined`, plus high/low tides and thresholds |
| `GET /api/surge`, `GET /api/marine` | raw cached surge and swell products |
| `GET /api/locations` | chokepoints with thresholds |
| `GET /api/risk/{id}?water_level=6.2&scenario=%2B3%20ft%20SLR&swell_ft=4` | plain-English risk summary |
| `GET /api/observations` | GeoJSON FeatureCollection of reports |
| `POST /api/observations` | multipart: `lat`, `lon`, `issue_type` (`bluff_slump` \| `dune_overwash` \| `staircase_trail_damage` \| `road_flooding`), `notes`, `reporter`, `photo` |
| `DELETE /api/observations/{id}` | removes a report and its photo |
| `POST /api/cache/clear` | forces fresh upstream calls |

Every response has a `source` field per feed: `live`, `stale` (last good value, served when the upstream is
down) or `mock`. The telemetry bar shows a badge whenever a feed isn't live.

---

## 7. Notes and troubleshooting

- **Basemaps.** The map uses CARTO's free **Dark Matter** and **Voyager** GL (vector) styles, which need no
  API key. CARTO's *raster* tile endpoints now return "API key required" watermarked tiles, so they are not
  used. The **Hybrid** basemap is Esri World Imagery with Dark Matter labels on top.
- **"API offline" badge.** The FastAPI server isn't running on :8000, or `BACKEND_URL` points somewhere else.
- **"Mock data" badge.** NOAA or Open-Meteo couldn't be reached, or `OFFLINE_MODE=1`. The app keeps retrying
  every 60 seconds.
- **An imported layer doesn't show up.** Check the `ingest_gis.py` output. A layer with nothing inside the
  Block Island box is skipped with a warning. Reload the page after ingesting.
- **Shapefile not picked up.** The `.shp`, `.dbf` and `.shx` files must all be present, and a `.prj` is
  strongly recommended. In `--watch` mode, files are processed once they stop changing.

## Attribution

Tide and water-level data: NOAA CO-OPS. Swell: Open-Meteo Marine API. Shoreline and roads:
© OpenStreetMap contributors (ODbL). Basemaps: © CARTO, © OpenStreetMap contributors. Imagery: Esri, Maxar,
Earthstar Geographics.
