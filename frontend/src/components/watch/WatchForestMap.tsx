"use client";

import "leaflet/dist/leaflet.css";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { GeoJsonGeometry, ReserveFeatureCollection, VerdictType } from "@/lib/api";
import {
  buildPointGeometry,
  buildPolygonGeometry,
  computePaddedPixelOffset,
  estimatePolygonAreaHa,
} from "@/lib/geo";
import { renderDeclutteredReserveLabels } from "@/lib/reserveMapLayer";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

export type WatchDraftMode = "idle" | "pin" | "draw" | "preview";

export interface WatchMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitPlots: () => void;
  flyToPlot: (plotId: string) => void;
  flyToLatLon: (lat: number, lon: number, zoom?: number) => void;
  undoDraftVertex: () => void;
  clearDraft: () => void;
}

interface WatchForestMapProps {
  plots: WatchPlotRecord[];
  reserves: ReserveFeatureCollection;
  showReserves?: boolean;
  selectedPlotId: string | null;
  draftMode: WatchDraftMode;
  draftGeometry: GeoJsonGeometry | null;
  onSelectPlot: (plot: WatchPlotRecord) => void;
  onDraftGeometryChange?: (
    geometry: GeoJsonGeometry | null,
    estimatedAreaHa: number | null,
    vertexCount: number,
  ) => void;
  onMapReady?: (handle: WatchMapHandle | null) => void;
}

const ESRI_WORLD_IMAGERY_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const MAP_ATTRIBUTION =
  "Map data: Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX";

const STATUS_COLORS = {
  pass: "#3FD08A",
  review: "#F5B53C",
  block: "#FF5A4C",
} as const;

