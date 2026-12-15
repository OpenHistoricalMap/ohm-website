//= require polyline_decoder

(function () {
  function GraphHopperEngine(modeId, vehicleType, profile) {
    const GH_INSTR_MAP = {
      "-3": "sharp-left",
      "-2": "left",
      "-1": "slight-left",
      "0": "straight",
      "1": "slight-right",
      "2": "right",
      "3": "sharp-right",
      "4": "destination", // finish reached
      "5": "destination", // via reached
      "6": "roundabout",
      "-7": "fork-left",
      "7": "fork-right",
      "-98": "u-turn-left", // unknown direction u-turn
      "-8": "u-turn-left", // left u-turn
      "8": "u-turn-right" // right u-turn
    };

    function _processDirections(path) {
      const line = OSM.decodePolyline(path.points, { precision: 5 });

      const steps = path.instructions.map(instr => [
        GH_INSTR_MAP[instr.sign],
        instr.text,
        instr.distance,
        line.slice(instr.interval[0], instr.interval[1] + 1)
      ]);

      steps.at(-1)[0] = "destination";

      return {
        line,
        steps,
        distance: path.distance,
        time: path.time / 1000,
        ascend: path.ascend,
        descend: path.descend,
        // [from, to, decimal year] intervals over the line points, see OhmDirections
        dates: { start: path.details?.ohm_start || [], end: path.details?.ohm_end || [] },
        // [from, to, value] intervals of the OHM way id and name, to list the missing ways
        ways: { ids: path.details?.osm_way_id || [], names: path.details?.street_name || [] },
        // Walking links between a street and a station or port (mixed), as lines
        transfers: path.instructions
          .filter(instr => instr.street_name?.startsWith("Transfer"))
          .map(instr => line.slice(instr.interval[0], instr.interval[1] + 1)),
        // Where GraphHopper put each point on the network, as {lat, lng}
        snapped: path.snapped_waypoints ? OSM.decodePolyline(path.snapped_waypoints, { precision: 5 }) : []
      };
    }

    // Say why there is no route, from the first GraphHopper hint
    function _routeError(hint, pointCount) {
      const error = new Error(hint?.message);

      if (hint?.details?.endsWith("PointNotFoundException")) {
        error.reason = hint.point_index === pointCount - 1 ? "no_road_near_end" : "no_road_near_start";
      } else if (hint?.details?.endsWith("ConnectionNotFoundException")) {
        error.reason = "no_connection";
      }

      return error;
    }

    return {
      mode: modeId,
      provider: "graphhopper",
      draggable: false,

      getRoute: function (points, signal, year, date) {
        // GraphHopper Directions API documentation https://docs.graphhopper.com
        const query = {
          profile: vehicleType,
          locale: OSM.i18n.locale,
          elevation: false,
          instructions: true,
          details: ["ohm_start", "ohm_end", "osm_way_id", "street_name"],
          points: points.map(({ lat, lng }) => [lng, lat])
        };
        // Ferries are not used to snap a point by default, so the ship profile could never start
        if (vehicleType === "ship") query.snap_preventions = [];

        const demoQuery = new URLSearchParams({ profile });

        for (const { lat, lng } of points) {
          demoQuery.append("point", [lat, lng]);
        }

        if (date) demoQuery.set("date", date);

        // Skip ways that did not exist on the timeslider date
        if (typeof year === "number") {
          query.custom_model = { priority: [{ "if": `ohm_start > ${year} || ohm_end < ${year}`, "multiply_by": "0" }] };
        }

        const meta = {
          credit: "GraphHopper",
          creditlink: "https://www.graphhopper.com/",
          // OHM routing test page, on the same host as the routing endpoint
          demolink: new URL("/?" + demoQuery, OSM.GRAPHHOPPER_URL).href
        };

        return fetch(OSM.GRAPHHOPPER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query), signal })
          .then(response => response.json())
          .then(({ paths, hints }) => {
            if (!paths || paths.length === 0) throw _routeError(hints?.[0], points.length);

            return { ..._processDirections(paths[0]), ...meta };
          });
      }
    };
  }

  OSM.directionsEngines.add(new GraphHopperEngine("car", "car", "car"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("foot", "foot", "foot"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("horse", "horse", "horse"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("carriage", "carriage", "carriage"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("train", "train", "train"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("ship", "ship", "ship"), true);
  OSM.directionsEngines.add(new GraphHopperEngine("mixed", "mixed", "mixed"), true);
}());
