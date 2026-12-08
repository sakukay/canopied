import type { GeoJsonGeometry, ReserveFeatureCollection, VerdictType } from "@/lib/api";

export type SampleScenarioId = "clean" | "rainforest" | "replanted";

export interface WatchPlotRecord {
  id: string;
  plotRef: string;
  farmerName: string;
  nicMasked: string;
  district: string;
  gnDivision: string;
  dsDivision: string;
  areaHa: number;
  arpDisplay: string;
  permitCode: string | null;
  permitType: "NP" | "RP" | null;
  replantingYear: number | null;
  geometry: GeoJsonGeometry;
  wdpaOverlap: boolean;
  nearestReserveKm: number;
  nearestReserveName: string;
  baseline2020Forest: boolean;
  post2020LossHa: number;
  lossYear: number | null;
  verdict: VerdictType;
  verdictRuleId: string;
  uiLabel: string;
  explanation: string;
  replantingConfirmed: boolean;
  removedFromShipment: boolean;
  allocatedDryKg: number;
  thumb2020Url?: string | null;
  thumb2026Url?: string | null;
  cloudFallbackNote?: string | null;
  photoObservationNote?: string | null;
  photoCanopyAssessment?: string | null;
  officerNote?: string | null;
  traceSteps: { level: 1 | 2 | 3; title: string; summary: string; latencyMs: number }[];
}

export interface WatchBatchScenario {
  id: SampleScenarioId;
  title: string;
  description: string;
  batchLabel: string;
  isSample: true;
  hsCode: string;
  naturalRubberPct: number;
  netMassKg: number;
  harvestDays: number;
  narUnits: number | null;
  plots: WatchPlotRecord[];
}

export interface WatchdogAlert {
  id: string;
  plotRef: string;
  district: string;
  gnDivision: string;
  severity: "RED" | "AMBER";
  nearestReserveName: string;
  nearestReserveKm: number;
  post2020LossHa: number;
  summary: string;
}

export interface BomPreset {
  id: string;
  hsCode: string;
  label: string;
  defaultPct: number;
  requiresNar: boolean;
}

export const BOM_PRESETS: BomPreset[] = [
  {
    id: "hs4001-dry",
    hsCode: "4001",
    label: "HS 4001 - Dry natural rubber (RSS / TSR)",
    defaultPct: 100,
    requiresNar: false,
  },
  {
    id: "hs4001-latex",
    hsCode: "4001",
    label: "HS 4001 - Centrifuged latex concentrate",
    defaultPct: 60,
    requiresNar: false,
  },
  {
    id: "hs4011-solid",
    hsCode: "4011",
    label: "HS 4011 - Solid industrial rubber tire (NAR mandatory)",
    defaultPct: 45,
    requiresNar: true,
  },
  {
    id: "hs4011-pneumatic",
    hsCode: "4011",
    label: "HS 4011 - New pneumatic tire (NAR mandatory)",
    defaultPct: 20,
    requiresNar: true,
  },
  {
    id: "hs4013-tube",
    hsCode: "4013",
    label: "HS 4013 - Rubber inner tube (NAR mandatory)",
    defaultPct: 25,
    requiresNar: true,
  },
  {
    id: "hs4015-glove",
    hsCode: "4015",
    label: "HS 4015 - Unlined natural rubber glove",
    defaultPct: 90,
    requiresNar: false,
  },
];

export const SAMPLE_RESERVES: ReserveFeatureCollection = {
  type: "FeatureCollection",
  attribution: "UNEP-WCMC and IUCN, WDPA",
  features: [
    {
      type: "Feature",
      properties: {
        site_id: "WDPA-SL-SAMPLE-1",
        name: "Sinharaja Forest Reserve",
        designation: "Forest Reserve / World Heritage",
        iucn_category: "Ia",
      },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [80.42, 6.40],
            [80.50, 6.40],
            [80.50, 6.45],
            [80.42, 6.45],
            [80.42, 6.40],
          ],
        ],
      },
    },
  ],
};

