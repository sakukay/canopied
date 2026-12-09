"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenText,
  Camera,
  CheckCircle,
  DeviceMobile,
  EyeSlash,
  LockSimple,
  MapPin,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { StaggerGroup, StaggerItem } from "@/components/kit/MotionPrimitives";
import { SegmentedControl } from "@/components/kit/SegmentedControl";
import { SiteShell } from "@/components/site/SiteShell";
import { subscribeAuthState } from "@/lib/firebaseAuth";
import { interpolate } from "@/lib/i18n";

type WatchStageTab = "a" | "b" | "c";

export function HowItWorksPageClient() {
  const { messages } = useLanguage();
  const hw = messages.howItWorks;

  const [stageTab, setStageTab] = useState<WatchStageTab>("a");
  const [signedIn, setSignedIn] = useState(false);
  const pvCarRef = useRef<HTMLDivElement | null>(null);

  const stageSteps: Record<WatchStageTab, readonly { title: string; desc: string }[]> = {
    a: [
      { title: hw.stageA1Title, desc: hw.stageA1Desc },
      { title: hw.stageA2Title, desc: hw.stageA2Desc },
    ],
    b: [
      { title: hw.stageB1Title, desc: hw.stageB1Desc },
      { title: hw.stageB2Title, desc: hw.stageB2Desc },
    ],
    c: [
      { title: hw.stageC1Title, desc: hw.stageC1Desc },
      { title: hw.stageC2Title, desc: hw.stageC2Desc },
    ],
  };

  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setSignedIn(Boolean(user));
    });
    return () => unsubscribe();
  }, []);

  function scrollCarousel(delta: number) {
    const car = pvCarRef.current;
    if (!car) return;
    car.scrollBy({ left: delta * car.clientWidth * 0.6, behavior: "smooth" });
  }

  return (
    <SiteShell page="how" mainClassName="site-how">
      <section className="wrap ahero">
        <div style={{ display: "grid", gap: "18px" }}>
          <span className="eyebrow-pill rv" style={{ justifySelf: "start" }}>
            <BookOpenText size={15} weight="fill" aria-hidden="true" />
            <span>{hw.eyebrow}</span>
          </span>
          <h1 className="h-xl rv" style={{ fontSize: "clamp(34px,4.6vw,60px)" }}>
            {hw.title}
          </h1>
          <p className="lead rv" style={{ margin: 0 }}>
            {hw.lead}
          </p>
          <div className="rv" style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <Link className="btn btn-lime btn-split" href="/check">
              <span>{hw.checkCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
            <Link className="btn btn-line" href="/accuracy">
              {hw.accuracyCta}
            </Link>
          </div>
        </div>

        <div
          className="img rv"
          role="img"
          aria-label={hw.imgAlt}
          style={{ backgroundImage: "url(/img/rubber-walk.jpg)" }}
        >
          <span
            className="chip chipf"
            style={{ background: "rgba(255,255,255,.9)" }}
          >
            <MapPin size={15} weight="light" aria-hidden="true" />
            <span>{hw.imgBadge}</span>
          </span>
        </div>
      </section>

      <section className="band wrap">
        <p className="statement rv">
          {hw.statement1}{" "}
          <span
            className="inl-img"
            style={{ backgroundImage: "url(/img/sat-clean-2020.jpg)" }}
            aria-hidden="true"
          />{" "}
          <b>{hw.statement2}</b> {hw.statement3}{" "}
          <span
            className="inl-img"
            style={{ backgroundImage: "url(/img/sat-clean-today.jpg)" }}
            aria-hidden="true"
          />{" "}
          <b>{hw.statement4}</b>
          {hw.statement5}
        </p>
      </section>

      <section className="wrap">
        <div className="aud">
          <article className="ac l rv">
            <span className="small">{hw.plotTag}</span>
            <h2>{hw.plotTitle}</h2>
            <div className="stepl">
              <div className="si">
                <span className="n">1</span>
                <div>
                  <b>{hw.plotS1Title}</b>
                  <span>{hw.plotS1Desc}</span>
                </div>
              </div>
              <div className="si">
                <span className="n">2</span>
                <div>
                  <b>{hw.plotS2Title}</b>
                  <span>
                    {interpolate(hw.plotS2Desc, {
                      assistant: BRAND.assistantName,
                    })}
                  </span>
                </div>
              </div>
              <div className="si">
                <span className="n">3</span>
                <div>
                  <b>{hw.plotS3Title}</b>
                  <span>{hw.plotS3Desc}</span>
                </div>
              </div>
            </div>
            <Link
              className="btn btn-lime btn-split"
              style={{ justifySelf: "start" }}
              href="/check"
            >
              <span>{hw.checkCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
          </article>

          <article className="ac d rv">
            <span className="small">{hw.watchTag}</span>
            <h2>{hw.watchTitle}</h2>
            <div style={{ justifySelf: "start" }}>
              <SegmentedControl
                tone="dark"
                ariaLabel={hw.watchTitle}
                value={stageTab}
                onChange={setStageTab}
                options={[
                  { value: "a", label: hw.tabCheck },
                  { value: "b", label: hw.tabReview },
                  { value: "c", label: hw.tabSignOff },
                ]}
              />
            </div>
            <StaggerGroup key={stageTab} staggerMs={70} className="stepl">
              {stageSteps[stageTab].map((step, idx) => (
                <StaggerItem key={idx} risePx={8}>
                  <div className="si">
                    <span className="n">{idx + 1}</span>
                    <div>
                      <b>{step.title}</b>
                      <span>{step.desc}</span>
                    </div>
                  </div>
                </StaggerItem>
              ))}
            </StaggerGroup>
            <Link
              className="btn btn-lime btn-split"
              style={{ justifySelf: "start" }}
              href={signedIn ? "/watch" : "/signin"}
            >
              <span>{hw.watchCta}</span>
              <span className="bi bi-arrow" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
          </article>
        </div>
      </section>

      <section className="band wrap">
        <div className="sechd">
          <h2 className="h-l rv">{hw.verdictHeading}</h2>
          <p className="lead rv" style={{ margin: 0, maxWidth: "440px" }}>
            {hw.verdictLead}
          </p>
        </div>
        <div className="cols">
          <div className="colc p rv">
            <span className="ic" aria-hidden="true">
              <CheckCircle size={26} weight="fill" />
            </span>
            <h3>{hw.passTitle}</h3>
            <p>{hw.passDesc}</p>
            <span className="do">{hw.passNext}</span>
          </div>
          <div className="colc r rv">
            <span className="ic" aria-hidden="true">
              <WarningCircle size={26} weight="fill" />
            </span>
            <h3>{hw.reviewTitle}</h3>
            <p>{hw.reviewDesc}</p>
            <span className="do">{hw.reviewNext}</span>
          </div>
          <div className="colc b rv">
            <span className="ic" aria-hidden="true">
              <XCircle size={26} weight="fill" />
            </span>
            <h3>{hw.blockTitle}</h3>
            <p>{hw.blockDesc}</p>
            <span className="do">{hw.blockNext}</span>
          </div>
        </div>
      </section>

      <section className="soft band">
        <div className="wrap">
          <div className="sechd">
            <h2 className="h-l rv">{hw.privacyHeading}</h2>
            <div className="carnav">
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
          </div>

          <div
            ref={pvCarRef}
            className="car"
            tabIndex={0}
            aria-label={hw.privacyHeading}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") scrollCarousel(1);
              if (e.key === "ArrowLeft") scrollCarousel(-1);
            }}
          >
            <div className="slide">
              <span className="num" aria-hidden="true">
                <Camera size={20} weight="regular" />
              </span>
              <h3>{hw.p1Title}</h3>
              <p>{hw.p1Body}</p>
            </div>
            <div className="slide dk">
              <span className="num" aria-hidden="true">
                <EyeSlash size={20} weight="regular" />
              </span>
              <h3>{hw.p2Title}</h3>
              <p>{hw.p2Body}</p>
            </div>
            <div className="slide">
              <span className="num" aria-hidden="true">
                <DeviceMobile size={20} weight="regular" />
              </span>
              <h3>{hw.p3Title}</h3>
              <p>{hw.p3Body}</p>
            </div>
            <div className="slide dk">
              <span className="num" aria-hidden="true">
                <LockSimple size={20} weight="regular" />
              </span>
              <h3>{hw.p4Title}</h3>
              <p>{hw.p4Body}</p>
            </div>
          </div>

          <Link
            className="btn btn-line btn-split rv"
            href="/privacy"
            style={{ marginTop: "6px" }}
          >
            <span>{hw.privacyCta}</span>
            <span className="bi bi-arrow" aria-hidden="true">
              <ArrowUpRight size={17} weight="regular" />
            </span>
          </Link>
        </div>
      </section>

      <section className="wrap band tight">
        <div className="cta rv">
          <b>{hw.closingTitle}</b>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Link className="btn btn-lime" href="/check">
              {hw.checkCta}
            </Link>
            <Link
              className="btn"
              style={{ background: "rgba(255,255,255,.1)", color: "#fff" }}
              href={signedIn ? "/watch" : "/signin"}
            >
              {hw.watchCta}
            </Link>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

export default HowItWorksPageClient;
