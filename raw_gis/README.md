# raw_gis/ — drop zone for downloaded GIS data

Put downloads in the matching sub-folder, then run `python scripts/ingest_gis.py` from `backend/`
(or `--watch` to process new drops automatically):

| Folder        | Put here                                                          |
|---------------|-------------------------------------------------------------------|
| `stormtools/` | RI STORMTOOLS inundation / flood polygons                         |
| `slr/`        | NOAA Sea Level Rise Viewer inundation polygons                    |
| `transects/`  | ECSU/URI bluff-to-beach transects, DSAS transects (shp, csv, ...) |

Accepted formats: `.geojson`, `.json` (GeoJSON or Esri JSON), `.shp` (+ `.dbf`, `.shx`, `.prj`),
`.zip` (zipped shapefile), `.gpkg`, `.kml`, `.csv`.

Tip: put the scenario in the file name (`stormtools_3ft_slr.shp`, `slr_2ft.geojson`,
`stormtools_100yr.geojson`) and the app will tie the layer to the scenario scrubber automatically.

Everything except this README and the folder skeleton is git-ignored.