export const SAMPLE_WATCH_SCENARIOS: Record<SampleScenarioId, WatchBatchScenario> = {
  clean: {
    id: "clean",
    title: "Clean batch",
    description: "3 verified Kalutara and Kegalle smallholder plots with pre-2020 permits.",
    batchLabel: "Sample: Kalutara-Kegalle Pre-Cutoff Batch",
    isSample: true,
    hsCode: "4001",
    naturalRubberPct: 100,
    netMassKg: 3600,
    harvestDays: 365,
    narUnits: null,
    plots: [
      {
        id: "plot-kl-01",
        plotRef: "KL-DOD-001",
        farmerName: "K. Perera",
        nicMasked: "85*****67V",
        district: "Kalutara",
        gnDivision: "Dodangoda",
        dsDivision: "Dodangoda",
        areaHa: 1.25,
        arpDisplay: "3A 0R 14P (1.25 ha)",
        permitCode: "2018/1/RP/04/S/KL/0088",
        permitType: "RP",
        replantingYear: 2018,
        geometry: { type: "Point", coordinates: [80.120000, 6.580000] },
        wdpaOverlap: false,
        nearestReserveKm: 12.4,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation:
          "Pre-2020 smallholder rubber holding outside protected reserves with zero post-2020 canopy loss.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1450,
        traceSteps: [
          {
            level: 2,
            title: "TRACES Geometry & HDX ADM4",
            summary: "Valid WGS 84 point (<= 4.0 ha) inside Dodangoda GN, Kalutara District.",
            latencyMs: 2.4,
          },
          {
            level: 2,
            title: "WDPA Reserve Shield",
            summary: "12.4 km from Sinharaja Forest Reserve (zero overlap).",
            latencyMs: 1.8,
          },
          {
            level: 2,
            title: "JRC 2020 & Post-2020 Loss",
            summary: "Non-forest in 2020; 0.00 ha post-2020 loss -> CASE_7_PRE_CUTOFF_CLEAN.",
            latencyMs: 38.0,
          },
        ],
      },
      {
        id: "plot-kl-02",
        plotRef: "KL-MAT-002",
        farmerName: "N. Silva",
        nicMasked: "1982******14",
        district: "Kalutara",
        gnDivision: "Matugama",
        dsDivision: "Matugama",
        areaHa: 1.85,
        arpDisplay: "4A 2R 11P (1.85 ha)",
        permitCode: "2016/2/NP/04/S/KL/0194",
        permitType: "NP",
        replantingYear: 2016,
        geometry: { type: "Point", coordinates: [80.114500, 6.521000] },
        wdpaOverlap: false,
        nearestReserveKm: 9.8,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation:
          "Pre-cutoff 2016 planting with valid deed extent match and zero post-2020 clearing.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 2150,
        traceSteps: [
          {
            level: 2,
            title: "A-R-P Extent Match",
            summary: "4A 2R 11P matches declared 1.85 ha within 1.2%.",
            latencyMs: 1.1,
          },
          {
            level: 2,
            title: "Satellite & Verdict",
            summary: "Zero post-2020 loss -> GREEN (CASE_7_PRE_CUTOFF_CLEAN).",
            latencyMs: 32.0,
          },
        ],
      },
      {
        id: "plot-kg-03",
        plotRef: "KG-DER-003",
        farmerName: "S. Bandara",
        nicMasked: "79*****42V",
        district: "Kegalle",
        gnDivision: "Deraniyagala",
        dsDivision: "Deraniyagala",
        areaHa: 1.40,
        arpDisplay: "3A 1R 33P (1.40 ha)",
        permitCode: "2015/1/RP/02/S/KG/0301",
        permitType: "RP",
        replantingYear: 2015,
        geometry: { type: "Point", coordinates: [80.338000, 6.924000] },
        wdpaOverlap: false,
        nearestReserveKm: 7.2,
        nearestReserveName: "Peak Wilderness Sanctuary",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation:
          "Mature Kegalle smallholder rubber stand outside reserve boundaries with zero forest loss.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1400,
        traceSteps: [
          {
            level: 2,
            title: "HDX & WDPA Screen",
            summary: "Deraniyagala GN; 7.2 km outside Peak Wilderness Sanctuary.",
            latencyMs: 2.1,
          },
        ],
      },
    ],
  },
  rainforest: {
    id: "rainforest",
    title: "Near a rainforest",
    description: "Includes a Sinharaja reserve overlap (RED) and a 1.8 km buffer plot.",
    batchLabel: "Sample: Sinharaja Buffer Watch Batch",
    isSample: true,
    hsCode: "4001",
    naturalRubberPct: 100,
    netMassKg: 2900,
    harvestDays: 365,
    narUnits: null,
    plots: [
      {
        id: "plot-sr-01",
        plotRef: "RT-KAL-011",
        farmerName: "M. Jayawardena",
        nicMasked: "88*****19V",
        district: "Ratnapura",
        gnDivision: "Kalawana",
        dsDivision: "Kalawana",
        areaHa: 1.15,
        arpDisplay: "2A 3R 14P (1.15 ha)",
        permitCode: "2019/1/NP/06/S/RT/0412",
        permitType: "NP",
        replantingYear: 2019,
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [80.456000, 6.418000],
              [80.457200, 6.418000],
              [80.457200, 6.419100],
              [80.456000, 6.419100],
              [80.456000, 6.418000],
            ],
          ],
        },
        wdpaOverlap: true,
        nearestReserveKm: 0.0,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: true,
        post2020LossHa: 0.34,
        lossYear: 2022,
        verdict: "RED",
        verdictRuleId: "CASE_1_WDPA_OVERLAP",
        uiLabel: "Not ready yet: inside protected forest",
        explanation:
          "Mapped boundary intersects Sinharaja Forest Reserve (WDPA). Hard compliance block.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 0,
        traceSteps: [
          {
            level: 2,
            title: "WDPA Reserve Shield",
            summary: "Polygon intersects Sinharaja Forest Reserve -> Hard RED (CASE_1_WDPA_OVERLAP).",
            latencyMs: 1.9,
          },
          {
            level: 2,
            title: "Post-2020 Satellite Loss",
            summary: "0.34 ha canopy loss detected in 2022 inside forest reserve boundary.",
            latencyMs: 41.2,
          },
        ],
      },
      {
        id: "plot-sr-02",
        plotRef: "RT-KUK-012",
        farmerName: "D. Wijesinghe",
        nicMasked: "1990******31",
        district: "Ratnapura",
        gnDivision: "Kukulegama",
        dsDivision: "Kalawana",
        areaHa: 1.60,
        arpDisplay: "3A 3R 32P (1.60 ha)",
        permitCode: "2017/1/RP/06/S/RT/0219",
        permitType: "RP",
        replantingYear: 2017,
        geometry: { type: "Point", coordinates: [80.404000, 6.432000] },
        wdpaOverlap: false,
        nearestReserveKm: 1.8,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation:
          "Located 1.8 km outside Sinharaja Forest Reserve with zero post-2020 clearing.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1750,
        traceSteps: [
          {
            level: 2,
            title: "WDPA Buffer Proximity",
            summary: "1.8 km from Sinharaja Forest Reserve (within 3.0 km monitoring buffer, zero overlap).",
            latencyMs: 2.0,
          },
        ],
      },
      {
        id: "plot-sr-03",
        plotRef: "KL-AGU-013",
        farmerName: "P. Fernando",
        nicMasked: "81*****05V",
        district: "Kalutara",
        gnDivision: "Agalawatta",
        dsDivision: "Agalawatta",
        areaHa: 1.10,
        arpDisplay: "2A 2R 35P (1.10 ha)",
        permitCode: "2016/1/RP/04/S/KL/0155",
        permitType: "RP",
        replantingYear: 2016,
        geometry: { type: "Point", coordinates: [80.162000, 6.544000] },
        wdpaOverlap: false,
        nearestReserveKm: 6.5,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation: "Established Kalutara rubber plot outside reserves with clean satellite history.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1150,
        traceSteps: [
          {
            level: 2,
            title: "Deterministic Check",
            summary: "Clean JRC 2020 non-forest and 0.00 ha post-2020 loss.",
            latencyMs: 29.0,
          },
        ],
      },
    ],
  },
  replanted: {
    id: "replanted",
    title: "Replanted plots",
    description: "Includes normal 30-year rubber replanting (RP) flagged AMBER for review.",
    batchLabel: "Sample: Kalutara Replanting Protection Batch",
    isSample: true,
    hsCode: "4001",
    naturalRubberPct: 100,
    netMassKg: 3100,
    harvestDays: 365,
    narUnits: null,
    plots: [
      {
        id: "plot-rp-01",
        plotRef: "KL-KOB-021",
        farmerName: "A. Gunasekara",
        nicMasked: "74*****88V",
        district: "Kalutara",
        gnDivision: "Kobawaka South",
        dsDivision: "Horana",
        areaHa: 1.00,
        arpDisplay: "2A 1R 35P (1.00 ha)",
        permitCode: "2021/1/RP/04/S/KL/0142",
        permitType: "RP",
        replantingYear: 2021,
        geometry: { type: "Point", coordinates: [80.146496, 6.669743] },
        wdpaOverlap: false,
        nearestReserveKm: 18.2,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0.29,
        lossYear: 2021,
        verdict: "AMBER",
        verdictRuleId: "CASE_4_RP_REPLANTING_REVIEW",
        uiLabel: "Needs a quick review: replanting",
        explanation:
          "0.29 ha tree cover change detected in 2021 on non-forest land, matching valid RDD replanting permit 2021/1/RP/04/S/KL/0142.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1100,
        traceSteps: [
          {
            level: 2,
            title: "RDD Replanting Permit",
            summary: "Valid RP (Replanting) permit 2021/1/RP/04/S/KL/0142 matches 2021 clearing window.",
            latencyMs: 1.4,
          },
          {
            level: 2,
            title: "8-Case Verdict Table",
            summary: "Non-forest 2020 + valid RP -> AMBER (CASE_4_RP_REPLANTING_REVIEW).",
            latencyMs: 0.9,
          },
          {
            level: 3,
            title: "EU Manual v3.0 Citation",
            summary: "Reg. (EU) 2023/1115 Art. 2(5): agricultural rubber-to-rubber replanting is not deforestation.",
            latencyMs: 12.0,
          },
        ],
      },
      {
        id: "plot-rp-02",
        plotRef: "KL-BUL-022",
        farmerName: "R. Wickramasinghe",
        nicMasked: "1986******52",
        district: "Kalutara",
        gnDivision: "Bulathsinhala",
        dsDivision: "Bulathsinhala",
        areaHa: 1.50,
        arpDisplay: "3A 2R 33P (1.50 ha)",
        permitCode: "2014/2/RP/04/S/KL/0064",
        permitType: "RP",
        replantingYear: 2014,
        geometry: { type: "Point", coordinates: [80.181000, 6.648000] },
        wdpaOverlap: false,
        nearestReserveKm: 14.5,
        nearestReserveName: "Sinharaja Forest Reserve",
        baseline2020Forest: false,
        post2020LossHa: 0,
        lossYear: null,
        verdict: "GREEN",
        verdictRuleId: "CASE_7_PRE_CUTOFF_CLEAN",
        uiLabel: "Forest-free. Ready to keep selling.",
        explanation: "Pre-cutoff mature rubber stand with zero post-2020 loss.",
        replantingConfirmed: false,
        removedFromShipment: false,
        allocatedDryKg: 1650,
        traceSteps: [
          {
            level: 2,
            title: "Deterministic Check",
            summary: "Zero post-2020 loss -> GREEN (CASE_7_PRE_CUTOFF_CLEAN).",
            latencyMs: 27.5,
          },
        ],
      },
    ],
  },
};

