import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

/** Widok, gdy nie ma czego pokazać: województwo zachodniopomorskie. */
const HOME: L.LatLngBoundsLiteral = [[52.62, 14.12], [54.56, 16.95]];

export interface MapPoint {
  offerId?: number;
  lat: number;
  lon: number;
  /** Status oferty, od którego zależy kolor kropki. */
  status: string | null;
  title: string;
  text: string;
  href?: string;
}

/** Tytuły ofert to obca treść, więc dymek składamy z węzłów, nigdy z HTML. */
function popup(points: MapPoint[]): HTMLElement {
  const list = document.createElement("div");
  for (const p of points) {
    const row = list.appendChild(document.createElement("p"));
    const title = row.appendChild(document.createElement(p.href ? "a" : "b"));
    title.textContent = p.title;
    if (p.href) title.setAttribute("href", p.href);
    row.appendChild(document.createElement("br"));
    row.appendChild(document.createTextNode(p.text));
  }
  return list;
}

/**
 * Mapa OpenStreetMap z kropkami. Oferty w tym samym miejscu (np. ta sama wieś bez ulicy)
 * dzielą jedną kropkę z liczbą, żeby się nie zasłaniały.
 */
export function MapView({ points, active = null, circle = 0, zoom = 13, label }: {
  points: MapPoint[]; active?: number | null; circle?: number; zoom?: number; label: string;
}) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<{ map: L.Map; dots: L.LayerGroup; view: string; markers: Map<number, L.Marker> }>(null);
  // grupa odświeża się co chwilę: kropki rysujemy od nowa tylko po zmianie, żeby nie zamykać dymków
  const data = JSON.stringify([points, circle]);

  useEffect(() => {
    const created = L.map(element.current!, { scrollWheelZoom: false }).fitBounds(HOME);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(created);
    map.current = { map: created, dots: L.layerGroup().addTo(created), view: "", markers: new Map() };
    return () => { created.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const { map: m, dots, view, markers } = map.current!;
    dots.clearLayers();
    markers.clear();
    const places = new Map<string, MapPoint[]>();
    for (const p of points) {
      const key = `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
      places.set(key, [...(places.get(key) ?? []), p]);
    }
    for (const here of places.values()) {
      const { lat, lon, status } = here[0]!;
      if (circle) L.circle([lat, lon], { radius: circle, weight: 1 }).addTo(dots);
      const dot = document.createElement("span");
      dot.className = "dot";
      if (status && here.every((p) => p.status === status)) dot.dataset.status = status;
      if (here.length > 1) dot.textContent = String(here.length);
      const marker = L.marker([lat, lon], {
        icon: L.divIcon({ html: dot, className: "", iconSize: [22, 22], iconAnchor: [11, 11] }),
        title: here.map((p) => p.title).join(", "),
      }).bindPopup(popup(here)).addTo(dots);
      for (const p of here) if (p.offerId !== undefined) markers.set(p.offerId, marker);
    }
    // przybliżenie zmieniamy tylko wtedy, gdy zmieniły się miejsca, nie po każdym odświeżeniu
    const next = [...places.keys()].sort().join(";");
    if (next !== view) {
      map.current!.view = next;
      if (points.length) m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { maxZoom: zoom, padding: [30, 30] });
      else m.fitBounds(HOME);
    }
  }, [data, zoom]);

  // wyróżnienie bez rysowania kropek od nowa, żeby nie zamykać dymków
  useEffect(() => {
    const marker = active === null ? undefined : map.current!.markers.get(active);
    const dot = marker?.getElement()?.querySelector(".dot");
    if (!marker || !dot) return;
    dot.classList.add("active");
    marker.setZIndexOffset(1000);
    return () => {
      dot.classList.remove("active");
      marker.setZIndexOffset(0);
    };
  }, [active, data]);

  return <div className="map" ref={element} role="region" aria-label={label} />;
}
