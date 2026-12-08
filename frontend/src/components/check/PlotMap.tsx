"use client";

import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "@geoman-io/leaflet-geoman-free";
import type { GeoJsonGeometry, ReserveFeatureCollection } from "@/lib/api";
import {
  buildPointGeometry,
  buildPolygonGeometry,
  estimatePolygonAreaHa,
  roundCoord6,
} from "@/lib/geo";

export interface MapFocusTarget {
  lat: number;
  lon: number;
  zoom?: number;
  seq: number;
}

interface PlotMapProps {
  geometry: GeoJsonGeometry | null;
  reserves: ReserveFeatureCollection | null;
  focusTarget: MapFocusTarget | null;
  drawPolygonTrigger?: number;
  onGeometryChange: (geometry: GeoJsonGeometry | null, estimatedAreaHa?: number | null) => void;
}

const ESRI_WORLD_IMAGERY_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function createPinIcon(): L.DivIcon {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="38" viewBox="0 0 32 38">',
    '<path d="M16 1C8.82 1 3 6.82 3 14c0 9.75 13 23 13 23s13-13.25 13-23C29 6.82 23.18 1 16 1z" fill="#14532D" stroke="#FFFFFF" stroke-width="2.5"/>',
    '<circle cx="16" cy="14" r="5" fill="#FFFFFF"/>',
    "</svg>",
  ].join("");
  return L.divIcon({
    html: svg,
    className: "plot-pin-marker",
    iconSize: [32, 38],
    iconAnchor: [16, 37],
  });
}

function normalizeLayerGeometry(layer: L.Layer): {
  geometry: GeoJsonGeometry | null;
  estimatedAreaHa: number | null;
} {
  if (layer instanceof L.Marker) {
    const pos = layer.getLatLng();
    return {
      geometry: buildPointGeometry(pos.lng, pos.lat),
      estimatedAreaHa: null,
    };
  }

  const featureCapable = layer as L.Layer & { toGeoJSON?: () => GeoJSON.GeoJSON };
  if (typeof featureCapable.toGeoJSON !== "function") {
    return { geometry: null, estimatedAreaHa: null };
  }

  const raw = featureCapable.toGeoJSON();
  const geom = raw.type === "Feature" ? raw.geometry : raw;
  if (!geom || typeof geom !== "object") {
    return { geometry: null, estimatedAreaHa: null };
  }

  if (geom.type === "Point" && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    return {
      geometry: buildPointGeometry(Number(geom.coordinates[0]), Number(geom.coordinates[1])),
      estimatedAreaHa: null,
    };
  }

  if (geom.type === "Polygon" && Array.isArray(geom.coordinates)) {
    const polyGeom = buildPolygonGeometry(geom.coordinates as number[][][]);
    return {
      geometry: polyGeom,
      estimatedAreaHa: estimatePolygonAreaHa(polyGeom),
    };
  }

  return { geometry: null, estimatedAreaHa: null };
}

