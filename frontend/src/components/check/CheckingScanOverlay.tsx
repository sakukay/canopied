"use client";

import { Check } from "@phosphor-icons/react";

export const CHECKING_STEP_LABELS = [
  "Checking the plot shape and size",
  "Finding your village",
  "Checking protected forests nearby",
  "Comparing satellite images from 2020 and today",
  "Writing your result",
] as const;

export function mapTraceStepToCheckIndex(stepId: string): number {
  switch (stepId) {
    case "L1_PERCEPTION_INTAKE":
    case "L2_TRACES_GEOMETRY":
    case "L2_ARP_MATH":
    case "L2_RDD_PERMIT":
      return 0;
    case "L2_HDX_ADM4":
    case "L2_FOUR_WAY_CONSISTENCY":
      return 1;
    case "L2_WDPA_RESERVES":
      return 2;
    case "L2_SATELLITE_DEFORESTATION":
    case "L2_RRISL_CAPACITY":
      return 3;
    case "L2_DETERMINISTIC_VERDICT":
    case "L3_KB_CITATIONS":
    case "L3_TRILINGUAL_REMEDIATION":
    case "L3_VERDICT_EXPLANATION":
      return 4;
    default:
      return 0;
  }
}

export function CheckingScanOverlay({ active }: { active: boolean }) {
  return (
    <div
      className={`scan ${active ? "on" : ""}`.trim()}
      aria-hidden="true"
    >
      <div className="line" />
    </div>
  );
}

export function CheckingStepsPane({
  activeStepIndex,
  completedCount,
}: {
  activeStepIndex: number;
  completedCount: number;
}) {
  return (
    <div className="pane">
      <div>
        <h2 className="q">Checking your land...</h2>
        <p className="qs">This takes about 20 seconds. Keep this screen open.</p>
      </div>

      <div className="checking" aria-live="polite">
        {CHECKING_STEP_LABELS.map((label, idx) => {
          const isDone = idx < completedCount;
          const isRun = !isDone && idx === activeStepIndex;
          const stateClass = isDone ? "ck ok" : isRun ? "ck run" : "ck";
          return (
            <div key={label} className={stateClass}>
              <span className="ci" aria-hidden="true">
                <Check size={16} weight="bold" />
              </span>
              <span>{label}</span>
              <span className="sp" aria-hidden="true" />
            </div>
          );
        })}
      </div>

      <div className="sk h-[120px] rounded-[20px]" aria-hidden="true" />
      <div className="row2" aria-hidden="true">
        <div className="sk h-[84px] rounded-[16px]" />
        <div className="sk h-[84px] rounded-[16px]" />
      </div>
    </div>
  );
}
