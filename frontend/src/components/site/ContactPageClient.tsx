"use client";

import { Buildings, EnvelopeSimple, Plant } from "@phosphor-icons/react";
import { SiteShell } from "@/components/site/SiteShell";
import { BRAND } from "@/config/brand";

export function ContactPageClient() {
  const mailtoHref = `mailto:${BRAND.contactEmail}`;

  return (
    <SiteShell page="contact" mainClassName="site-contact wrap">
      <section className="ch">
        <span className="eyebrow-pill rv">
          <EnvelopeSimple size={15} weight="fill" aria-hidden="true" />
          <span>Contact us</span>
        </span>
        <h1
          className="h-xl rv"
          style={{ fontSize: "clamp(34px,5vw,64px)", maxWidth: "820px" }}
        >
          Questions about your plot or your supply chain?
        </h1>
        <p className="lead rv" style={{ margin: 0, maxWidth: "560px" }}>
          Write to us in English, Sinhala or Tamil. Tell us who you are, so the right person
          replies.
        </p>
      </section>

      <section className="cc">
        <article className="l rv">
          <Plant
            size={34}
            weight="light"
            style={{ color: "var(--ink)" }}
            aria-hidden="true"
          />
          <h2>Farmers and collectors</h2>
          <p>Help with checking a plot, your result, or what to fix.</p>
          <ul>
            <li>Your village and district</li>
            <li>The result you got, if any</li>
          </ul>
        </article>

        <article className="d rv">
          <Buildings
            size={34}
            weight="light"
            style={{ color: "var(--lime)" }}
            aria-hidden="true"
          />
          <h2>Exporters, officers and NGOs</h2>
          <p>Questions about Forest Watch, groups, volume checks, forest alerts or the EU file.</p>
          <ul>
            <li>Your organisation&apos;s name</li>
            <li>What you&apos;d like to check</li>
          </ul>
        </article>
      </section>

      <div className="mail rv">
        <a className="btn btn-lime btn-split btn-lg" href={mailtoHref}>
          <span>Email us</span>
          <span className="bi" aria-hidden="true">
            <EnvelopeSimple size={17} weight="regular" />
          </span>
        </a>
        <a className="small underline-offset-4 hover:underline" href={mailtoHref}>
          {BRAND.contactEmail}
        </a>
      </div>
    </SiteShell>
  );
}

export default ContactPageClient;
