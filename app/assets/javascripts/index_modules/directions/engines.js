//= require_self
//= require ./engines/ohm_graphhopper

OSM.directionsEngines = [];

OSM.directionsEngines.add = function (engine, supportsHTTPS) {
  if (location.protocol === "http:" || supportsHTTPS) {
    engine.id = engine.provider + "_" + engine.mode;
    OSM.directionsEngines.push(engine);
  }
};
