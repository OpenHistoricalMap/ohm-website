// The routing graph (GraphHopper /mvt tiles) drawn on the OHM vector map: the ways that
// the chosen mode can use on the timeslider date in grey, and the parts that are not
// connected to the rest of the network in magenta. In mixed, the transfers between
// walking and a train or ship are orange.
OSM.OhmRoutingNetwork = function (map) {
  const SOURCE = "ohm_routing_network";
  const WAYS = SOURCE + "_ways";
  const ISLANDS = SOURCE + "_islands";
  const TRANSFERS = SOURCE + "_transfers";
  // GraphHopper only serves tiles from zoom 10
  const MIN_ZOOM = 10;

  let shown = false;
  let mode = "car";
  let retryTimeout;

  // Tile values are text; access is "forward | backward"
  const has = name => ["!=", ["get", name], "false | false"];
  const isFerry = ["==", ["get", "road_environment"], "ferry"];

  // Same access rules as the custom models of the routing server
  const ACCESS = {
    car: has("car_access"),
    carriage: has("car_access"),
    foot: has("foot_access"),
    horse: ["all",
      ["!=", ["get", "road_class"], "motorway"],
      ["any", has("car_access"), has("foot_access"), ["in", ["get", "road_class"], ["literal", ["bridleway", "track"]]]]],
    train: has("ohm_rail_access"),
    ship: isFerry,
    mixed: ["any", has("foot_access"), has("ohm_rail_access"), isFerry]
  };

  function tileUrl() {
    return new URL(OSM.GRAPHHOPPER_URL).origin + "/mvt/{z}/{x}/{y}.mvt";
  }

  // Same rule as the date filter of the routing server
  function dateFilter() {
    const year = map.timeslider?.getDate(true);

    if (typeof year !== "number") return true;

    // ohm_end is "Infinity" when the way still exists; a style can't hold Infinity
    // itself (it becomes null in JSON), so the fallbacks are large finite years
    return ["all",
      ["<=", ["to-number", ["get", "ohm_start"], -1e9], year],
      [">=", ["to-number", ["get", "ohm_end"], 1e9], year]];
  }

  function filters() {
    const island = ["==", ["get", mode + "_subnetwork"], "true"];
    const base = ["all", ACCESS[mode] || ACCESS.car, dateFilter()];

    // Only the mixed profile uses transfers; older servers have no ohm_transfer
    const transfer = mode === "mixed" ? ["==", ["get", "ohm_transfer"], "true | true"] : false;

    return {
      [WAYS]: [...base, ["!", island]],
      [ISLANDS]: [...base, island],
      [TRANSFERS]: ["all", transfer, dateFilter()]
    };
  }

  function glMap() {
    return map.timeslider?.getRealGlMap?.();
  }

  // The style must be loaded before layers can be added, and a new base layer
  // brings a new style, so try again until it is ready
  function add() {
    clearTimeout(retryTimeout);
    if (!shown) return;

    const gl = glMap();

    if (!gl || !gl.style || !gl.style._loaded) {
      retryTimeout = setTimeout(add, 200);
      return;
    }

    if (!gl.getSource(SOURCE)) {
      gl.addSource(SOURCE, { type: "vector", tiles: [tileUrl()], minzoom: MIN_ZOOM, maxzoom: 14 });
    }

    // Below the labels of the base map
    const beforeId = gl.getStyle().layers.find(layer => layer.type === "symbol")?.id;
    // "zoom" must be the top-level expression, so one width ramp per layer
    const lineWidth = scale => ["interpolate", ["linear"], ["zoom"], MIN_ZOOM, 1.5 * scale, 16, 4 * scale];

    if (!gl.getLayer(WAYS)) {
      gl.addLayer({
        "id": WAYS,
        "type": "line",
        "source": SOURCE,
        "source-layer": "roads",
        "minzoom": MIN_ZOOM,
        "paint": { "line-color": "#555", "line-opacity": 0.6, "line-width": lineWidth(1) }
      }, beforeId);
    }

    if (!gl.getLayer(ISLANDS)) {
      gl.addLayer({
        "id": ISLANDS,
        "type": "line",
        "source": SOURCE,
        "source-layer": "roads",
        "minzoom": MIN_ZOOM,
        "paint": { "line-color": "#e0e", "line-opacity": 0.9, "line-width": lineWidth(2) }
      }, beforeId);
    }

    if (!gl.getLayer(TRANSFERS)) {
      gl.addLayer({
        "id": TRANSFERS,
        "type": "line",
        "source": SOURCE,
        "source-layer": "roads",
        "minzoom": MIN_ZOOM,
        "paint": { "line-color": "#f80", "line-opacity": 0.9, "line-width": lineWidth(2) }
      }, beforeId);
    }

    update();
  }

  function update() {
    const gl = glMap();

    if (!shown || !gl?.getLayer(WAYS)) return;

    for (const [id, filter] of Object.entries(filters())) gl.setFilter(id, filter);
  }

  function remove() {
    clearTimeout(retryTimeout);

    const gl = glMap();

    if (!gl?.style?._loaded) return;

    for (const id of [TRANSFERS, ISLANDS, WAYS]) {
      if (gl.getLayer(id)) gl.removeLayer(id);
    }

    if (gl.getSource(SOURCE)) gl.removeSource(SOURCE);
  }

  // After the timeslider listener has made the new GL map
  function addLater() {
    clearTimeout(retryTimeout);
    retryTimeout = setTimeout(add, 0);
  }

  function show() {
    if (shown) return;
    shown = true;
    map.on("timesliderdatechange", update);
    map.on("baselayerchange", addLater);
    add();
  }

  function hide() {
    if (!shown) return;
    shown = false;
    map.off("timesliderdatechange", update);
    map.off("baselayerchange", addLater);
    remove();
  }

  return {
    show,
    hide,
    isShown: () => shown,
    // The zoom from which the network is drawn
    minZoom: MIN_ZOOM,

    setMode(newMode) {
      if (newMode === mode) return;
      mode = newMode;
      update();
    }
  };
};
