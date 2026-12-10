"use client";

import type { ReactNode } from "react";
import { CountUpNumber } from "./CountUpNumber";

export interface TileProps {
  icon?: ReactNode;
  value: number | string;
  unit?: string;
  decimals?: number;
  animate?: boolean;
  label: ReactNode;
  className?: string;
}

export function Tile({
  icon,
  value,
  unit,
  decimals = 0,
  animate = true,
  label,
  className = "",
}: TileProps) {
  return (
    <div className={`tile ${className}`.trim()}>
      {icon ? (
        <span className="ti" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div className="tv">
        {typeof value === "number" && animate ? (
          <CountUpNumber value={value} decimals={decimals} />
        ) : (
          <span className="num">{value}</span>
        )}
        {unit ? <small>{unit}</small> : null}
      </div>
      <div className="tl">{label}</div>
    </div>
  );
}