function effectiveStatusKey(plot: WatchPlotRecord): "pass" | "review" | "block" {
  const verdict: VerdictType =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;
  if (verdict === "GREEN") return "pass";
  if (verdict === "AMBER") return "review";
  return "block";
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getWatchPadding(): {
  paddingTopLeft: [number, number];
  paddingBottomRight: [number, number];
} {
  if (typeof window === "undefined") {
    return { paddingTopLeft: [460, 160], paddingBottomRight: [350, 90] };
  }
  if (window.innerWidth <= 760) {
    const lpEl = document.querySelector(".watch-page .lp");
    const lpHeight = lpEl ? Math.round(lpEl.getBoundingClientRect().height) || 300 : 300;
    const topPad = 76;
    const maxBottomPad = Math.max(70, window.innerHeight - topPad - 120);
    const bottomPad = Math.min(lpHeight + 70, maxBottomPad);
    return {
      paddingTopLeft: [36, topPad],
      paddingBottomRight: [36, bottomPad],
    };
  }
  const railWide = document.body.classList.contains("rail-wide");
  const lpEl = document.querySelector(".watch-page .lp");
  const rcEl = document.querySelector(".watch-page .rc");
  const lpMin = lpEl?.classList.contains("min");
  const lpWide = lpEl?.classList.contains("wide");
  const rcWide = rcEl?.classList.contains("wide");
  const leftBase = railWide ? 268 : 96;
  const lpWidth = lpMin ? 32 : lpWide ? 632 : 372;
  const rightPad = window.innerWidth <= 1000 ? 60 : rcWide ? 488 : 348;
  return {
    paddingTopLeft: [
      Math.min(leftBase + lpWidth, Math.round(window.innerWidth * 0.56)),
      166,
    ],
    paddingBottomRight: [Math.min(rightPad, Math.round(window.innerWidth * 0.36)), 92],
  };
}

function createPlotPinIcon(statusKey: "pass" | "review" | "block", selected: boolean): L.DivIcon {
  const color = STATUS_COLORS[statusKey];
  const ring = selected ? "#FFFFFF" : "#0E1B14";
  return L.divIcon({
    html: `<div class="pin-dot" style="background:${color};border-color:${ring}"></div>`,
    className: "",
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function createDraftPinIcon(): L.DivIcon {
  return L.divIcon({
    html: '<div class="pin-draft"></div>',
    className: "",
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function buildHoverTipNode(plot: WatchPlotRecord): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "ht";

  const addStat = (val: string, label: string) => {
    const cell = document.createElement("div");
    cell.className = "ht-col";
    const b = document.createElement("b");
    b.textContent = val;
    const sub = document.createElement("span");
    sub.className = "ht-lbl";
    sub.textContent = label;
    cell.appendChild(b);
    cell.appendChild(sub);
    wrap.appendChild(cell);
  };

  addStat(plot.areaHa.toFixed(2), "hectares");
  addStat(
    plot.wdpaOverlap ? "Inside" : `${plot.nearestReserveKm.toFixed(1)} km`,
    "to reserve",
  );
  addStat(plot.post2020LossHa.toFixed(2), "ha lost since 2020");
  return wrap;
}

function flyToPaddedWatchLatLon(
  map: L.Map,
  lat: number,
  lon: number,
  zoom: number,
): void {
  const pad = getWatchPadding();
  const { dx, dy } = computePaddedPixelOffset(
    pad.paddingTopLeft,
    pad.paddingBottomRight,
  );
  const projected = map.project([lat, lon], zoom);
  const offsetCenter = map.unproject(projected.add(L.point(dx, dy)), zoom);
  if (prefersReducedMotion()) {
    map.setView(offsetCenter, zoom, { animate: false });
  } else {
    map.flyTo(offsetCenter, zoom, { duration: 0.8 });
  }
}

export default function WatchForestMap({
  plots,
  reserves,
  showReserves = true,
  selectedPlotId,
  draftMode,
  draftGeometry,
  onSelectPlot,
  onDraftGeometryChange,
  onMapReady,
}: WatchForestMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const reserveLayerRef = useRef<L.FeatureGroup | null>(null);
  const reserveLabelLayerRef = useRef<L.LayerGroup | null>(null);
  const plotLayerRef = useRef<L.FeatureGroup | null>(null);
  const showReservesRef = useRef(showReserves);
  showReservesRef.current = showReserves;
  const draftLayerRef = useRef<L.FeatureGroup | null>(null);
  const hoverTooltipRef = useRef<L.Tooltip | null>(null);
  const plotBoundsMapRef = useRef<Map<string, L.LatLngBounds>>(new Map());
  const plotStyleTargetsRef = useRef<
    Map<string, { setStyle?: (style: L.PathOptions) => void; isPolygon: boolean }>
  >(new Map());

  const draftModeRef = useRef<WatchDraftMode>(draftMode);
  const drawVertsRef = useRef<[number, number][]>([]);
  const onSelectPlotRef = useRef(onSelectPlot);
  const onDraftChangeRef = useRef(onDraftGeometryChange);
  const onMapReadyRef = useRef(onMapReady);

  draftModeRef.current = draftMode;
  onSelectPlotRef.current = onSelectPlot;
  onDraftChangeRef.current = onDraftGeometryChange;
  onMapReadyRef.current = onMapReady;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [6.55, 80.28],
      zoom: 11,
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
    const draftGroup = L.featureGroup().addTo(map);
    const hoverTip = L.tooltip({
      direction: "right",
      className: "hovertip",
      offset: [20, 0],
      opacity: 1,
    });

    mapRef.current = map;
    reserveLayerRef.current = reserveGroup;
    reserveLabelLayerRef.current = reserveLabelGroup;
    plotLayerRef.current = plotGroup;
    draftLayerRef.current = draftGroup;
    hoverTooltipRef.current = hoverTip;

    const refreshReserveLabels = () => {
      renderDeclutteredReserveLabels(
        L,
        map,
        reserveGroup,
        reserveLabelGroup,
        showReservesRef.current,
      );
    };
    map.on("zoomend moveend", refreshReserveLabels);

    const renderDraftVertices = (verts: [number, number][]) => {
      draftGroup.clearLayers();
      if (verts.length === 0) {
        onDraftChangeRef.current?.(null, null, 0);
        return;
      }
      if (verts.length === 1) {
        draftGroup.addLayer(L.marker(verts[0], { icon: createDraftPinIcon() }));
        onDraftChangeRef.current?.(null, null, 1);
        return;
      }
      if (verts.length === 2) {
        draftGroup.addLayer(
          L.polyline(verts, {
            color: "#C9F24B",
            weight: 3,
            dashArray: "6 6",
          }),
        );
        verts.forEach((pt) =>
          draftGroup.addLayer(
            L.circleMarker(pt, {
              radius: 5,
              color: "#0E1B14",
              weight: 2,
              fillColor: "#C9F24B",
              fillOpacity: 1,
            }),
          ),
        );
        onDraftChangeRef.current?.(null, null, 2);
        return;
      }
      const ringLonLat = verts.map(([lat, lon]) => [lon, lat]);
      const polyGeom = buildPolygonGeometry([ringLonLat]);
      const ha = estimatePolygonAreaHa(polyGeom);
      draftGroup.addLayer(
        L.polygon(verts, {
          color: "#C9F24B",
          weight: 3,
          fillColor: "#C9F24B",
          fillOpacity: 0.25,
          dashArray: "6 6",
        }),
      );
      verts.forEach((pt) =>
        draftGroup.addLayer(
          L.circleMarker(pt, {
            radius: 5,
            color: "#0E1B14",
            weight: 2,
            fillColor: "#C9F24B",
            fillOpacity: 1,
          }),
        ),
      );
      onDraftChangeRef.current?.(polyGeom, ha, verts.length);
    };

    map.on("click", (event: L.LeafletMouseEvent) => {
      const mode = draftModeRef.current;
      if (mode === "idle" || mode === "preview") return;
      const lat = event.latlng.lat;
      const lon = event.latlng.lng;
      if (mode === "pin") {
        drawVertsRef.current = [];
        draftGroup.clearLayers();
        draftGroup.addLayer(L.marker([lat, lon], { icon: createDraftPinIcon() }));
        onDraftChangeRef.current?.(buildPointGeometry(lon, lat), null, 1);
        if (typeof window !== "undefined" && window.innerWidth <= 760) {
          flyToPaddedWatchLatLon(map, lat, lon, Math.max(map.getZoom(), 15));
        }
        return;
      }
      if (mode === "draw") {
        const nextVerts: [number, number][] = [...drawVertsRef.current, [lat, lon]];
        drawVertsRef.current = nextVerts;
        renderDraftVertices(nextVerts);
      }
    });

    const handle: WatchMapHandle = {
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      fitPlots: () => {
        const bounds = plotGroup.getBounds();
        if (!bounds.isValid()) return;
        const pad = getWatchPadding();
        if (prefersReducedMotion()) {
          map.fitBounds(bounds, {
            paddingTopLeft: pad.paddingTopLeft,
            paddingBottomRight: pad.paddingBottomRight,
            maxZoom: 15,
            animate: false,
          });
        } else {
          map.flyToBounds(bounds, {
            paddingTopLeft: pad.paddingTopLeft,
            paddingBottomRight: pad.paddingBottomRight,
            maxZoom: 15,
            duration: 1.0,
          });
        }
      },
      flyToPlot: (plotId: string) => {
        const bounds = plotBoundsMapRef.current.get(plotId);
        if (!bounds || !bounds.isValid()) return;
        const pad = getWatchPadding();
        if (prefersReducedMotion()) {
          map.fitBounds(bounds, {
            paddingTopLeft: pad.paddingTopLeft,
            paddingBottomRight: pad.paddingBottomRight,
            maxZoom: 16,
            animate: false,
          });
        } else {
          map.flyToBounds(bounds, {
            paddingTopLeft: pad.paddingTopLeft,
            paddingBottomRight: pad.paddingBottomRight,
            maxZoom: 16,
            duration: 0.9,
          });
        }
      },
      flyToLatLon: (lat: number, lon: number, zoom = 14) => {
        flyToPaddedWatchLatLon(map, lat, lon, zoom);
      },
      undoDraftVertex: () => {
        if (drawVertsRef.current.length === 0) return;
        const next = drawVertsRef.current.slice(0, -1);
        drawVertsRef.current = next;
        renderDraftVertices(next);
      },
      clearDraft: () => {
        drawVertsRef.current = [];
        draftGroup.clearLayers();
      },
    };

    onMapReadyRef.current?.(handle);

    return () => {
      onMapReadyRef.current?.(null);
      map.off();
      map.remove();
      mapRef.current = null;
      reserveLayerRef.current = null;
      reserveLabelLayerRef.current = null;
      plotLayerRef.current = null;
      draftLayerRef.current = null;
      hoverTooltipRef.current = null;
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.style.cursor = draftMode === "pin" || draftMode === "draw" ? "crosshair" : "";
    if (draftMode === "idle") {
      drawVertsRef.current = [];
      draftLayerRef.current?.clearLayers();
    }
  }, [draftMode]);

  useEffect(() => {
    const draftGroup = draftLayerRef.current;
    if (!draftGroup || draftMode === "idle") return;
    if (!draftGeometry) {
      if (drawVertsRef.current.length === 0) {
        draftGroup.clearLayers();
      }
      return;
    }
    if (draftGeometry.type === "Point") {
      draftGroup.clearLayers();
      const [lon, lat] = draftGeometry.coordinates;
      draftGroup.addLayer(L.marker([lat, lon], { icon: createDraftPinIcon() }));
      return;
    }
    if (draftGeometry.type === "Polygon" && drawVertsRef.current.length === 0) {
      draftGroup.clearLayers();
      const ring = (draftGeometry.coordinates[0] || []).map(
        ([lon, lat]) => [lat, lon] as [number, number],
      );
      if (ring.length >= 3) {
        draftGroup.addLayer(
          L.polygon(ring, {
            color: "#C9F24B",
            weight: 3,
            fillColor: "#C9F24B",
            fillOpacity: 0.25,
            dashArray: "6 6",
          }),
        );
      }
      return;
    }
    if (draftGeometry.type === "MultiPolygon" && drawVertsRef.current.length === 0) {
      draftGroup.clearLayers();
      const preview = L.geoJSON(
        {
          type: "Feature",
          properties: {},
          geometry: draftGeometry,
        } as GeoJSON.Feature,
        {
          style: {
            color: "#C9F24B",
            weight: 3,
            fillColor: "#C9F24B",
            fillOpacity: 0.25,
            dashArray: "6 6",
          },
        },
      );
      preview.eachLayer((child) => draftGroup.addLayer(child));
    }
  }, [draftGeometry, draftMode]);

  useEffect(() => {
    const map = mapRef.current;
    const reserveGroup = reserveLayerRef.current;
    const reserveLabelGroup = reserveLabelLayerRef.current;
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
          fillOpacity: 0.1,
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
          const span = document.createElement("span");
          span.textContent = label;
          layer.bindTooltip(span, {
            sticky: true,
            className: "rlabel",
          });
        },
      });
      overlay.eachLayer((child) => reserveGroup.addLayer(child));
      if (!map.hasLayer(reserveGroup)) reserveGroup.addTo(map);
      if (!map.hasLayer(reserveLabelGroup)) reserveLabelGroup.addTo(map);
      plotLayerRef.current?.bringToFront();
      draftLayerRef.current?.bringToFront();
      renderDeclutteredReserveLabels(L, map, reserveGroup, reserveLabelGroup, true);
    } else {
      if (map.hasLayer(reserveGroup)) map.removeLayer(reserveGroup);
      if (map.hasLayer(reserveLabelGroup)) map.removeLayer(reserveLabelGroup);
    }
  }, [reserves, showReserves]);

  useEffect(() => {
    const map = mapRef.current;
    const plotGroup = plotLayerRef.current;
    const hoverTip = hoverTooltipRef.current;
    if (!map || !plotGroup) return;

    plotGroup.clearLayers();
    plotBoundsMapRef.current.clear();
    plotStyleTargetsRef.current.clear();

    const visiblePlots = plots.filter((p) => !p.removedFromShipment);
    if (visiblePlots.length === 0) return;

    visiblePlots.forEach((plot) => {
      const statusKey = effectiveStatusKey(plot);
      const color = STATUS_COLORS[statusKey];
      const isSelected = plot.id === selectedPlotId;

      const labelSpan = document.createElement("span");
      labelSpan.textContent = plot.plotRef;

      if (plot.geometry.type === "Point") {
        const [lon, lat] = plot.geometry.coordinates;
        const marker = L.marker([lat, lon], {
          icon: createPlotPinIcon(statusKey, isSelected),
        });
        marker.bindTooltip(labelSpan, {
          permanent: true,
          direction: "top",
          className: "plabel",
          offset: [0, -8],
        });
        marker.on("click", (event) => {
          if (draftModeRef.current !== "idle") return;
          L.DomEvent.stopPropagation(event);
          onSelectPlotRef.current(plot);
        });
        marker.on("mouseover", () => {
          if (!hoverTip) return;
          hoverTip.setLatLng([lat, lon]).setContent(buildHoverTipNode(plot)).addTo(map);
        });
        marker.on("mouseout", () => {
          if (hoverTip) map.removeLayer(hoverTip);
        });
        plotGroup.addLayer(marker);
        const padDelta = 0.004;
        plotBoundsMapRef.current.set(
          plot.id,
          L.latLngBounds([lat - padDelta, lon - padDelta], [lat + padDelta, lon + padDelta]),
        );
        plotStyleTargetsRef.current.set(plot.id, { isPolygon: false });
        return;
      }

      const polyLayer = L.geoJSON(
        {
          type: "Feature",
          properties: {},
          geometry: plot.geometry,
        } as GeoJSON.Feature,
        {
          style: {
            color,
            weight: isSelected ? 4 : 2.5,
            fillColor: color,
            fillOpacity: statusKey === "block" ? 0.35 : 0.22,
          },
        },
      );
      polyLayer.eachLayer((child) => {
        const pathChild = child as L.Polygon;
        pathChild.bindTooltip(labelSpan, {
          permanent: true,
          direction: "top",
          className: "plabel",
          offset: [0, -6],
        });
        pathChild.on("click", (event) => {
          if (draftModeRef.current !== "idle") return;
          L.DomEvent.stopPropagation(event);
          onSelectPlotRef.current(plot);
        });
        pathChild.on("mouseover", () => {
          pathChild.setStyle({ weight: 4 });
          if (!hoverTip) return;
          hoverTip
            .setLatLng(pathChild.getBounds().getCenter())
            .setContent(buildHoverTipNode(plot))
            .addTo(map);
        });
        pathChild.on("mouseout", () => {
          pathChild.setStyle({ weight: plot.id === selectedPlotId ? 4 : 2.5 });
          if (hoverTip) map.removeLayer(hoverTip);
        });
        plotGroup.addLayer(pathChild);
        if (typeof pathChild.getBounds === "function") {
          plotBoundsMapRef.current.set(plot.id, pathChild.getBounds());
        }
        plotStyleTargetsRef.current.set(plot.id, {
          setStyle: (s) => pathChild.setStyle(s),
          isPolygon: true,
        });
      });
    });

    if (!selectedPlotId) {
      const bounds = plotGroup.getBounds();
      if (bounds.isValid()) {
        const pad = getWatchPadding();
        map.fitBounds(bounds, {
          paddingTopLeft: pad.paddingTopLeft,
          paddingBottomRight: pad.paddingBottomRight,
          maxZoom: 14,
          animate: !prefersReducedMotion(),
        });
      }
    }
  }, [plots, selectedPlotId]);

  return (
    <div className="stage">
      <div ref={containerRef} id="map" aria-label="Satellite map of supplier plots" />
      <div className="map-shade" />
    </div>
  );
}
