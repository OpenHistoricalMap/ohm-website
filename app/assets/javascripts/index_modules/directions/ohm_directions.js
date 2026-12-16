//= require ./ohm_routing_network

// OHM additions to the directions panel: the timeslider date and the "no route" message.
// They live here so that directions.js stays close to upstream and only calls these hooks.
OSM.OhmDirections = function (map, routeOutput, getRoute) {
  let dateChangeTimeout;

  // The route without the date, drawn when there is no route on the date
  const undatedRoute = L.featureGroup();
  // Transfers between walking and a train or ship, drawn over the route
  const transfers = L.featureGroup();
  const network = OSM.OhmRoutingNetwork(map);

  // How mixed travels on streets. Cars only exist from CAR_YEAR, see route()
  const STREETS = ["foot", "horse", "carriage", "car"];
  const CAR_YEAR = 1886;
  let street = [new URLSearchParams(location.search).get("street"), OSM.cookies.get("_ohm_mixed_street")]
    .find(value => STREETS.includes(value)) || "foot";

  // Street mode buttons under the mode buttons, shown only for mixed, with the same icons.
  // The search form is in the header and in the sidebar, so each one gets its own buttons.
  function addStreetModes() {
    if ($(".ohm_street_modes").length) return;

    $(".routing_modes").each(function (index) {
      const group = $("<div class='btn-group' role='group'>");
      for (const value of STREETS) {
        const label = $(this).find(`label[for='modes_${value}']`).first();
        group.append(
          $("<input type='radio' class='btn-check' autocomplete='off'>")
            .attr({ id: `ohm_street_${value}_${index}`, name: `ohm_street_${index}`, value }),
          $("<label class='btn btn-outline-secondary px-2 py-1'>")
            .attr({ "for": `ohm_street_${value}_${index}`, "title": label.attr("title") })
            .html(label.html())
        );
      }

      $("<div class='ohm_street_modes d-none gap-2 align-items-center'>")
        .append($("<span class='small text-body-secondary'>").text(OSM.i18n.t("javascripts.directions.streets")), group)
        .insertAfter($(this).parent());
    });
  }

  function updateStreetModes(mode) {
    const year = map.timeslider?.getDate(true);
    $(".ohm_street_modes").toggleClass("d-flex", mode === "mixed").toggleClass("d-none", mode !== "mixed");
    $(".ohm_street_modes input[value='car']").prop("disabled", typeof year === "number" && year < CAR_YEAR);
    $(`.ohm_street_modes input[value='${street}']`).prop("checked", true);
  }

  function modeChangeListener(e) {
    updateStreetModes(e.target.value);
  }

  function streetChangeListener(e) {
    street = e.target.value;
    OSM.cookies.set("_ohm_mixed_street", street, { expires: new Date(Date.now() + (365 * 864e5)) });
    getRoute();
  }

  // True when a route or a "no route" error is showing
  function hasResult() {
    return routeOutput.isVisible() || $("#directions_error:not([hidden])").length > 0;
  }

  // Route again for the new date, after the slider stops moving
  function dateChangeListener() {
    clearTimeout(dateChangeTimeout);
    dateChangeTimeout = setTimeout(function () {
      if (hasResult()) getRoute(false);
    }, 300);
  }

  function clear() {
    undatedRoute.clearLayers().remove();
    transfers.clearLayers().remove();
    $("#ohm_directions_moved, #ohm_directions_date").remove();
  }

  // Ask the engine for a route on the timeslider date. A failed request keeps
  // what it asked for, so showError() can try again without the date.
  function route(engine, points, signal) {
    const year = map.timeslider?.getDate(true);
    const date = map.timeslider?.getDate();

    clear();
    network.setMode(engine.mode);
    updateStreetModes(engine.mode);

    // Keep the street mode of mixed in the URL, so a shared link gives the same route
    const url = new URL(location.href);
    if (engine.mode === "mixed" && street !== "foot") url.searchParams.set("street", street);
    else url.searchParams.delete("street");
    history.replaceState(history.state, "", url);

    if (engine.mode === "mixed") engine.street = street;

    const usesCar = engine.mode === "car" || (engine.mode === "mixed" && street === "car");
    if (usesCar && typeof year === "number" && year < CAR_YEAR) {
      const error = new Error("No cars before " + CAR_YEAR);
      error.reason = "no_cars";
      return Promise.reject(error);
    }

    return engine.getRoute(points, signal, year, date).then(function (result) {
      // There is a route, so the network is no longer needed
      network.hide();
      return { ...result, requested: points, date };
    }, function (error) {
      error.request = { engine, points, signal, year, date };
      throw error;
    });
  }

  // Same rule as the date filter of the routing server: ohm_end is null when the way still exists
  function existsOn(year, start, end) {
    return !(start !== null && start > year) && !(end !== null && end < year);
  }

  // Value for each edge of the line, from GraphHopper [from, to, value] intervals
  function edgeValues(intervals, edgeCount) {
    const values = new Array(edgeCount).fill(null);

    for (const [from, to, value] of intervals) {
      for (let i = from; i < to && i < edgeCount; i++) values[i] = value;
    }

    return values;
  }

  // Parts of the line that did not exist in that year, with their dates
  function missingParts({ line, dates, ways }, year) {
    const edgeCount = line.length - 1;
    const starts = edgeValues(dates.start, edgeCount);
    const ends = edgeValues(dates.end, edgeCount);
    const wayIds = edgeValues(ways?.ids || [], edgeCount);
    const names = edgeValues(ways?.names || [], edgeCount);
    const parts = [];

    for (let i = 0; i < edgeCount; i++) {
      if (existsOn(year, starts[i], ends[i])) continue;

      const last = parts.at(-1);

      if (last && last.to === i && last.start === starts[i] && last.end === ends[i] && last.wayId === wayIds[i]) {
        last.to = i + 1;
      } else {
        parts.push({ from: i, to: i + 1, start: starts[i], end: ends[i], wayId: wayIds[i], name: names[i] });
      }
    }

    return parts.map(part => ({ ...part, line: line.slice(part.from, part.to + 1) }));
  }

  // Way dates are decimal years; ohm_start is -6000 when the way has no start_date
  // and ohm_end is empty or infinite when it has no end_date
  function partDates({ start, end }) {
    const year = value => String(Math.floor(value));
    const hasStart = typeof start === "number" && start > -6000;
    const hasEnd = typeof end === "number" && Number.isFinite(end);

    if (hasStart && hasEnd) return OSM.i18n.t("javascripts.directions.errors.missing_part_between", { start: year(start), end: year(end) });
    if (hasStart) return OSM.i18n.t("javascripts.directions.errors.missing_part_from", { start: year(start) });
    if (hasEnd) return OSM.i18n.t("javascripts.directions.errors.missing_part_until", { end: year(end) });
    return "";
  }

  // Red dots over the parts of the route without the date that did not exist on the date
  const UNDATED_MISSING = { color: "#d93025", opacity: 1, weight: 7, dashArray: "0 12", lineCap: "round", interactive: false };

  function drawMissingParts(missing) {
    for (const part of missing) {
      L.polyline(part.line, UNDATED_MISSING).addTo(undatedRoute);
    }

    undatedRoute.addTo(map);
  }

  // The parts of the line that existed on the date, between the missing parts
  function existingLines(line, missing) {
    const lines = [];
    let from = 0;

    for (const part of [...missing, { from: line.length - 1 }]) {
      if (part.from > from) lines.push(line.slice(from, part.from + 1));
      from = part.to;
    }

    return lines;
  }

  // The missing ways as route steps, so RouteOutput lists them like a normal route:
  // highlight on hover, popup on click. The text links the way in the editor.
  function missingSteps(missing) {
    const escape = text => $("<div>").text(text).html();

    return missing.map(function (part) {
      const name = part.name || (part.wayId ? OSM.i18n.t("javascripts.directions.errors.missing_way_id", { id: part.wayId }) : OSM.i18n.t("javascripts.directions.errors.missing_way_unnamed"));
      let meters = 0;
      for (let i = 1; i < part.line.length; i++) meters += L.latLng(part.line[i - 1]).distanceTo(part.line[i]);

      let text = `${escape(name)} · ${escape(partDates(part))}`;
      if (part.wayId) {
        text += ` <a href="/edit?way=${part.wayId}" target="_blank" title="${escape(OSM.i18n.t("javascripts.directions.errors.missing_way_edit"))}">` +
          "<i class='bi bi-pencil' aria-hidden='true'></i></a>";
      }

      return ["", text, meters, part.line];
    });
  }

  function addNote(message, key, options) {
    message.append($("<p class='mb-0 mt-2 small'>").text(OSM.i18n.t("javascripts.directions.errors." + key, options)));
  }

  // Legend for the route without the date: a line sample drawn like on the map
  const UNDATED_SAMPLES = {
    undated_existed: "<path d='M4 6H32' stroke='#03f' stroke-opacity='0.3' stroke-width='8'/>",
    undated_missing: "<path d='M4 6H32' stroke='#d93025' stroke-width='6' stroke-linecap='round' stroke-dasharray='0 10'/>"
  };

  function addUndatedLegend(message, date) {
    const t = key => OSM.i18n.t("javascripts.directions.errors." + key, { date });
    const legend = $("<div class='mt-2 p-2 rounded small bg-body text-body border'>")
      .append($("<div class='fw-semibold mb-1'>").text(OSM.i18n.t("javascripts.directions.errors.undated_route")));

    for (const [key, path] of Object.entries(UNDATED_SAMPLES)) {
      legend.append($("<div class='d-flex align-items-center gap-2'>").append(
        `<svg width='36' height='12' class='flex-shrink-0' aria-hidden='true'>${path}</svg>`,
        $("<span>").text(t(key))
      ));
    }

    message.append(legend);
  }

  // Link in the "no route" message to show or hide the routing network
  function addNetworkToggle(message) {
    const note = $("<p class='mb-0 mt-2 small'>");
    const link = $("<a href='#'>");

    function refresh() {
      const key = network.isShown() ? "hide_network" : "show_network";
      link.text(OSM.i18n.t("javascripts.directions.errors." + key));
      note.contents().not(link).remove();
      note.prepend(link);

      if (network.isShown()) {
        note.append(" ", document.createTextNode(OSM.i18n.t("javascripts.directions.errors.network_legend")));
        if (map.getZoom() < network.minZoom) {
          note.append(" ", document.createTextNode(OSM.i18n.t("javascripts.directions.errors.network_zoom")));
        }
      }
    }

    link.on("click", function (e) {
      e.preventDefault();
      if (network.isShown()) network.hide();
      else network.show();
      refresh();
    });

    refresh();
    message.append(note);
  }

  async function showError(error) {
    const message = $("<div class='alert alert-danger'>")
      .append($("<p class='mb-0'>").text(error.reason === "no_cars" ?
        OSM.i18n.t("javascripts.directions.errors.no_cars", { year: CAR_YEAR }) :
        OSM.i18n.t("javascripts.directions.errors." + (error.reason || "no_route"))));
    const request = error.request;
    const date = request?.date ?? map.timeslider?.getDate();

    if (date) addNote(message, "date_note", { date });

    if (error.reason && error.reason !== "no_cars") addNetworkToggle(message);

    $("#directions_error")
      .prop("hidden", false)
      .empty()
      .append(message);

    // Both points are on the network, but it is broken on that date:
    // show the route without the date, and mark the parts that did not exist yet
    if (error.reason !== "no_connection" || typeof request?.year !== "number") return;

    let undated;

    try {
      undated = await request.engine.getRoute(request.points, request.signal);
    } catch (undatedError) {
      if (undatedError.name === "AbortError") return;
      if (undatedError.reason === "no_connection") addNote(message, "no_connection_any_date");
      return;
    }

    if (request.signal.aborted) return;

    // Show the route without the date like a normal route, with the missing ways as its steps
    const missing = missingParts(undated, request.year);
    addUndatedLegend(message, date);
    $("#directions_route").prop("hidden", false);
    // RouteOutput draws its blue line only where the route existed: a polyline takes several lines
    routeOutput.write({ ...undated, line: existingLines(undated.line, missing), steps: missingSteps(missing) });
    map.fitBounds(L.latLngBounds(undated.line).pad(0.05));
    drawMissingParts(missing);
  }

  // Points further than this from the nearest way are moved a long way, so say so
  const MOVED_WARNING_METERS = 1000;

  // Tell the user when GraphHopper had to move a point far to reach a way
  function showRouteNotes(result) {
    // The date of the route, under its distance and time
    $("#ohm_directions_date").remove();
    if (result.date) {
      $("<div id='ohm_directions_date'>")
        .text(OSM.i18n.t("javascripts.directions.route_date", { date: result.date }))
        .insertAfter("#directions_route_ascend_descend");
    }

    for (const line of result.transfers || []) {
      L.polyline(line, { color: "#f80", opacity: 0.9, weight: 8 }).addTo(transfers);
    }
    transfers.addTo(map);

    const keys = ["moved_start", "moved_end"];
    const notes = (result.snapped || []).slice(0, 2).map(function (snapped, i) {
      const requested = result.requested?.[i];
      if (!requested) return null;

      const meters = L.latLng(requested).distanceTo(snapped);
      if (meters < MOVED_WARNING_METERS) return null;

      return OSM.i18n.t("javascripts.directions.errors." + keys[i], { distance: (meters / 1000).toFixed(1) });
    }).filter(Boolean);

    $("#ohm_directions_moved").remove();
    if (notes.length === 0) return;

    const box = $("<div id='ohm_directions_moved' class='alert alert-warning small'>");
    for (const note of notes) box.append($("<p class='mb-0'>").text(note));
    $("#directions_route").prepend(box);
  }

  return {
    hasResult,
    route,
    showError,
    showRouteNotes,

    // Add the slider first, the route from the URL needs its date
    init() {
      addOpenHistoricalMapTimeSlider(map);
      addStreetModes();
    },

    enableListeners() {
      map.on("timesliderdatechange", dateChangeListener);
      $(".routing_modes").on("change", "input[name='modes']", modeChangeListener);
      $(".ohm_street_modes").on("change", "input", streetChangeListener);
      $("#sidebar .sidebar-close-controls button").on("click", clear);
    },

    disableListeners() {
      clearTimeout(dateChangeTimeout);
      map.off("timesliderdatechange", dateChangeListener);
      $(".routing_modes").off("change", "input[name='modes']", modeChangeListener);
      $(".ohm_street_modes").off("change", "input", streetChangeListener);
      $("#sidebar .sidebar-close-controls button").off("click", clear);
      clear();
      network.hide();
    }
  };
};
