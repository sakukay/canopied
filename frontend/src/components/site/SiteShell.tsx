"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader, type SitePageId } from "@/components/site/SiteHeader";

interface SiteShellProps {
  page: SitePageId;
  mainClassName?: string;
  children: ReactNode;
}

export function SiteShell({
  page,
  mainClassName = "",
  children,
}: SiteShellProps) {
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.add("site");
    return () => {
      document.body.classList.remove("site");
    };
  }, []);

  useEffect(() => {
    const root = mainRef.current;
    if (!root || typeof window === "undefined") return;

    const nodes = Array.from(root.querySelectorAll<HTMLElement>(".rv"));
    if (nodes.length === 0) return;

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    if (reduced || typeof IntersectionObserver === "undefined") {
      nodes.forEach((el) => el.classList.add("in"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 },
    );

    for (const el of nodes) {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.92) {
        el.classList.add("in");
      } else {
        observer.observe(el);
      }
    }

    return () => observer.disconnect();
  }, [page]);

  return (
    <>
      <SiteHeader activePage={page} />
      <main ref={mainRef} className={mainClassName || undefined}>
        {children}
      </main>
      <SiteFooter />
    </>
  );
}

export default SiteShell;
