"use client";

import "leaflet/dist/leaflet.css";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { GeoJsonGeometry, ReserveFeatureCollection } from "@/lib/api";
import {
  buildPointGeometry,
  buildPolygonGeometry,
  computePaddedPixelOffset,
  estimatePolygonAreaHa,
  roundCoord6,
} from "@/lib/geo";
import { renderDeclutteredReserveLabels } from "@/lib/reserveMapLayer";

export interface MapFocusTarget {
  lat: number;
  lon: number;
  zoom?: number;
  seq: number;
}

export interface PlotMapDrawState {
  active: boolean;
  vertexCount: number;
  pinMode: boolean;
}

export interface PlotMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  startDraw: () => void;
  finishDraw: () => boolean;
  cancelDraw: () => void;
  startPinMode: () => void;
  clearPlot: () => void;
  flyToPlot: () => void;
}

interface PlotMapProps {
  geometry: GeoJsonGeometry | null;
  declaredAreaHa?: number | null;
  gpsAccuracyMeters?: number | null;
  walkCorners?: [number, number][];
  reserves: ReserveFeatureCollection | null;
  showReserves?: boolean;
  focusTarget: MapFocusTarget | null;
  allowClickPin?: boolean;
  onMapReady?: (handle: PlotMapHandle | null) => void;
  onDrawStateChange?: (state: PlotMapDrawState) => void;
  onGeometryChange: (
    geometry: GeoJsonGeometry | null,
    estimatedAreaHa?: number | null,
    source?: "pin" | "draw",
    vertexCount?: number,
  ) => void;
  onDrawTooFewVertices?: () => void;
}

const ESRI_WORLD_IMAGERY_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const MAP_ATTRIBUTION =
  "Map data: Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getSmartPadding(): {
  paddingTopLeft: [number, number];
  paddingBottomRight: [number, number];
} {
  if (typeof window === "undefined") {
    return { paddingTopLeft: [540, 80], paddingBottomRight: [90, 80] };
  }
  if (window.innerWidth <= 760) {
    const wzEl = document.querySelector(".wz");
    const sheetHeight = wzEl
      ? Math.round(wzEl.getBoundingClientRect().height) || Math.round(window.innerHeight * 0.58)
      : Math.round(window.innerHeight * 0.58);
    const maxBottomPad = Math.max(80, window.innerHeight - 68 - 120);
    const bottomPad = Math.min(sheetHeight + 24, maxBottomPad);
    return {
      paddingTopLeft: [24, 68],
      paddingBottomRight: [24, bottomPad],
    };
  }
  const railWide = document.body.classList.contains("rail-wide");
  const wzWide = Boolean(document.querySelector(".wz.wide"));
  const leftOffset = (railWide ? 268 : 96) + (wzWide ? 620 : 448);
  return {
    paddingTopLeft: [Math.min(leftOffset, Math.round(window.innerWidth * 0.58)), 80],
    paddingBottomRight: [88, 80],
  };
}

function flyToPaddedLatLon(
  map: L.Map,
  lat: number,
  lon: number,
  zoom: number,
): void {
  const pad = getSmartPadding();
  const { dx, dy } = computePaddedPixelOffset(
    pad.paddingTopLeft,
    pad.paddingBottomRight,
  );
  const projected = map.project([lat, lon], zoom);
  const offsetCenter = map.unproject(projected.add(L.point(dx, dy)), zoom);
  if (prefersReducedMotion()) {
    map.setView(offsetCenter, zoom, { animate: false });
  } else {
    map.flyTo(offsetCenter, zoom, { duration: 0.7 });
  }
}

function createPrototypePinIcon(): L.DivIcon {
  return L.divIcon({
    html: '<div class="pinm"></div>',
    className: "",
    iconSize: [30, 30],
    iconAnchor: [15, 30],
  });
}

function createVertexIcon(): L.DivIcon {
  return L.divIcon({
    html: '<div class="vert"></div>',
    className: "",
    iconSize: [12, 12],
    iconAnchor: [6, 6],
  });
}