export default function PlotMap({
  geometry,
  reserves,
  focusTarget,
  drawPolygonTrigger = 0,
  onGeometryChange,
}: PlotMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const plotLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const reserveLayerGroupRef = useRef<L.FeatureGroup | null>(null);
  const onGeometryChangeRef = useRef(onGeometryChange);
  const lastSyncedJsonRef = useRef<string>("");
  const lastFocusSeqRef = useRef<number>(-1);
  const lastDrawTriggerRef = useRef<number>(0);

  onGeometryChangeRef.current = onGeometryChange;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const initialCenter: [number, number] =
      geometry?.type === "Point"
        ? [geometry.coordinates[1], geometry.coordinates[0]]
        : [6.58, 80.12];

    const map = L.map(container, {
      center: initialCenter,
      zoom: 15,
      attributionControl: false,
      zoomControl: true,
    });

    L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
      maxZoom: 19,
    }).addTo(map);

    const reserveGroup = L.featureGroup().addTo(map);
    const plotGroup = L.featureGroup().addTo(map);

    mapRef.current = map;
    reserveLayerGroupRef.current = reserveGroup;
    plotLayerGroupRef.current = plotGroup;

    map.pm.setGlobalOptions({
      layerGroup: plotGroup,
      allowSelfIntersection: false,
      snappable: true,
    });

    map.pm.addControls({
      position: "topleft",
      drawMarker: true,
      drawPolygon: true,
      editMode: true,
      removalMode: true,
      drawPolyline: false,
      drawRectangle: false,
      drawCircle: false,
      drawCircleMarker: false,
      drawText: false,
      cutPolygon: false,
      rotateMode: false,
      dragMode: false,
    });

    const handleLayerCommitted = (layer: L.Layer) => {
      const { geometry: nextGeom, estimatedAreaHa } = normalizeLayerGeometry(layer);
      if (!nextGeom) return;
      lastSyncedJsonRef.current = JSON.stringify(nextGeom);
      onGeometryChangeRef.current(nextGeom, estimatedAreaHa);
    };

    map.on("pm:create", (event) => {
      const created = event.layer;
      plotGroup.eachLayer((existing) => {
        if (existing !== created) {
          plotGroup.removeLayer(existing);
        }
      });
      if (created instanceof L.Marker) {
        created.setIcon(createPinIcon());
      } else if (created instanceof L.Polygon) {
        created.setStyle({
          color: "#14532D",
          weight: 2.5,
          fillColor: "#14532D",
          fillOpacity: 0.18,
        });
      }
      if (!plotGroup.hasLayer(created)) {
        plotGroup.addLayer(created);
      }
      created.on("pm:edit", () => handleLayerCommitted(created));
      handleLayerCommitted(created);
    });

    map.on("pm:remove", () => {
      if (plotGroup.getLayers().length === 0) {
        lastSyncedJsonRef.current = "";
        onGeometryChangeRef.current(null, null);
      }
    });

    map.on("click", (event: L.LeafletMouseEvent) => {
      if (
        map.pm.globalDrawModeEnabled() ||
        map.pm.globalEditModeEnabled() ||
        map.pm.globalRemovalModeEnabled()
      ) {
        return;
      }
      const nextGeom = buildPointGeometry(
        roundCoord6(event.latlng.lng),
        roundCoord6(event.latlng.lat),
      );
      lastSyncedJsonRef.current = JSON.stringify(nextGeom);

      plotGroup.clearLayers();
      const marker = L.marker([nextGeom.coordinates[1], nextGeom.coordinates[0]], {
        icon: createPinIcon(),
      });
      marker.on("pm:edit", () => handleLayerCommitted(marker));
      plotGroup.addLayer(marker);
      onGeometryChangeRef.current(nextGeom, null);
    });

    return () => {
      map.off();
      map.remove();
      mapRef.current = null;
      plotLayerGroupRef.current = null;
      reserveLayerGroupRef.current = null;
      lastSyncedJsonRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const plotGroup = plotLayerGroupRef.current;
    const map = mapRef.current;
    if (!plotGroup || !map) return;

    const nextJson = geometry ? JSON.stringify(geometry) : "";
    if (nextJson === lastSyncedJsonRef.current) return;
    lastSyncedJsonRef.current = nextJson;

    plotGroup.clearLayers();
    if (!geometry) return;

    const bindEditHandler = (layer: L.Layer) => {
      layer.on("pm:edit", () => {
        const { geometry: updated, estimatedAreaHa } = normalizeLayerGeometry(layer);
        if (!updated) return;
        lastSyncedJsonRef.current = JSON.stringify(updated);
        onGeometryChangeRef.current(updated, estimatedAreaHa);
      });
    };

    if (geometry.type === "Point") {
      const [lon, lat] = geometry.coordinates;
      const marker = L.marker([lat, lon], { icon: createPinIcon() });
      bindEditHandler(marker);
      plotGroup.addLayer(marker);
      return;
    }

    const geoLayer = L.geoJSON(
      {
        type: "Feature",
        properties: {},
        geometry,
      } as GeoJSON.Feature,
      {
        style: {
          color: "#14532D",
          weight: 2.5,
          fillColor: "#14532D",
          fillOpacity: 0.18,
        },
      },
    );
    geoLayer.eachLayer((child) => {
      bindEditHandler(child);
      plotGroup.addLayer(child);
    });
    const bounds = geoLayer.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 17 });
    }
  }, [geometry]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    if (focusTarget.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusTarget.seq;
    map.setView([focusTarget.lat, focusTarget.lon], focusTarget.zoom ?? 15, {
      animate: false,
    });
  }, [focusTarget]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || drawPolygonTrigger <= 0) return;
    if (drawPolygonTrigger === lastDrawTriggerRef.current) return;
    lastDrawTriggerRef.current = drawPolygonTrigger;
    map.pm.enableDraw("Polygon", {
      snappable: true,
      allowSelfIntersection: false,
    });
  }, [drawPolygonTrigger]);

  useEffect(() => {
    const reserveGroup = reserveLayerGroupRef.current;
    if (!reserveGroup) return;
    reserveGroup.clearLayers();
    if (!reserves || reserves.features.length === 0) return;

    const overlay = L.geoJSON(reserves as unknown as GeoJSON.GeoJsonObject, {
      pmIgnore: true,
      style: {
        color: "#991B1B",
        weight: 2,
        fillColor: "#991B1B",
        fillOpacity: 0.22,
      },
      onEachFeature: (feature, layer) => {
        const props = (feature.properties || {}) as {
          name?: string;
          designation?: string | null;
        };
        const label = props.designation
          ? `${props.name || "Protected Reserve"} (${props.designation})`
          : props.name || "Protected Reserve";
        const tooltipEl = document.createElement("span");
        tooltipEl.textContent = label;
        layer.bindTooltip(tooltipEl, { sticky: true });
      },
    });
    overlay.eachLayer((child) => reserveGroup.addLayer(child));
  }, [reserves]);

  return (
    <div className="overflow-hidden rounded-[8px] border border-border bg-surface">
      <div
        ref={containerRef}
        className="h-[320px] w-full sm:h-[380px]"
        aria-label="Interactive satellite plot map"
      />
      <div className="border-t border-border bg-surface-subtle px-3 py-2 text-[12px] leading-[18px] text-ink-secondary">
        Map data: Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX
      </div>
    </div>
  );
}
