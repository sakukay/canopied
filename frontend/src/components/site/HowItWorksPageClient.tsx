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
import { StaggerGroup, StaggerItem } from "@/components/kit/MotionPrimitives";
import { SegmentedControl } from "@/components/kit/SegmentedControl";
import { SiteShell } from "@/components/site/SiteShell";
import { subscribeAuthState } from "@/lib/firebaseAuth";

type WatchStageTab = "a" | "b" | "c";

const WATCH_STAGE_STEPS: Record<
  WatchStageTab,
  readonly { title: string; desc: string }[]
> = {
  a: [
    {
      title: "Upload plots",
      desc: "Add a GeoJSON or CSV file, or try a sample group.",
    },
    {
      title: "Every plot is checked",
      desc: "Against 2020 forest maps, satellite images from today and protected forests.",
    },
  ],
  b: [
    {
      title: "See flags on the map",
      desc: "Plots inside protected forests or needing review are marked in red or amber.",
    },
    {
      title: "Confirm replanting",
      desc: "Add a field photo if you have one, then confirm normal replanting so the farmer keeps selling.",
    },
  ],
  c: [
    {
      title: "Check rubber amounts",
      desc: "Make sure the shipment matches what the land can grow in a year.",
    },
    {
      title: "Sign off and download",
      desc: "Tick the officer statements, sign, and download the EU file and audit record.",
    },
  ],
};