export const SAMPLE_ANNUAL_LEDGER = [
  {
    year: 2026,
    plotRef: "KL-DOD-001",
    permitCode: "2018/1/RP/04/S/KL/0088",
    areaHa: 1.25,
    approvedDryKg: 1200,
    status: "Within normal cap (1,500 kg/ha/yr)",
  },
  {
    year: 2026,
    plotRef: "KL-MAT-002",
    permitCode: "2016/2/NP/04/S/KL/0194",
    areaHa: 1.85,
    approvedDryKg: 2950,
    status: "Amber review zone (1,595 kg/ha/yr)",
  },
];

export const SAMPLE_EUDR_CITATIONS = [
  {
    docSource: "Regulation (EU) 2023/1115",
    sectionRef: "Art. 2(4)-(5)",
    snippet:
      "Agricultural plantations, including rubber plantations, are excluded from the EUDR forest definition; normal rubber-to-rubber replanting does not constitute deforestation.",
  },
  {
    docSource: "EU EUDR User Guide v3.0 (Sep 2026)",
    sectionRef: "p. 30",
    snippet:
      "Plots greater than 4 hectares require a closed polygon boundary; plots at or below 4 hectares may use a single point with explicit area (blank point area defaults to 4 ha).",
  },
];

export function deriveWatchdogAlerts(plots: WatchPlotRecord[]): WatchdogAlert[] {
  return plots
    .filter(
      (plot) =>
        !plot.removedFromShipment &&
        (plot.verdict === "RED" || plot.nearestReserveKm <= 3.0 || plot.post2020LossHa > 0),
    )
    .sort((a, b) => a.nearestReserveKm - b.nearestReserveKm)
    .map((plot) => ({
      id: `alert-${plot.id}`,
      plotRef: plot.plotRef,
      district: plot.district,
      gnDivision: plot.gnDivision,
      severity: plot.verdict === "RED" ? "RED" : "AMBER",
      nearestReserveName: plot.nearestReserveName,
      nearestReserveKm: plot.nearestReserveKm,
      post2020LossHa: plot.post2020LossHa,
      summary:
        plot.verdict === "RED"
          ? `${plot.plotRef} (${plot.gnDivision}, ${plot.district}) overlaps ${plot.nearestReserveName} with ${plot.post2020LossHa.toFixed(2)} ha post-2020 clearing.`
          : plot.post2020LossHa > 0
            ? `${plot.plotRef} (${plot.gnDivision}, ${plot.district}) shows ${plot.post2020LossHa.toFixed(2)} ha post-2020 change (${plot.permitType ?? "permit"} ${plot.replantingYear ?? ""}).`
            : `${plot.plotRef} (${plot.gnDivision}, ${plot.district}) sits ${plot.nearestReserveKm.toFixed(1)} km from ${plot.nearestReserveName} (3 km monitoring buffer).`,
    }));
}
