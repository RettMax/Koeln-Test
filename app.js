// Verhalten wie eine App: kein Zoomen der Oberfläche. Die Karte zoomt Leaflet selbst.
// Safari ignoriert "user-scalable=no", deshalb wird die Zoom-Geste hier abgefangen.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

// Damit iOS beim Antippen den gedrückten Zustand (:active) zeigt.
document.addEventListener("touchstart", () => {}, { passive: true });
