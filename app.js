// Verhalten wie eine App: kein Zoomen der Oberfläche. Die Karte zoomt Leaflet selbst.
// Safari ignoriert "user-scalable=no", deshalb wird die Zoom-Geste hier abgefangen.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

// Damit iOS beim Antippen den gedrückten Zustand (:active) zeigt.
document.addEventListener("touchstart", () => {}, { passive: true });

// Als App vom iPhone-Homescreen: iOS legt sonst eine Unschärfe über den oberen Rand und
// lässt unten einen Streifen frei. Gegen die Unschärfe hilft ein deckender Balken in Seitenfarbe.
if (navigator.standalone === true) {
  document.documentElement.classList.add("ios-app");
  document.addEventListener("DOMContentLoaded", () => {
    const edge = document.createElement("div");
    edge.className = "ios-edge";
    edge.setAttribute("aria-hidden", "true");
    document.body.prepend(edge);
  });
}
