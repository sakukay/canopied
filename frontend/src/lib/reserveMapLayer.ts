import type L from "leaflet";

export const RESERVE_LABEL_MIN_ZOOM = 12;
export const MAX_VISIBLE_RESERVE_LABELS = 5;

export interface LabelPixelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function boxesOverlap(a: LabelPixelBox, b: LabelPixelBox): boolean {
  return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

export function clampCenterToBounds(
  center: { lat: number; lng: number },
  bounds: { getSouth: () => number; getNorth: () => number; getWest: () => number; getEast: () => number },
): [number, number] {
  const lat = Math.min(bounds.getNorth(), Math.max(bounds.getSouth(), center.lat));
  const lng = Math.min(bounds.getEast(), Math.max(bounds.getWest(), center.lng));
  return [lat, lng];
}

export function renderDeclutteredReserveLabels(
  LRef: typeof L,
  map: L.Map,
  reserveGroup: L.FeatureGroup,
  labelGroup: L.LayerGroup,
  showReserves: boolean,
): void {
  labelGroup.clearLayers();
  if (!showReserves || map.getZoom() < RESERVE_LABEL_MIN_ZOOM) {
    return;
  }

  const mapBounds = map.getBounds();
  const placedBoxes: LabelPixelBox[] = [];
  const seenNames = new Set<string>();

  reserveGroup.eachLayer((layer) => {
    if (placedBoxes.length >= MAX_VISIBLE_RESERVE_LABELS) return;
    const featLayer = layer as L.Polygon & {
      feature?: { properties?: { name?: string } };
      getBounds?: () => L.LatLngBounds;
    };
    if (typeof featLayer.getBounds !== "function") return;
    const polyBounds = featLayer.getBounds();
    if (!polyBounds.isValid() || !mapBounds.intersects(polyBounds)) return;

    const rawName = featLayer.feature?.properties?.name || "Protected forest";
    const name = rawName.trim() || "Protected forest";
    const dedupKey = name.toLowerCase();
    if (seenNames.has(dedupKey)) return;

    const polyCenter = polyBounds.getCenter();
    const [lat, lng] = mapBounds.contains(polyCenter)
      ? [polyCenter.lat, polyCenter.lng]
      : clampCenterToBounds(polyCenter, mapBounds);

    const pt = map.latLngToContainerPoint(LRef.latLng(lat, lng));
    const estW = Math.min(200, Math.max(96, name.length * 7.2 + 24));
    const estH = 28;
    const pad = 8;
    const candidateBox: LabelPixelBox = {
      left: pt.x - estW / 2 - pad,
      right: pt.x + estW / 2 + pad,
      top: pt.y - estH / 2 - pad,
      bottom: pt.y + estH / 2 + pad,
    };

    if (placedBoxes.some((existing) => boxesOverlap(existing, candidateBox))) {
      return;
    }

    seenNames.add(dedupKey);
    placedBoxes.push(candidateBox);

    const span = document.createElement("span");
    span.textContent = name;
    const anchor = LRef.marker([lat, lng], {
      interactive: false,
      keyboard: false,
      opacity: 0,
      icon: LRef.divIcon({
        className: "",
        html: "",
        iconSize: [0, 0],
      }),
    });
    anchor.bindTooltip(span, {
      permanent: true,
      direction: "center",
      className: "rlabel",
    });
    labelGroup.addLayer(anchor);
  });
}
