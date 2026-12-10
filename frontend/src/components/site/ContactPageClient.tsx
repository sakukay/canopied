"use client";

import { Buildings, EnvelopeSimple, Plant } from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { SiteShell } from "@/components/site/SiteShell";
import { BRAND } from "@/config/brand";

export function ContactPageClient() {
  const { messages } = useLanguage();
  const c = messages.contact;
  const mailtoHref = `mailto:${BRAND.contactEmail}`;

  return (
    <SiteShell page="contact" mainClassName="site-contact wrap">
      <section className="ch">
        <span className="eyebrow-pill rv">
          <EnvelopeSimple size={15} weight="fill" aria-hidden="true" />
          <span>{c.eyebrow}</span>
        </span>
        <h1
          className="h-xl rv"
          style={{ fontSize: "clamp(34px,5vw,64px)", maxWidth: "820px" }}
        >
          {c.title}
        </h1>
        <p className="lead rv" style={{ margin: 0, maxWidth: "560px" }}>
          {c.lead}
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
          <h2>{c.card1Title}</h2>
          <p>{c.card1Body}</p>
          <ul>
            <li>{c.card1B1}</li>
            <li>{c.card1B2}</li>
          </ul>
        </article>

        <article className="d rv">
          <Buildings
            size={34}
            weight="light"
            style={{ color: "var(--lime)" }}
            aria-hidden="true"
          />
          <h2>{c.card2Title}</h2>
          <p>{c.card2Body}</p>
          <ul>
            <li>{c.card2B1}</li>
            <li>{c.card2B2}</li>
          </ul>
        </article>
      </section>

      <div className="mail rv">
        <a className="btn btn-lime btn-split btn-lg" href={mailtoHref}>
          <span>{c.emailCta}</span>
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