export default function PlotMap({
  geometry,
  declaredAreaHa = null,
  gpsAccuracyMeters = null,
  walkCorners = [],
  reserves,
  showReserves = true,
  focusTarget,
  allowClickPin = true,
  onMapReady,
  onDrawStateChange,
  onGeometryChange,
  onDrawTooFewVertices,
}: PlotMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const plotLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const drawLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const walkLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const reserveLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const reserveLabelGroupRef = useRef<L.LayerGroup | null>(null);
  const showReservesRef = useRef(showReserves);
  showReservesRef.current = showReserves;

  const onGeometryChangeRef = useRef(onGeometryChange);
  const onDrawStateChangeRef = useRef(onDrawStateChange);
  const onDrawTooFewVerticesRef = useRef(onDrawTooFewVertices);
  const onMapReadyRef = useRef(onMapReady);
  const allowClickPinRef = useRef(allowClickPin);

  const modeRef = useRef<"idle" | "draw" | "pin">("idle");
  const drawVertsRef = useRef<[number, number][]>([]);
  const lastSyncedJsonRef = useRef<string>("");
  const lastFocusSeqRef = useRef<number>(-1);
  const latestGeometryRef = useRef<{
    geometry: GeoJsonGeometry | null;
    declaredAreaHa: number | null;
    gpsAccuracyMeters: number | null;
  }>({ geometry, declaredAreaHa, gpsAccuracyMeters });

  latestGeometryRef.current = { geometry, declaredAreaHa, gpsAccuracyMeters };

  onGeometryChangeRef.current = onGeometryChange;
  onDrawStateChangeRef.current = onDrawStateChange;
  onDrawTooFewVerticesRef.current = onDrawTooFewVertices;
  onMapReadyRef.current = onMapReady;
  allowClickPinRef.current = allowClickPin;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const initialCenter: [number, number] =
      geometry?.type === "Point"
        ? [geometry.coordinates[1], geometry.coordinates[0]]
        : [6.58, 80.12];

    const map = L.map(container, {
      center: initialCenter,
      zoom: 12,
      attributionControl: true,
      zoomControl: false,
      doubleClickZoom: false,
    });

    map.attributionControl.setPrefix(false);
    map.attributionControl.addAttribution(MAP_ATTRIBUTION);

    L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
      maxZoom: 19,
    }).addTo(map);

    const reserveGroup = L.featureGroup().addTo(map);
    const reserveLabelGroup = L.layerGroup().addTo(map);
    const plotGroup = L.featureGroup().addTo(map);
    const drawGroup = L.featureGroup().addTo(map);
    const walkGroup = L.featureGroup().addTo(map);

    mapRef.current = map;
    reserveLayerGroupRef.current = reserveGroup;
    reserveLabelGroupRef.current = reserveLabelGroup;
    plotLayerGroupRef.current = plotGroup;
    drawLayerGroupRef.current = drawGroup;
    walkLayerGroupRef.current = walkGroup;

    const refreshLabels = () => {
      renderDeclutteredReserveLabels(
        L,
        map,
        reserveGroup,
        reserveLabelGroup,
        showReservesRef.current,
      );
    };
    map.on("zoomend moveend", refreshLabels);

    const emitDrawState = () => {
      onDrawStateChangeRef.current?.({
        active: modeRef.current === "draw",
        vertexCount: drawVertsRef.current.length,
        pinMode: modeRef.current === "pin",
      });
    };

    const resetDrawArtifacts = () => {
      drawVertsRef.current = [];
      drawGroup.clearLayers();
    };

    const finishDraw = (): boolean => {
      const verts = drawVertsRef.current;
      if (verts.length < 3) {
        onDrawTooFewVerticesRef.current?.();
        return false;
      }
      const ringLonLat = verts.map(([lat, lon]) => [lon, lat]);
      const polyGeom = buildPolygonGeometry([ringLonLat]);
      const ha = estimatePolygonAreaHa(polyGeom);
      const count = verts.length;

      modeRef.current = "idle";
      container.style.cursor = "";
      resetDrawArtifacts();
      emitDrawState();

      lastSyncedJsonRef.current = "";
      onGeometryChangeRef.current(polyGeom, ha, "draw", count);
      return true;
    };

    const startDraw = () => {
      modeRef.current = "draw";
      resetDrawArtifacts();
      plotGroup.clearLayers();
      container.style.cursor = "crosshair";
      emitDrawState();
    };

    const cancelDraw = () => {
      modeRef.current = "idle";
      container.style.cursor = "";
      resetDrawArtifacts();
      emitDrawState();
      const { geometry: prevGeom, declaredAreaHa: prevArea, gpsAccuracyMeters: prevAcc } =
        latestGeometryRef.current;
      if (prevGeom && plotGroup.getLayers().length === 0) {
        if (prevGeom.type === "Point") {
          const [lon, lat] = prevGeom.coordinates;
          plotGroup.addLayer(L.marker([lat, lon], { icon: createPrototypePinIcon() }));
          if (prevAcc && prevAcc > 0) {
            plotGroup.addLayer(
              L.circle([lat, lon], {
                radius: Math.min(80, Math.max(12, prevAcc)),
                color: "#C9F24B",
                weight: 1.5,
                fillColor: "#C9F24B",
                fillOpacity: 0.14,
                interactive: false,
              }),
            );
          }
        } else {
          const areaHa = estimatePolygonAreaHa(prevGeom) ?? prevArea ?? null;
          L.geoJSON({ type: "Feature", properties: {}, geometry: prevGeom } as GeoJSON.Feature, {
            style: { color: "#C9F24B", weight: 3, fillColor: "#C9F24B", fillOpacity: 0.22 },
          }).eachLayer((child) => {
            if (areaHa !== null && Number.isFinite(areaHa)) {
              child.bindTooltip(`${areaHa.toFixed(2)} ha`, {
                permanent: true,
                direction: "center",
                className: "parea",
              });
            }
            plotGroup.addLayer(child);
          });
        }
      }
    };

    const startPinMode = () => {
      modeRef.current = "pin";
      resetDrawArtifacts();
      container.style.cursor = "crosshair";
      emitDrawState();
    };

    const clearPlot = () => {
      modeRef.current = "idle";
      container.style.cursor = "";
      resetDrawArtifacts();
      plotGroup.clearLayers();
      lastSyncedJsonRef.current = "";
      emitDrawState();
      onGeometryChangeRef.current(null, null);
    };

    const flyToPlot = () => {
      const bounds = plotGroup.getBounds();
      if (!bounds.isValid()) return;
      const padding = getSmartPadding();
      const dur = prefersReducedMotion() ? 0 : 0.7;
      if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
        const center = bounds.getCenter();
        flyToPaddedLatLon(map, center.lat, center.lng, 15);
      } else {
        map.flyToBounds(bounds.pad(0.8), {
          duration: dur,
          maxZoom: 17,
          ...padding,
        });
      }
    };

    map.on("click", (event: L.LeafletMouseEvent) => {
      const lat = roundCoord6(event.latlng.lat);
      const lon = roundCoord6(event.latlng.lng);

      if (modeRef.current === "draw") {
        const verts = drawVertsRef.current;
        if (verts.length >= 3) {
          const firstPt = map.latLngToContainerPoint(L.latLng(verts[0][0], verts[0][1]));
          const clickPt = map.latLngToContainerPoint(event.latlng);
          if (firstPt.distanceTo(clickPt) <= 18) {
            finishDraw();
            return;
          }
        }

        verts.push([lat, lon]);
        const marker = L.marker([lat, lon], {
          icon: createVertexIcon(),
          interactive: verts.length === 1,
        }).addTo(drawGroup);
        if (verts.length === 1) {
          marker.on("click", (ev) => {
            L.DomEvent.stopPropagation(ev);
            if (drawVertsRef.current.length >= 3) {
              finishDraw();
            }
          });
        }
        if (verts.length > 1) {
          const prev = verts[verts.length - 2];
          L.polyline(
            [
              [prev[0], prev[1]],
              [lat, lon],
            ],
            {
              color: "#C9F24B",
              weight: 2.5,
              dashArray: "5 5",
              interactive: false,
            },
          ).addTo(drawGroup);
        }
        emitDrawState();
        return;
      }

      if (modeRef.current === "pin" || allowClickPinRef.current) {
        modeRef.current = "idle";
        container.style.cursor = "";
        emitDrawState();
        const nextGeom = buildPointGeometry(lon, lat);
        onGeometryChangeRef.current(nextGeom, null, "pin");
      }
    });

    const handle: PlotMapHandle = {
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      startDraw,
      finishDraw,
      cancelDraw,
      startPinMode,
      clearPlot,
      flyToPlot,
    };

    onMapReadyRef.current?.(handle);

    const handleResize = () => {
      map.invalidateSize();
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      onMapReadyRef.current?.(null);
      map.off();
      map.remove();
      mapRef.current = null;
      plotLayerGroupRef.current = null;
      drawLayerGroupRef.current = null;
      walkLayerGroupRef.current = null;
      reserveLayerGroupRef.current = null;
      reserveLabelGroupRef.current = null;
      lastSyncedJsonRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const plotGroup = plotLayerGroupRef.current;
    const map = mapRef.current;
    if (!plotGroup || !map) return;

    const syncKey = JSON.stringify({
      geometry,
      declaredAreaHa,
      gpsAccuracyMeters,
    });
    if (syncKey === lastSyncedJsonRef.current) return;
    lastSyncedJsonRef.current = syncKey;

    plotGroup.clearLayers();
    if (!geometry) return;

    if (geometry.type === "Point") {
      const [lon, lat] = geometry.coordinates;
      const marker = L.marker([lat, lon], {
        icon: createPrototypePinIcon(),
      });
      plotGroup.addLayer(marker);
      if (gpsAccuracyMeters && gpsAccuracyMeters > 0) {
        const halo = L.circle([lat, lon], {
          radius: Math.min(80, Math.max(12, gpsAccuracyMeters)),
          color: "#C9F24B",
          weight: 1.5,
          fillColor: "#C9F24B",
          fillOpacity: 0.14,
          interactive: false,
        });
        plotGroup.addLayer(halo);
      }
      return;
    }

    const areaHa = estimatePolygonAreaHa(geometry) ?? declaredAreaHa ?? null;
    const geoLayer = L.geoJSON(
      {
        type: "Feature",
        properties: {},
        geometry,
      } as GeoJSON.Feature,
      {
        style: {
          color: "#C9F24B",
          weight: 3,
          fillColor: "#C9F24B",
          fillOpacity: 0.22,
        },
      },
    );
    geoLayer.eachLayer((child) => {
      if (areaHa !== null && Number.isFinite(areaHa)) {
        child.bindTooltip(`${areaHa.toFixed(2)} ha`, {
          permanent: true,
          direction: "center",
          className: "parea",
        });
      }
      plotGroup.addLayer(child);
    });
    const bounds = geoLayer.getBounds();
    if (bounds.isValid()) {
      const padding = getSmartPadding();
      map.flyToBounds(bounds.pad(0.8), {
        duration: prefersReducedMotion() ? 0 : 0.7,
        maxZoom: 17,
        ...padding,
      });
    }
  }, [geometry, declaredAreaHa, gpsAccuracyMeters]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    if (focusTarget.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusTarget.seq;
    flyToPaddedLatLon(map, focusTarget.lat, focusTarget.lon, focusTarget.zoom ?? 15);
  }, [focusTarget]);

  useEffect(() => {
    const walkGroup = walkLayerGroupRef.current;
    if (!walkGroup) return;
    walkGroup.clearLayers();
    if (!walkCorners || walkCorners.length === 0) return;

    for (const pt of walkCorners) {
      walkGroup.addLayer(
        L.marker([pt[0], pt[1]], {
          icon: createVertexIcon(),
          interactive: false,
        }),
      );
    }
    if (walkCorners.length >= 2) {
      walkGroup.addLayer(
        L.polyline(walkCorners, {
          color: "#C9F24B",
          weight: 2.5,
          dashArray: "5 5",
          interactive: false,
        }),
      );
    }
  }, [walkCorners]);

  useEffect(() => {
    const map = mapRef.current;
    const reserveGroup = reserveLayerGroupRef.current;
    const reserveLabelGroup = reserveLabelGroupRef.current;
    if (!map || !reserveGroup || !reserveLabelGroup) return;

    reserveGroup.clearLayers();
    reserveLabelGroup.clearLayers();

    if (showReserves && reserves && reserves.features.length > 0) {
      const overlay = L.geoJSON(reserves as unknown as GeoJSON.GeoJsonObject, {
        style: {
          color: "#FF7A66",
          weight: 2,
          dashArray: "6 6",
          fillColor: "#FF5A4C",
          fillOpacity: 0.14,
        },
        interactive: true,
        onEachFeature: (feature, layer) => {
          const props = (feature.properties || {}) as {
            name?: string;
            designation?: string | null;
          };
          const label = props.designation
            ? `${props.name || "Protected forest"} (${props.designation})`
            : props.name || "Protected forest";
          const tooltipEl = document.createElement("span");
          tooltipEl.textContent = label;
          layer.bindTooltip(tooltipEl, { sticky: true, className: "rlabel" });
        },
      });
      overlay.eachLayer((child) => reserveGroup.addLayer(child));
      if (!map.hasLayer(reserveGroup)) reserveGroup.addTo(map);
      if (!map.hasLayer(reserveLabelGroup)) reserveLabelGroup.addTo(map);
      plotLayerGroupRef.current?.bringToFront();
      renderDeclutteredReserveLabels(L, map, reserveGroup, reserveLabelGroup, true);
    } else {
      if (map.hasLayer(reserveGroup)) map.removeLayer(reserveGroup);
      if (map.hasLayer(reserveLabelGroup)) map.removeLayer(reserveLabelGroup);
    }
  }, [reserves, showReserves]);

  return (
    <div className="stage">
      <div
        id="map"
        ref={containerRef}
        aria-label="Satellite map to mark your plot"
      />
      <div className="map-shade" />
    </div>
  );
}
