// Kartenhintergrund für Übersicht und Eintragsformular.
// Den MapTiler-Schlüssel setzt erst die Veröffentlichung ein (GitHub-Secret MAPTILER_KEY),
// er steht also nicht im Repository. Ohne gültigen Schlüssel wird die bisherige Karte gezeigt.
(function () {
  const key = "__MAPTILER_KEY__";
  const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  const carto = () => L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=cb1_3u3g_1_f96f1132efea9e302ef77176", {
    attribution: osm + ' &copy; <a href="https://carto.com/attributions">CARTO</a>', subdomains: "abcd", maxZoom: 19
  });

  window.addBaseMap = function (map) {
    if (key.startsWith("__")) return carto().addTo(map);
    const satellite = L.tileLayer("https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=" + encodeURIComponent(key), {
      tileSize: 512, zoomOffset: -1, maxZoom: 20, crossOrigin: true,
      attribution: '<a href="https://www.maptiler.com"><img src="https://api.maptiler.com/resources/logo.svg" alt="MapTiler" height="14"></a> '
        + '<a href="https://www.maptiler.com/copyright/">&copy; MapTiler</a> ' + osm
    });
    let loaded = false, errors = 0;
    satellite.on("tileload", () => { loaded = true; });
    satellite.on("tileerror", () => {
      // Schlüssel gesperrt oder Kontingent aufgebraucht: lieber die Ersatzkarte als gar keine.
      if (!loaded && ++errors === 3) { map.removeLayer(satellite); carto().addTo(map); }
    });
    return satellite.addTo(map);
  };
})();
