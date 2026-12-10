"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  ArrowUpRight,
  CalendarCheck,
  Camera,
  Check,
  CrosshairSimple,
  DeviceMobile,
  LockSimpleOpen,
  MapTrifold,
  Microphone,
  Plant,
  Scales,
  ShieldCheck,
  Signature,
  Sparkle,
  Translate,
  WhatsappLogo,
  WifiSlash,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { StaggerGroup, StaggerItem } from "@/components/kit/MotionPrimitives";
import { AssistantOrb } from "@/components/shell/AssistantOrb";
import { SiteShell } from "@/components/site/SiteShell";
import { subscribeAuthState } from "@/lib/firebaseAuth";
import { interpolate } from "@/lib/i18n";

export function HomePageClient() {
  const router = useRouter();
  const { lang, messages } = useLanguage();
  const h = messages.home;
  const hcardRef = useRef<HTMLDivElement | null>(null);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setSignedIn(Boolean(user));
    });
    return () => {
      unsubscribe();
      if (veilRef.current) {
        veilRef.current.remove();
        veilRef.current = null;
      }
    };
  }, []);

  function handleHeroCheckClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      typeof window === "undefined" ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const card = hcardRef.current;
    if (reduced || !card || typeof card.animate !== "function") {
      return;
    }

    event.preventDefault();
    const r = card.getBoundingClientRect();
    const veil = document.createElement("div");
    veil.className = "grow-veil";
    veil.style.left = `${r.left}px`;
    veil.style.top = `${r.top}px`;
    veil.style.width = `${r.width}px`;
    veil.style.height = `${r.height}px`;
    document.body.appendChild(veil);
    veilRef.current = veil;

    let navigated = false;
    const finish = () => {
      if (navigated) return;
      navigated = true;
      router.push("/check");
    };

    const anim = veil.animate(
      [
        {
          left: `${r.left}px`,
          top: `${r.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
          borderRadius: "36px",
        },
        {
          left: "0px",
          top: "0px",
          width: `${window.innerWidth}px`,
          height: `${window.innerHeight}px`,
          borderRadius: "0px",
        },
      ],
      {
        duration: 650,
        easing: "cubic-bezier(.22,1,.36,1)",
        fill: "forwards",
      },
    );
    anim.onfinish = finish;
    window.setTimeout(finish, 720);
  }

  return (
    <SiteShell page="home">
      <section className="wrap hero">
        <StaggerGroup staggerMs={80} className="grid justify-items-center gap-5 w-full">
          <StaggerItem risePx={12}>
            <span className="eyebrow-pill">
              <CalendarCheck size={15} weight="fill" aria-hidden="true" />
              <span>{h.eyebrow}</span>
            </span>
          </StaggerItem>

          <StaggerItem risePx={12}>
            <h1 className="h-xl" style={{ maxWidth: "980px" }}>
              {lang === "en" ? BRAND.tagline : h.heroTitle}
            </h1>
          </StaggerItem>

          <StaggerItem risePx={12}>
            <p className="lead">{h.lead}</p>
          </StaggerItem>

          <StaggerItem risePx={12} className="w-full">
            <div className="btns one-row">
              <Link
                className="btn btn-lime btn-split btn-lg"
                href="/check"
                id="goCheck"
                onClick={handleHeroCheckClick}
              >
                <span>{h.checkCta}</span>
                <span className="bi bi-arrow" aria-hidden="true">
                  <ArrowUpRight size={17} weight="regular" />
                </span>
              </Link>
              <Link
                className="btn btn-line btn-lg"
                href={signedIn ? "/watch" : "/signin"}
              >
                {h.watchCta}
              </Link>
            </div>
          </StaggerItem>

          <StaggerItem risePx={12}>
            <div className="langs">
              <span>
                <Translate size={16} weight="light" aria-hidden="true" />
                {h.langPill}
              </span>
              <span>
                <LockSimpleOpen size={16} weight="light" aria-hidden="true" />
                {h.noLoginPill}
              </span>
              <span>
                <DeviceMobile size={16} weight="light" aria-hidden="true" />
                {h.phonePill}
              </span>
            </div>
          </StaggerItem>

          <StaggerItem risePx={12} className="w-full">
            <div className="hcard" ref={hcardRef}>
              <div className="plot" aria-hidden="true">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                  <polygon
                    points="6,10 92,2 98,88 10,98"
                    fill="rgba(201,242,75,.22)"
                    stroke="#C9F24B"
                    strokeWidth="1.4"
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              <div className="float glass-dark fa">
                <AssistantOrb size="sm" />
                <span className="t">&ldquo;{h.voiceQuote}&rdquo;</span>
                <span
                  className="icon-btn"
                  style={{ background: "var(--lime)", color: "var(--ink)" }}
                  aria-hidden="true"
                >
                  <Microphone size={18} weight="fill" />
                </span>
              </div>

              <div className="float fv">
                <div className="vh">
                  <span className="vi" aria-hidden="true">
                    <Check size={20} weight="regular" />
                  </span>
                  <b>{h.verdictPreview}</b>
                </div>
                <div className="mini">
                  <div>
                    <b className="num">1.01</b>
                    <span>{h.hectaresLabel}</span>
                  </div>
                  <div>
                    <b className="num">1.3 km</b>
                    <span>{h.toForestLabel}</span>
                  </div>
                  <div>
                    <b className="num">0.00</b>
                    <span>{h.haLostLabel}</span>
                  </div>
                </div>
              </div>

              <div className="float glass-dark fs">
                <b style={{ fontSize: "14px" }}>{h.groupPreviewTitle}</b>
                <div className="row">
                  <span>{h.readyLabel}</span>
                  <b>{h.onePlot}</b>
                </div>
                <div className="bar">
                  <i style={{ width: "34%" }} />
                </div>
                <div className="row">
                  <span>{h.insideProtectedLabel}</span>
                  <b>{h.twoPlots}</b>
                </div>
                <div className="bar">
                  <i style={{ width: "66%", background: "#FF7A66" }} />
                </div>
              </div>
            </div>
          </StaggerItem>
        </StaggerGroup>
        <span className="sample-tag">{h.sampleTag}</span>
      </section>

      <section className="band wrap">
        <p className="statement rv">
          {interpolate(h.statementPrefix, { app: BRAND.appName })}{" "}
          <span
            className="inl-img"
            style={{ backgroundImage: "url(/img/sat-clean-2020.jpg)" }}
            aria-hidden="true"
          />{" "}
          {h.statementMid} <b>{h.statementBold1}</b> {h.statementAnd}{" "}
          <b>{h.statementBold2}</b>
        </p>
      </section>

      <section className="wrap">
        <div className="doors">
          <article className="door l rv">
            <span className="tag">{h.plotDoorTag}</span>
            <h2>{h.plotDoorTitle}</h2>
            <p>{h.plotDoorBody}</p>
            <ul>
              <li>
                <CrosshairSimple size={20} weight="light" aria-hidden="true" />
                <span>{h.plotDoorB1}</span>
              </li>
              <li>
                <Camera size={20} weight="light" aria-hidden="true" />
                <span>
                  {interpolate(h.plotDoorB2, { assistant: BRAND.assistantName })}
                </span>
              </li>
              <li>
                <WhatsappLogo size={20} weight="light" aria-hidden="true" />
                <span>{h.plotDoorB3}</span>
              </li>
              <li>
                <WifiSlash size={20} weight="light" aria-hidden="true" />
                <span>{h.plotDoorB4}</span>
              </li>
            </ul>
            <Link className="btn btn-lime btn-split" href="/check">
              <span>{h.checkCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
            <div
              className="pic"
              role="img"
              aria-label="Rubber tapping in Sri Lanka"
              style={{
                backgroundImage: "url(/img/rubber-tap.jpg)",
                backgroundPosition: "center 35%",
              }}
            />
          </article>

          <article className="door d rv">
            <span className="tag">{h.watchDoorTag}</span>
            <h2>{h.watchDoorTitle}</h2>
            <p>{h.watchDoorBody}</p>
            <ul>
              <li>
                <MapTrifold size={20} weight="light" aria-hidden="true" />
                <span>{h.watchDoorB1}</span>
              </li>
              <li>
                <Plant size={20} weight="light" aria-hidden="true" />
                <span>{h.watchDoorB2}</span>
              </li>
              <li>
                <Scales size={20} weight="light" aria-hidden="true" />
                <span>{h.watchDoorB3}</span>
              </li>
              <li>
                <Signature size={20} weight="light" aria-hidden="true" />
                <span>{h.watchDoorB4}</span>
              </li>
            </ul>
            <Link
              className="btn btn-lime btn-split"
              href={signedIn ? "/watch" : "/signin"}
            >
              <span>{h.watchCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
            <div
              className="pic"
              aria-hidden="true"
              style={{ background: "#132219 url(/img/basemap.jpg) 64% 46%/1200px" }}
            >
              <svg
                viewBox="0 0 400 200"
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
              >
                <polygon
                  points="150,60 205,55 210,100 156,108"
                  fill="rgba(255,90,76,.35)"
                  stroke="#FF5A4C"
                  strokeWidth="2"
                />
                <polygon
                  points="250,110 300,104 306,150 256,158"
                  fill="rgba(63,208,138,.3)"
                  stroke="#3FD08A"
                  strokeWidth="2"
                />
                <path
                  d="M230 0 L215 60 L240 120 L225 200"
                  fill="none"
                  stroke="#FF7A66"
                  strokeWidth="2"
                  strokeDasharray="6 6"
                />
              </svg>
            </div>
          </article>
        </div>
      </section>

      <section className="band wrap">
        <div className="facts">
          <div className="fact rv">
            <span className="ic" aria-hidden="true">
              <Scales size={26} weight="light" />
            </span>
            <h3>{h.fact1Title}</h3>
            <p>{h.fact1Body}</p>
          </div>
          <div className="fact rv">
            <span className="ic" aria-hidden="true">
              <ShieldCheck size={26} weight="light" />
            </span>
            <h3>{h.fact2Title}</h3>
            <p>{h.fact2Body}</p>
          </div>
          <div className="fact rv">
            <span className="ic" aria-hidden="true">
              <Sparkle size={26} weight="light" />
            </span>
            <h3>
              {interpolate(h.fact3Title, { assistant: BRAND.assistantName })}
            </h3>
            <p>
              {interpolate(h.fact3Body, { assistant: BRAND.assistantName })}
            </p>
          </div>
        </div>
        <div style={{ textAlign: "center", marginTop: "22px" }} className="rv">
          <Link className="btn btn-line btn-split" href="/accuracy">
            <span>{h.accuracyCta}</span>
            <span className="bi bi-arrow" aria-hidden="true">
              <ArrowUpRight size={17} weight="regular" />
            </span>
          </Link>
        </div>
      </section>

      <section className="band dark soft" style={{ marginBottom: "24px" }}>
        <div className="wrap deadline">
          <div className="d rv">
            {h.deadlineDate}
            <small>{h.deadlineSub}</small>
          </div>
          <div className="rv" style={{ maxWidth: "460px", display: "grid", gap: "14px" }}>
            <p
              style={{
                margin: 0,
                fontSize: "17px",
                lineHeight: 1.6,
                color: "rgba(255,255,255,.8)",
              }}
            >
              {h.deadlineBody}
            </p>
            <Link
              className="btn btn-lime btn-split"
              style={{ justifySelf: "start" }}
              href="/how-it-works"
            >
              <span>{h.howItWorksCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
          </div>
        </div>
      </section>

      <section className="wrap band tight">
        <div className="cta rv">
          <b>{h.closingCta}</b>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Link className="btn btn-lime" href="/check">
              {h.checkCta}
            </Link>
            <Link
              className="btn"
              style={{ background: "rgba(255,255,255,.1)", color: "#fff" }}
              href={signedIn ? "/watch" : "/signin"}
            >
              {h.watchCta}
            </Link>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

export default HomePageClient;