export function HowItWorksPageClient() {
  const [stageTab, setStageTab] = useState<WatchStageTab>("a");
  const [signedIn, setSignedIn] = useState(false);
  const pvCarRef = useRef<HTMLDivElement | null>(null);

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
            <span>How it works</span>
          </span>
          <h1 className="h-xl rv" style={{ fontSize: "clamp(34px,4.6vw,60px)" }}>
            From a rubber plot to an EU-ready file.
          </h1>
          <p className="lead rv" style={{ margin: 0 }}>
            Farmers check one plot on their phone. Exporters check whole groups before they ship.
            Both use the same forest maps and the same fixed rules.
          </p>
          <div className="rv" style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <Link className="btn btn-lime btn-split" href="/check">
              <span>Check my land</span>
              <span className="bi" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
            <Link className="btn btn-line" href="/accuracy">
              How accurate is it?
            </Link>
          </div>
        </div>

        <div
          className="img rv"
          role="img"
          aria-label="Rubber smallholding in Sri Lanka"
          style={{ backgroundImage: "url(/img/rubber-walk.jpg)" }}
        >
          <span
            className="chip chipf"
            style={{ background: "rgba(255,255,255,.9)" }}
          >
            <MapPin size={15} weight="light" aria-hidden="true" />
            <span>Rubber smallholding, Sri Lanka</span>
          </span>
        </div>
      </section>

      <section className="band wrap">
        <p className="statement rv">
          We compare your land with{" "}
          <span
            className="inl-img"
            style={{ backgroundImage: "url(/img/sat-clean-2020.jpg)" }}
            aria-hidden="true"
          />{" "}
          <b>forest maps from 2020</b> and{" "}
          <span
            className="inl-img"
            style={{ backgroundImage: "url(/img/sat-clean-today.jpg)" }}
            aria-hidden="true"
          />{" "}
          <b>satellite images from today</b>, and check how close it is to protected forests.
        </p>
      </section>

      <section className="wrap">
        <div className="aud">
          <article className="ac l rv">
            <span className="small">For farmers, collectors and field officers</span>
            <h2>Plot Check, in three steps</h2>
            <div className="stepl">
              <div className="si">
                <span className="n">1</span>
                <div>
                  <b>Mark your land</b>
                  <span>
                    Use your location, draw the corners on the map, or upload a map file.
                  </span>
                </div>
              </div>
              <div className="si">
                <span className="n">2</span>
                <div>
                  <b>Add your land papers</b>
                  <span>
                    Snap your deed or permit and {BRAND.assistantName} fills the details for you to
                    check. No deed? Choose family land.
                  </span>
                </div>
              </div>
              <div className="si">
                <span className="n">3</span>
                <div>
                  <b>Get your result</b>
                  <span>
                    See the result with satellite images, download your land report, and share what
                    to do next on WhatsApp.
                  </span>
                </div>
              </div>
            </div>
            <Link
              className="btn btn-lime btn-split"
              style={{ justifySelf: "start" }}
              href="/check"
            >
              <span>Check my land</span>
              <span className="bi" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
          </article>

          <article className="ac d rv">
            <span className="small">For exporters, auditors, government officers and NGOs</span>
            <h2>Forest Watch, from plots to sign-off</h2>
            <div style={{ justifySelf: "start" }}>
              <SegmentedControl
                tone="dark"
                ariaLabel="Forest Watch workflow stages"
                value={stageTab}
                onChange={setStageTab}
                options={[
                  { value: "a", label: "Check" },
                  { value: "b", label: "Review" },
                  { value: "c", label: "Sign off" },
                ]}
              />
            </div>
            <StaggerGroup key={stageTab} staggerMs={70} className="stepl">
              {WATCH_STAGE_STEPS[stageTab].map((step, idx) => (
                <StaggerItem key={step.title} risePx={8}>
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
              <span>Open Forest Watch</span>
              <span className="bi" aria-hidden="true">
                <ArrowUpRight size={17} weight="regular" />
              </span>
            </Link>
          </article>
        </div>
      </section>

      <section className="band wrap">
        <div className="sechd">
          <h2 className="h-l rv">What the result means</h2>
          <p className="lead rv" style={{ margin: 0, maxWidth: "440px" }}>
            Every result comes with a colour, an icon and words, so it&apos;s clear even in bright
            sun.
          </p>
        </div>
        <div className="cols">
          <div className="colc p rv">
            <span className="ic" aria-hidden="true">
              <CheckCircle size={26} weight="fill" />
            </span>
            <h3>Forest-free. Ready to keep selling.</h3>
            <p>
              No forest was cleared on the land after 2020, and it is outside protected forests.
            </p>
            <span className="do">Next: share your land report with your buyer.</span>
          </div>
          <div className="colc r rv">
            <span className="ic" aria-hidden="true">
              <WarningCircle size={26} weight="fill" />
            </span>
            <h3>Needs a quick review</h3>
            <p>
              Usually normal replanting: old rubber trees cut and new ones planted. A person checks
              and confirms it.
            </p>
            <span className="do">Next: your buyer confirms the replanting.</span>
          </div>
          <div className="colc b rv">
            <span className="ic" aria-hidden="true">
              <XCircle size={26} weight="fill" />
            </span>
            <h3>Not ready yet</h3>
            <p>
              The land is inside a protected forest, or forest was cleared after 2020. Rubber from
              it can&apos;t go to the EU.
            </p>
            <span className="do">Next: see what to fix, or remove the plot from the shipment.</span>
          </div>
        </div>
      </section>

      <section className="soft band">
        <div className="wrap">
          <div className="sechd">
            <h2 className="h-l rv">What happens to your information</h2>
            <div className="carnav">
              <button
                type="button"
                className="icon-btn"
                aria-label="Previous"
                onClick={() => scrollCarousel(-1)}
              >
                <ArrowLeft size={20} weight="light" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Next"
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
            aria-label="Privacy safeguards"
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") scrollCarousel(1);
              if (e.key === "ArrowLeft") scrollCarousel(-1);
            }}
          >
            <div className="slide">
              <span className="num" aria-hidden="true">
                <Camera size={20} weight="regular" />
              </span>
              <h3>Deed photos are read, then deleted</h3>
              <p>Your photo is read in memory and removed straight away. It is never stored.</p>
            </div>
            <div className="slide dk">
              <span className="num" aria-hidden="true">
                <EyeSlash size={20} weight="regular" />
              </span>
              <h3>ID and phone numbers are hidden</h3>
              <p>NIC and phone numbers are masked before anything is shown or recorded.</p>
            </div>
            <div className="slide">
              <span className="num" aria-hidden="true">
                <DeviceMobile size={20} weight="regular" />
              </span>
              <h3>Saved plots stay on your phone</h3>
              <p>
                Plot Check stores nothing on our servers. Saved plots delete themselves after 24
                hours.
              </p>
            </div>
            <div className="slide dk">
              <span className="num" aria-hidden="true">
                <LockSimple size={20} weight="regular" />
              </span>
              <h3>Each company&apos;s data is separate</h3>
              <p>Every organisation in Forest Watch has its own private workspace.</p>
            </div>
          </div>

          <Link
            className="btn btn-line btn-split rv"
            href="/privacy"
            style={{ marginTop: "6px" }}
          >
            <span>Read the privacy notice</span>
            <span className="bi" aria-hidden="true">
              <ArrowUpRight size={17} weight="regular" />
            </span>
          </Link>
        </div>
      </section>

      <section className="wrap band tight">
        <div className="cta rv">
          <b>Ready to check your first plot?</b>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Link className="btn btn-lime" href="/check">
              Check my land
            </Link>
            <Link
              className="btn"
              style={{ background: "rgba(255,255,255,.1)", color: "#fff" }}
              href={signedIn ? "/watch" : "/signin"}
            >
              Open Forest Watch
            </Link>
          </div>
        </div>
      </section>
    </SiteShell>
  );
}

export default HowItWorksPageClient;
