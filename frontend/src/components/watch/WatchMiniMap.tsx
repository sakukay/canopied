"use client";

import { useMemo } from "react";
import { ArrowsOutSimple } from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import type { ReserveFeatureCollection, VerdictType } from "@/lib/api";
import type { WatchPlotRecord } from "@/lib/sampleWatchData";

interface WatchMiniMapProps {
  plots: WatchPlotRecord[];
  reserves: ReserveFeatureCollection;
  onOpenMap: () => void;
  onSelectPlot: (plot: WatchPlotRecord) => void;
}

const STATUS_COLOR = {
  pass: "#3FD08A",
  review: "#F5B53C",
  block: "#FF5A4C",
} as const;

function statusOf(plot: WatchPlotRecord): "pass" | "review" | "block" {
  const verdict: VerdictType =
    plot.replantingConfirmed && plot.verdict === "AMBER" ? "GREEN" : plot.verdict;
  if (verdict === "GREEN") return "pass";
  if (verdict === "AMBER") return "review";
  return "block";
}

function extractPoints(geometry: WatchPlotRecord["geometry"]): [number, number][] {
  if (geometry.type === "Point") {
    return [[geometry.coordinates[0], geometry.coordinates[1]]];
  }
  if (geometry.type === "Polygon") {
    return (geometry.coordinates[0] || []).map(([lon, lat]) => [lon, lat]);
  }
  return (geometry.coordinates[0]?.[0] || []).map(([lon, lat]) => [lon, lat]);
}

export default function WatchMiniMap({
  plots,
  reserves,
  onOpenMap,
  onSelectPlot,
}: WatchMiniMapProps) {
  const { messages } = useLanguage();
  const wm = messages.watch;
  const activePlots = useMemo(
    () => plots.filter((p) => !p.removedFromShipment),
    [plots],
  );

  const projected = useMemo(() => {
    const allPts: [number, number][] = [];
    for (const plot of activePlots) {
      allPts.push(...extractPoints(plot.geometry));
    }
    if (allPts.length === 0) {
      allPts.push([80.12, 6.58], [80.46, 6.42]);
    }
    const lons = allPts.map((pt) => pt[0]);
    const lats = allPts.map((pt) => pt[1]);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const padLon = Math.max(0.04, (maxLon - minLon) * 0.25);
    const padLat = Math.max(0.03, (maxLat - minLat) * 0.25);

    const x0 = minLon - padLon;
    const x1 = maxLon + padLon;
    const y0 = minLat - padLat;
    const y1 = maxLat + padLat;
    const spanLon = Math.max(0.01, x1 - x0);
    const spanLat = Math.max(0.01, y1 - y0);

    const project = ([lon, lat]: [number, number]): [number, number] => [
      ((lon - x0) / spanLon) * 240,
      160 - ((lat - y0) / spanLat) * 160,
    ];

    const reservePolys: string[] = [];
    for (const feat of reserves.features || []) {
      const geom = feat.geometry;
      if (geom.type === "Polygon" && geom.coordinates[0]) {
        reservePolys.push(
          geom.coordinates[0]
            .map(([lon, lat]) => project([lon, lat]).join(","))
            .join(" "),
        );
      } else if (geom.type === "MultiPolygon") {
        for (const poly of geom.coordinates) {
          if (poly[0]) {
            reservePolys.push(
              poly[0].map(([lon, lat]) => project([lon, lat]).join(",")).join(" "),
            );
          }
        }
      }
    }

    const items = activePlots.map((plot) => {
      const st = statusOf(plot);
      if (plot.geometry.type === "Point") {
        const [cx, cy] = project([
          plot.geometry.coordinates[0],
          plot.geometry.coordinates[1],
        ]);
        return { plot, st, kind: "point" as const, cx, cy, pointsAttr: "" };
      }
      const pts = extractPoints(plot.geometry).map((pt) => project(pt).join(",")).join(" ");
      return { plot, st, kind: "poly" as const, cx: 0, cy: 0, pointsAttr: pts };
    });

    return { reservePolys, items };
  }, [activePlots, reserves]);

  return (
    <aside className="mini panel" aria-label="Group map">
      <div className="flex items-center gap-2">
        <b className="flex-1 text-[14px] font-semibold">{wm.miniMapTitle}</b>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onOpenMap}
        >
          <ArrowsOutSimple size={15} weight="light" aria-hidden="true" />
          <span>{wm.miniMapOpen}</span>
        </button>
      </div>

      <svg
        className="mini-svg"
        viewBox="0 0 240 160"
        role="img"
        aria-label="Small map of this group's plots"
      >
        <rect x="0" y="0" width="240" height="160" fill="#203A29" />
        <path
          d="M0 36 L240 24 M0 88 L240 96 M0 132 L240 120 M64 0 L52 160 M154 0 L166 160"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
          fill="none"
        />
        {projected.reservePolys.map((pts, idx) => (
          <polygon
            key={idx}
            points={pts}
            fill="rgba(255,90,76,0.16)"
            stroke="#FF7A66"
            strokeWidth="1.2"
            strokeDasharray="4 3"
          />
        ))}
        {projected.items.map(({ plot, st, kind, cx, cy, pointsAttr }) =>
          kind === "point" ? (
            <circle
              key={plot.id}
              className="pl"
              cx={cx}
              cy={cy}
              r={5.5}
              fill={STATUS_COLOR[st]}
              fillOpacity="0.85"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              onClick={() => onSelectPlot(plot)}
            >
              <title>{plot.plotRef}</title>
            </circle>
          ) : (
            <polygon
              key={plot.id}
              className="pl"
              points={pointsAttr}
              fill={STATUS_COLOR[st]}
              fillOpacity="0.45"
              stroke={STATUS_COLOR[st]}
              strokeWidth="2"
              onClick={() => onSelectPlot(plot)}
            >
              <title>{plot.plotRef}</title>
            </polygon>
          ),
        )}
      </svg>

      <div className="mk">
        <span>
          <span className="dot pass" /> Ready
        </span>
        <span>
          <span className="dot review" /> Review
        </span>
        <span>
          <span className="dot block" /> Not ready
        </span>
      </div>
      <p className="small m-0">{wm.miniMapHint}</p>
    </aside>
  );
}
