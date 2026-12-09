"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Camera,
  CaretDown,
  ChartLineDown,
  ChatCircleText,
  CheckSquareOffset,
  Code,
  Gauge,
  Microphone,
  Polygon,
  Prohibit,
  Scales,
  SealCheck,
  TreeEvergreen,
  WarningCircle,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { CountUpNumber } from "@/components/kit/CountUpNumber";
import { AssistantOrb } from "@/components/shell/AssistantOrb";
import { SiteShell } from "@/components/site/SiteShell";
import {
  fetchSystemBenchmark,
  type BenchmarkCategoryScore,
  type SystemBenchmarkResponse,
} from "@/lib/api";
import { interpolate } from "@/lib/i18n";

interface CategoryCardCopy {
  key: string;
  count: number;
  title: string;
  desc: string;
  dark: boolean;
}

const FALLBACK_CATEGORIES: readonly BenchmarkCategoryScore[] = [
  {
    key: "clean_rubber",
    label: "Clean rubber plots",
    expected_behavior: "GREEN across 4 rubber districts",
    passed: 20,
    total: 20,
    failed: 0,
    avg_latency_ms: 0.86,
  },
  {
    key: "wdpa_encroachment",
    label: "Protected-forest encroachments",
    expected_behavior: "RED (CASE_1_WDPA_OVERLAP)",
    passed: 8,
    total: 8,
    failed: 0,
    avg_latency_ms: 0.32,
  },
  {
    key: "replanting_review",
    label: "Legitimate RP replanting",
    expected_behavior: "AMBER (CASE_4_RP_REPLANTING_REVIEW)",
    passed: 6,
    total: 6,
    failed: 0,
    avg_latency_ms: 0.41,
  },
  {
    key: "deforestation_conversion",
    label: "Unverified clearing and conversion",
    expected_behavior: "RED on clearing or 2020-forest NP",
    passed: 4,
    total: 4,
    failed: 0,
    avg_latency_ms: 0.43,
  },
  {
    key: "volume_anti_laundering",
    label: "Anti-laundering and ledger traps",
    expected_behavior: "RRISL ceiling, ledger and NAR",
    passed: 6,
    total: 6,
    failed: 0,
    avg_latency_ms: 0.12,
  },
  {
    key: "geometry_privacy_traps",
    label: "Geometry, coordinate and privacy traps",
    expected_behavior: "4 ha / 0.1 ha / swapped, NIC, isolation",
    passed: 6,
    total: 6,
    failed: 0,
    avg_latency_ms: 0.11,
  },
];

function buildCategorySlides(
  categories: readonly BenchmarkCategoryScore[],
): CategoryCardCopy[] {
  const find = (key: string, idx: number) =>
    categories.find((c) => c.key === key) ?? categories[idx] ?? FALLBACK_CATEGORIES[idx];

  const c0 = find("clean_rubber", 0);
  const c1 = find("wdpa_encroachment", 1);
  const c2 = find("replanting_review", 2);
  const c3 = find("deforestation_conversion", 3);
  const c4 = find("volume_anti_laundering", 4);
  const c5 = find("geometry_privacy_traps", 5);

  return [
    {
      key: c0.key,
      count: c0.total,
      title: "Clean rubber plots",
      desc: `Plots in 4 districts that should be ready. ${c0.passed} of ${c0.total} correct.`,
      dark: false,
    },
    {
      key: c1.key,
      count: c1.total,
      title: "Inside protected forests",
      desc: `Plots that overlap reserves and must be stopped. ${c1.passed} of ${c1.total} correct.`,
      dark: true,
    },
    {
      key: c2.key,
      count: c2.total,
      title: "Normal replanting",
      desc: `Old rubber replaced with new rubber, sent for a quick review. ${c2.passed} of ${c2.total} correct.`,
      dark: false,
    },
    {
      key: c3.key,
      count: c3.total,
      title: "Forest cleared after 2020",
      desc: `Land cleared of forest, or new planting on 2020 forest. ${c3.passed} of ${c3.total} correct.`,
      dark: true,
    },
    {
      key: c4.key,
      count: c4.total,
      title: "Too much rubber for the land",
      desc: `Shipments bigger than the land can grow, and reused plots. ${c4.passed} of ${c4.total} correct.`,
      dark: false,
    },
    {
      key: c5.key,
      count: c5.total,
      title: "Map and privacy traps",
      desc: `Wrong sizes, swapped coordinates, hidden ID numbers and separate company data. ${c5.passed} of ${c5.total} correct.`,
      dark: true,
    },
  ];
}

