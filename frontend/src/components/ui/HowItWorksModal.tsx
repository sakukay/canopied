"use client";

import { BookOpen, Database, Lock, Scale, ShieldCheck } from "lucide-react";
import { BRAND } from "@/config/brand";
import Modal from "@/components/ui/Modal";

interface HowItWorksModalProps {
  open: boolean;
  onClose: () => void;
}

export default function HowItWorksModal({ open, onClose }: HowItWorksModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="How it works & accuracy"
      subtitle={`Active Rule-Pack: EUDR_SL_RUBBER_2026 | ${BRAND.appName} Phase 1 MVP`}
    >
      <div className="flex flex-col gap-5 text-sm leading-6 text-ink-secondary">
        <section className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface-subtle p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Scale className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>1. Deterministic rules first, AI only explains</span>
          </div>
          <p>
            Every boundary check, A-R-P deed conversion, Sri Lanka GN lookup (14,043 HDX ADM4
            polygons), protected forest distance check (WDPA Sri Lanka reserves), RRISL 3-zone
            rubber yield check (1,500 / 2,500 kg/ha/yr), and 8-case compliance verdict runs in
            deterministic Python code. {BRAND.assistantName} reads documents in RAM, cites EU
            User Guide v3.0 rules, and explains Python outcomes in Sinhala, Tamil, or English, but
            never computes math, invents GPS coordinates, softens a RED or AMBER flag, or signs
            off an export.
          </p>
        </section>

        <section className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>2. Satellite baseline &amp; 50-plot benchmark</span>
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs leading-[18px]">
            <li>
              Cutoff baseline: JRC Global Forest Cover 2020 (31 December 2020) combined with
              post-2020 tree cover loss and RADD alerts via Google Earth Engine.
            </li>
            <li>
              Cloud protection: 6-month cloud-masked Sentinel-2 median composites (2020 vs. recent)
              prevent wet-zone monsoon cloud blanks and fail closed on timeouts.
            </li>
            <li>
              Live 50-plot Sri Lankan benchmark accuracy metrics (Precision, Recall, 0% Math Errors,
              0% PII Leakage, 100% Cross-Tenant Isolation) will appear here directly from
              GET /api/v1/system/benchmark once the benchmark suite ships in Milestone #12.
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Lock className="h-4 w-4 text-atlas" aria-hidden="true" />
            <span>3. Privacy &amp; Data Processors Notice (Sri Lanka PDPA, Act No. 9 of 2022)</span>
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-xs leading-[18px]">
            <li>
              Data minimization &amp; RAM-only photos: Uploaded deed, permit, and canopy photos are
              processed strictly in server RAM (io.BytesIO) and discarded immediately in a finally
              block. Zero raw images are saved on disk, Firestore, or logs.
            </li>
            <li>
              NIC &amp; phone masking: 9-digit and 12-digit Sri Lankan NICs and mobile numbers are
              masked before responses or logs leave the API boundary.
            </li>
            <li>
              Tab 1 (/check) stores nothing on the server. Offline phone drafts stay in browser
              IndexedDB with a 24-hour auto-expiry, auto-purge on sync, and 1-tap phone delete.
            </li>
            <li>
              Tab 2 (/watch) stores only masked plot metadata inside the authenticated
              organization workspace in Cloud Firestore. Signed APPROVED exports are immutable for
              EUDR Article 12 5-year retention.
            </li>
            <li>
              External processors: Firebase Authentication &amp; Cloud Firestore (tenant state),
              Google Gemini Paid API tier (zero model training on prompts/images), Google Earth
              Engine (satellite tiles &amp; stats), and Esri World Imagery (reference map tiles).
            </li>
          </ul>
        </section>

        <section className="flex flex-col gap-2 rounded-[8px] border border-border bg-surface-subtle p-4">
          <div className="flex items-center gap-2 font-semibold text-ink-primary">
            <Database className="h-4 w-4 text-brand" aria-hidden="true" />
            <span>4. Phase 2 &amp; Phase 3 Roadmap Rule-Packs</span>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-[6px] border border-pass-border bg-pass-bg px-2.5 py-1 font-medium text-pass-ink">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Phase 1 Active: EUDR_SL_RUBBER_2026</span>
            </span>
            <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 text-ink-secondary">
              Phase 2: Timber, Coffee, Cocoa &amp; Commercial Imagery Adapter
            </span>
            <span className="rounded-[6px] border border-border bg-surface px-2.5 py-1 text-ink-secondary">
              Phase 3: Direct RDD Registry Verification API
            </span>
          </div>
        </section>
      </div>
    </Modal>
  );
}
