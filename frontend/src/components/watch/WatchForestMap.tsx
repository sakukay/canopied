"use client";

import "leaflet/dist/leaflet.css";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { ReserveFeatureCollection, VerdictType } from "@/lib/api";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

interface WatchForestMapProps {
  plots: WatchPlotRecord[];
  reserves: ReserveFeatureCollection;
  selectedPlotId: string | null;
  onSelectPlot: (plot: WatchPlotRecord) => void;
}

const ESRI_WORLD_IMAGERY_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const VERDICT_COLORS: Record<VerdictType, string> = {
  GREEN: "#14532D",
  AMBER: "#854D0E",
  RED: "#991B1B",
};

function createPlotPinIcon(verdict: VerdictType, selected: boolean): L.DivIcon {
  const fill = VERDICT_COLORS[verdict];
  const stroke = selected ? "#111C16" : "#FFFFFF";
  const strokeWidth = selected ? "3" : "2.2";
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="36" viewBox="0 0 30 36">',
    `<path d="M15 1C8.37 1 3 6.37 3 13c0 9.1 12 21.5 12 21.5S27 22.1 27 13C27 6.37 21.63 1 15 1z" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`,
    '<circle cx="15" cy="13" r="4.5" fill="#FFFFFF"/>',
    "</svg>",
  ].join("");
  return L.divIcon({
    html: svg,
    className: "watch-plot-marker",
    iconSize: [30, 36],
    iconAnchor: [15, 35],
  });
}

function effectivePlotStatus(plot: WatchPlotRecord): VerdictType {
  if (plot.replantingConfirmed && plot.verdict === "AMBER") return "GREEN";
  return plot.verdict;
}

export default function WatchForestMap({
  plots,
  reserves,
  selectedPlotId,
  onSelectPlot,
}: WatchForestMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const reserveLayerRef = useRef<L.FeatureGroup | null>(null);
  const plotLayerRef = useRef<L.FeatureGroup | null>(null);
  const onSelectPlotRef = useRef(onSelectPlot);

  onSelectPlotRef.current = onSelectPlot;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [6.55, 80.28],
      zoom: 10,
      attributionControl: false,
      zoomControl: true,
    });

    L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
      maxZoom: 19,
    }).addTo(map);

    const reserveGroup = L.featureGroup().addTo(map);
    const plotGroup = L.featureGroup().addTo(map);

    mapRef.current = map;
    reserveLayerRef.current = reserveGroup;
    plotLayerRef.current = plotGroup;

    return () => {
      map.off();
      map.remove();
      mapRef.current = null;
      reserveLayerRef.current = null;
      plotLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const reserveGroup = reserveLayerRef.current;
    if (!reserveGroup) return;
    reserveGroup.clearLayers();

    const overlay = L.geoJSON(reserves as unknown as GeoJSON.GeoJsonObject, {
      style: {
        color: "#991B1B",
        weight: 2,
        fillColor: "#991B1B",
        fillOpacity: 0.2,
      },
      onEachFeature: (feature, layer) => {
        const props = (feature.properties || {}) as { name?: string; designation?: string | null };
        const label = props.designation
          ? `${props.name || "Protected Reserve"} (${props.designation})`
          : props.name || "Protected Reserve";
        const span = document.createElement("span");
        span.textContent = label;
        layer.bindTooltip(span, { sticky: true });
      },
    });
    overlay.eachLayer((child) => reserveGroup.addLayer(child));
  }, [reserves]);

  useEffect(() => {
    const map = mapRef.current;
    const plotGroup = plotLayerRef.current;
    if (!map || !plotGroup) return;

    plotGroup.clearLayers();
    const visiblePlots = plots.filter((p) => !p.removedFromShipment);
    if (visiblePlots.length === 0) return;

    visiblePlots.forEach((plot) => {
      const status = effectivePlotStatus(plot);
      const isSelected = plot.id === selectedPlotId;
      const tooltipSpan = document.createElement("span");
      tooltipSpan.textContent = `${plot.plotRef} | ${plot.gnDivision} (${plot.areaHa.toFixed(2)} ha) | ${status}`;

      if (plot.geometry.type === "Point") {
        const [lon, lat] = plot.geometry.coordinates;
        const marker = L.marker([lat, lon], {
          icon: createPlotPinIcon(status, isSelected),
        });
        marker.bindTooltip(tooltipSpan, { direction: "top" });
        marker.on("click", () => onSelectPlotRef.current(plot));
        plotGroup.addLayer(marker);
        return;
      }

      const color = VERDICT_COLORS[status];
      const polyLayer = L.geoJSON(
        {
          type: "Feature",
          properties: {},
          geometry: plot.geometry,
        } as GeoJSON.Feature,
        {
          style: {
            color: isSelected ? "#111C16" : color,
            weight: isSelected ? 3.5 : 2.5,
            fillColor: color,
            fillOpacity: 0.25,
          },
        },
      );
      polyLayer.eachLayer((child) => {
        child.bindTooltip(tooltipSpan, { sticky: true });
        child.on("click", () => onSelectPlotRef.current(plot));
        plotGroup.addLayer(child);
      });
    });

    const bounds = plotGroup.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
    }
  }, [plots, selectedPlotId]);

  return (
    <div className="overflow-hidden rounded-[8px] border border-border bg-surface">
      <div
        ref={containerRef}
        className="h-[340px] w-full sm:h-[420px]"
        aria-label="Supply batch forest satellite map"
      />
      <div className="border-t border-border bg-surface-subtle px-3 py-2 text-[12px] leading-[18px] text-ink-secondary">
        Map data: Esri, Maxar, Earthstar Geographics, OpenStreetMap, EU JRC, WDPA, HDX
      </div>
    </div>
  );
}