export function AccuracyPageClient() {
  const { messages } = useLanguage();
  const ac = messages.accuracy;
  const hw = messages.howItWorks;
  const [benchmark, setBenchmark] = useState<SystemBenchmarkResponse | null>(null);
  const [scoresInView, setScoresInView] = useState(false);
  const scoresRef = useRef<HTMLDivElement | null>(null);
  const tgCarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchSystemBenchmark(controller.signal)
      .then((data) => setBenchmark(data))
      .catch(() => {
        // Static verified benchmark values remain displayed when offline.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const el = scoresRef.current;
    if (!el || typeof window === "undefined") return;
    if (typeof IntersectionObserver === "undefined") {
      setScoresInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setScoresInView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.45 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function scrollCarousel(delta: number) {
    const car = tgCarRef.current;
    if (!car) return;
    car.scrollBy({ left: delta * car.clientWidth * 0.6, behavior: "smooth" });
  }

  const scorecard = benchmark?.scorecard;
  const rulePack = benchmark?.rule_pack;

  const passedCases = scorecard?.passed_cases ?? 50;
  const totalCases = scorecard?.total_cases ?? 50;
  const recallPct = Math.round(scorecard?.recall_pct ?? 100);
  const mathErrors =
    scorecard && scorecard.math_error_rate_pct > 0
      ? Math.ceil(scorecard.math_error_rate_pct)
      : 0;
  const piiLeaks =
    scorecard && scorecard.pii_leakage_rate_pct > 0
      ? Math.ceil(scorecard.pii_leakage_rate_pct)
      : 0;

  const categories =
    scorecard && scorecard.categories.length > 0
      ? scorecard.categories
      : FALLBACK_CATEGORIES;
  const slides = buildCategorySlides(categories);

  const rulePackId = rulePack?.rule_pack_id ?? "EUDR_SL_RUBBER_2026";
  const hdxCount = (scorecard?.hdx_polygon_count ?? 14043).toLocaleString();
  const wdpaCount = (scorecard?.wdpa_polygon_count ?? 679).toLocaleString();
  const rrislGreen = (rulePack?.rrisl_green_max_kg_ha_yr ?? 1500).toLocaleString();
  const rrislAmber = (rulePack?.rrisl_amber_max_kg_ha_yr ?? 2500).toLocaleString();
  const verdictCasesCount = rulePack?.verdict_cases_count ?? 8;
  const precisionPct = (scorecard?.precision_pct ?? 100).toFixed(1);
  const recallFormatted = (scorecard?.recall_pct ?? 100).toFixed(1);
  const isolationPct = (scorecard?.cross_tenant_isolation_pct ?? 100).toFixed(1);
  const gisAvgMs = (scorecard?.gis_avg_latency_ms ?? 0.2).toFixed(2);
  const avgCaseMs = (scorecard?.avg_case_latency_ms ?? 0.5).toFixed(2);

  return (
    <SiteShell page="accuracy" mainClassName="site-accuracy">
      <section className="wrap ohero">
        <div style={{ display: "grid", gap: "18px" }}>
          <span className="eyebrow-pill rv" style={{ justifySelf: "start" }}>
            <SealCheck size={15} weight="fill" aria-hidden="true" />
            <span>
              {interpolate(ac.eyebrow, { assistant: BRAND.assistantName })}
            </span>
          </span>
          <h1 className="h-xl rv" style={{ fontSize: "clamp(34px,4.6vw,60px)" }}>
            {interpolate(ac.title, { assistant: BRAND.assistantName })}
          </h1>
          <p className="lead rv" style={{ margin: 0 }}>
            {interpolate(ac.lead, {
              assistant: BRAND.assistantName,
              app: BRAND.appName,
            })}
          </p>
        </div>

        <div className="orbstage rv">
          <AssistantOrb size="xl" />
          <div className="q">
            <AssistantOrb size="sm" />
            <span>&ldquo;{ac.sampleQ}&rdquo;</span>
          </div>
        </div>
      </section>

      <section className="band wrap">
        <h2 className="h-l rv" style={{ marginBottom: "18px" }}>
          {ac.lanesTitle}
        </h2>
        <div className="lanes">
          <div className="lane r rv">
            <h3>
              <Scales
                size={24}
                weight="light"
                style={{ color: "var(--lime)" }}
                aria-hidden="true"
              />
              <span>{ac.rulesLane}</span>
            </h3>
            <div className="node">
              <Polygon size={22} weight="light" aria-hidden="true" />
              <span>{ac.ruleNode1}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <TreeEvergreen size={22} weight="light" aria-hidden="true" />
              <span>{ac.ruleNode2}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <ChartLineDown size={22} weight="light" aria-hidden="true" />
              <span>{ac.ruleNode3}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <Gauge size={22} weight="light" aria-hidden="true" />
              <span>{ac.ruleNode4}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node" style={{ background: "var(--lime)", color: "var(--ink)" }}>
              <SealCheck
                size={22}
                weight="fill"
                style={{ color: "var(--ink)" }}
                aria-hidden="true"
              />
              <b>{ac.ruleNode5}</b>
            </div>
          </div>

          <div className="lane a rv">
            <h3>
              <AssistantOrb size="sm" />
              <span>
                {interpolate(ac.assistantLane, {
                  assistant: BRAND.assistantName,
                })}
              </span>
            </h3>
            <div className="node">
              <Camera size={22} weight="light" aria-hidden="true" />
              <span>{ac.aiNode1}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <Microphone size={22} weight="light" aria-hidden="true" />
              <span>{ac.aiNode2}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <CheckSquareOffset size={22} weight="light" aria-hidden="true" />
              <span>{ac.aiNode3}</span>
            </div>
            <div className="arrowd" aria-hidden="true">
              <ArrowDown size={16} weight="light" />
            </div>
            <div className="node">
              <ChatCircleText size={22} weight="light" aria-hidden="true" />
              <span>{ac.aiNode4}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="wrap">
        <h2 className="h-l rv" style={{ marginBottom: "18px" }}>
          {interpolate(ac.neverTitle, { assistant: BRAND.assistantName })}
        </h2>
        <div className="never">
          <div className="nv rv">
            <Prohibit size={24} weight="fill" aria-hidden="true" />
            <b>{ac.never1Title}</b>
            <span className="small">{ac.never1Desc}</span>
          </div>
          <div className="nv rv">
            <Prohibit size={24} weight="fill" aria-hidden="true" />
            <b>{ac.never2Title}</b>
            <span className="small">{ac.never2Desc}</span>
          </div>
          <div className="nv rv">
            <Prohibit size={24} weight="fill" aria-hidden="true" />
            <b>{ac.never3Title}</b>
            <span className="small">{ac.never3Desc}</span>
          </div>
          <div className="nv rv">
            <Prohibit size={24} weight="fill" aria-hidden="true" />
            <b>{ac.never4Title}</b>
            <span className="small">{ac.never4Desc}</span>
          </div>
        </div>
      </section>

      <section className="band wrap">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: "16px",
            flexWrap: "wrap",
            marginBottom: "18px",
          }}
        >
          <h2 className="h-l rv">{ac.testTitle}</h2>
          <p className="lead rv" style={{ margin: 0, maxWidth: "460px" }}>
            {interpolate(ac.testLead, {
              total: totalCases,
              passed: passedCases,
            })}
          </p>
        </div>

        <div ref={scoresRef} className="scores">
          <div className="sc4 rv">
            <span className="v">
              {scoresInView ? (
                <CountUpNumber value={passedCases} durationMs={1100} />
              ) : (
                <span className="num">{passedCases}</span>
              )}
              /{totalCases}
            </span>
            <span className="l">{ac.metric1}</span>
          </div>

          <div className="sc4 rv">
            <span className="v">
              {scoresInView ? (
                <CountUpNumber value={recallPct} durationMs={1100} />
              ) : (
                <span className="num">{recallPct}</span>
              )}
              %
            </span>
            <span className="l">{ac.metric2}</span>
          </div>

          <div className="sc4 rv">
            <span className="v">
              {scoresInView ? (
                <CountUpNumber value={mathErrors} durationMs={900} />
              ) : (
                <span className="num">{mathErrors}</span>
              )}
            </span>
            <span className="l">{ac.metric3}</span>
          </div>

          <div className="sc4 rv">
            <span className="v">
              {scoresInView ? (
                <CountUpNumber value={piiLeaks} durationMs={900} />
              ) : (
                <span className="num">{piiLeaks}</span>
              )}
            </span>
            <span className="l">{ac.metric4}</span>
          </div>
        </div>

        <div className="carnav rv" style={{ margin: "26px 0 12px" }}>
          <button
            type="button"
            className="icon-btn"
            aria-label={hw.prevBtn}
            onClick={() => scrollCarousel(-1)}
          >
            <ArrowLeft size={20} weight="light" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={hw.nextBtn}
            onClick={() => scrollCarousel(1)}
          >
            <ArrowRight size={20} weight="light" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={tgCarRef}
          className="car"
          tabIndex={0}
          aria-label={ac.testTitle}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") scrollCarousel(1);
            if (e.key === "ArrowLeft") scrollCarousel(-1);
          }}
        >
          {slides.map((slide) => (
            <div
              key={slide.key}
              className={`slide ${slide.dark ? "dk" : ""}`.trim()}
            >
              <span className="num">{slide.count}</span>
              <h3>{slide.title}</h3>
              <p>{slide.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap">
        <div className="limits rv">
          <h2
            className="h-m"
            style={{
              fontSize: "26px",
              display: "flex",
              gap: "10px",
              alignItems: "center",
            }}
          >
            <WarningCircle
              size={26}
              weight="fill"
              style={{ color: "var(--review)", flex: "none" }}
              aria-hidden="true"
            />
            <span>{ac.limitsTitle}</span>
          </h2>
          <ul>
            <li>
              <b>
                {interpolate(ac.limit1Bold, { assistant: BRAND.assistantName })}
              </b>{" "}
              {ac.limit1Body}
            </li>
            <li>
              <b>{ac.limit2Bold}</b> {ac.limit2Body}
            </li>
            <li>
              <b>{ac.limit3Bold}</b> {ac.limit3Body}
            </li>
            <li>
              <b>{ac.limit4Bold}</b> {ac.limit4Body}
            </li>
          </ul>
        </div>
      </section>

      <section className="band wrap">
        <details className="tech rv">
          <summary>
            <Code size={22} weight="light" style={{ color: "var(--ink)" }} aria-hidden="true" />
            <span>{ac.techSummary}</span>
            <CaretDown size={18} weight="light" className="caret-ico" aria-hidden="true" />
          </summary>
          <div className="in">
            <p>
              <b>Active rule pack:</b> {rulePackId} ({BRAND.appName} Phase 1).
            </p>
            <p>
              Every boundary check, A-R-P deed conversion, Sri Lanka GN lookup ({hdxCount} HDX
              ADM4 polygons), protected forest distance check (WDPA Sri Lanka reserves), RRISL
              3-zone rubber yield check ({rrislGreen} / {rrislAmber} kg/ha/yr) and the{" "}
              {verdictCasesCount}-case compliance verdict run in deterministic Python code.
            </p>
            <p>
              <b>Cutoff baseline:</b> JRC Global Forest Cover 2020 (31 December 2020) combined with
              post-2020 tree cover loss and RADD alerts via Google Earth Engine.{" "}
              <b>Cloud protection:</b> 6-month cloud-masked Sentinel-2 median composites; checks
              fail closed on timeouts.
            </p>
            <div style={{ overflowX: "auto" }}>
              <table className="ttable">
                <thead>
                  <tr>
                    <th>{ac.colCategory}</th>
                    <th>{ac.colExpected}</th>
                    <th className="n">{ac.colScore}</th>
                    <th className="n">{ac.colAvg}</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((cat) => (
                    <tr key={cat.key}>
                      <td>{cat.label}</td>
                      <td>{cat.expected_behavior}</td>
                      <td className="n">
                        {cat.passed} / {cat.total}
                      </td>
                      <td className="n">{cat.avg_latency_ms.toFixed(2)} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small">
              Precision {precisionPct}% · Recall {recallFormatted}% · Cross-tenant isolation{" "}
              {isolationPct}% · GIS index: {hdxCount} HDX GN polygons, {wdpaCount} WDPA reserves ·
              Avg GIS lookup {gisAvgMs} ms · Avg case {avgCaseMs} ms.
            </p>
          </div>
        </details>
      </section>
    </SiteShell>
  );
}

export default AccuracyPageClient;
