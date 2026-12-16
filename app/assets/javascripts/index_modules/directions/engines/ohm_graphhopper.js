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

    // Icon of a travel mode, the same as its button in the directions form
    function _modeIcon(mode) {
      if (mode === "transfer") {
        const title = OSM.i18n.t("javascripts.directions.modes.transfer");
        return `<i class="bi bi-arrow-left-right me-1" title="${title}" aria-label="${title}"></i>`;
      }
      const label = $(`label[for='modes_${mode}']`);
      return `<span class="me-1" title="${label.attr("title")}">${label.html()}</span>`;
    }

    // Value of a [from, to, value] path detail at a point index
    function _detailAt(detail, index) {
      return detail?.find(([from, to]) => index >= from && index < to)?.[2];
    }

    function _stepMode({ details }, index, street) {
      if (_detailAt(details?.ohm_transfer, index)) return "transfer";
      if (_detailAt(details?.road_environment, index) === "ferry") return "ship";
      if (_detailAt(details?.ohm_rail_access, index)) return "train";
      return street;
    }

    // In mixed, start each step with the icon of how it is travelled
    function _stepText(path, instr, street) {
      if (vehicleType !== "mixed" || instr.sign === 4) return instr.text;
      return _modeIcon(_stepMode(path, instr.interval[0], street)) + instr.text;
    }

    function _processDirections(path, street) {
      const line = OSM.decodePolyline(path.points, { precision: 5 });

      const steps = path.instructions.map(instr => [
        GH_INSTR_MAP[instr.sign],
        _stepText(path, instr, street),
        instr.distance,
        line.slice(instr.interval[0], instr.interval[1] + 1)
      ]);

      steps.at(-1)[0] = "destination";

      return {
        line,
        steps,
        distance: path.distance,
        // No ascend and descend: the router has no elevation data, they would always be 0
        time: path.time / 1000,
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
      // mixed only: how to travel on streets, foot, horse, carriage or car
      street: "foot",

      getRoute: function (points, signal, year, date) {
        // mixed uses the profile of its street mode, e.g. mixed_horse
        const street = vehicleType === "mixed" ? this.street : null;
        const ghProfile = street && street !== "foot" ? `mixed_${street}` : vehicleType;
        // GraphHopper Directions API documentation https://docs.graphhopper.com
        const query = {
          profile: ghProfile,
          locale: OSM.i18n.locale,
          elevation: false,
          instructions: true,
          details: ["ohm_start", "ohm_end", "osm_way_id", "street_name"].concat(
            vehicleType === "mixed" ? ["ohm_transfer", "road_environment", "ohm_rail_access"] : []
          ),
          points: points.map(({ lat, lng }) => [lng, lat])
        };
        // Ferries are not used to snap a point by default, so the ship profile could never start
        if (vehicleType === "ship") query.snap_preventions = [];

        const demoQuery = new URLSearchParams({ profile: street ? ghProfile : profile });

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

            return { ..._processDirections(paths[0], street), ...meta };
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
