# Player vehicle GLB

Add the selected `.glb` file to this directory and set `playerVehicle` in `manifest.json` to its exact filename (for example, `car.glb`). Until a file is configured, the built-in vehicle remains visible. A load failure also keeps the built-in vehicle and reports the cause in the console.

The imported model is fitted to the selected vehicle's existing visual bounds, centered horizontally, and placed with its lowest point at `y = 0`. The default expected forward direction is local `+Z`; change `MODEL_YAW_OFFSET` in `src/game/carView.ts` if the asset faces another direction. Wheel candidates are logged after loading. If their names do not match the automatic `wheel` / `tire` / `rim` / `fl` / `fr` / `rl` / `rr` matcher, set exact node names in `MANUAL_WHEEL_NODE_NAMES` there. The wheel's thinnest bounding-box axis is used for rolling; inspect the asset if its wheel geometry uses an unusual orientation.
