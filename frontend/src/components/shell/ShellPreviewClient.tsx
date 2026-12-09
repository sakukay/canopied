"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  BookmarkSimple,
  CheckCircle,
  Compass,
  Info,
  MapPin,
  MapTrifold,
  ShieldCheck,
  Sparkle,
  TreeEvergreen,
  Warning,
} from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import {
  Button,
  CheckboxCard,
  Chip,
  DesignOnlyBadge,
  DialogModal,
  Field,
  InputBox,
  Panel,
  SegmentedControl,
  SkeletonBlock,
  StaggerGroup,
  StaggerItem,
  Tile,
  usePanelSize,
  useToast,
} from "@/components/kit";
import { AppRail, type AppRailItem } from "@/components/shell/AppRail";
import {
  AssistantOrb,
  type AssistantOrbState,
} from "@/components/shell/AssistantOrb";
import { AssistantPanel } from "@/components/shell/AssistantPanel";
import { getRuleLabel } from "@/lib/humanLabels";

export function ShellPreviewClient() {
  const { lang } = useLanguage();
  const { showToast } = useToast();
  const { size, setSize } = usePanelSize("shell-preview");

  const [assistantOpen, setAssistantOpen] = useState(true);
  const [orbState, setOrbState] = useState<AssistantOrbState>("idle");
  const [segmentValue, setSegmentValue] = useState<"kit" | "tokens" | "labels">(
    "kit",
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(true);
  const [signedInMock, setSignedInMock] = useState(true);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.add("app");
    return () => {
      document.body.classList.remove("app");
    };
  }, []);

  const mainItems: AppRailItem[] = [
    {
      id: "check",
      label: "Plot Check",
      href: "/check",
      current: true,
      icon: <MapPin size={23} weight="regular" aria-hidden="true" />,
    },
    {
      id: "watch",
      label: "Forest Watch",
      href: "/watch",
      icon: <ShieldCheck size={23} weight="light" aria-hidden="true" />,
    },
  ];

  const lowerItems: AppRailItem[] = [
    {
      id: "saved",
      label: "Saved plots",
      badge: 2,
      icon: <BookmarkSimple size={23} weight="light" aria-hidden="true" />,
      onClick: () => showToast("Saved plots drawer opens in Slice 2", "info"),
    },
    {
      id: "how",
      label: "How it works",
      href: "/how-it-works",
      icon: <Info size={23} weight="light" aria-hidden="true" />,
    },
  ];

  return (
    <div className="stage">
      <div
        id="map"
        aria-label="Preview satellite map backdrop"
        style={{
          background:
            "radial-gradient(circle at 60% 45%, #2B4D36 0%, #193121 48%, #0E1F15 100%)",
        }}
      />
      <div className="map-shade" />

      <AppRail
        mainItems={mainItems}
        lowerItems={lowerItems}
        assistantState={orbState}
        onOpenAssistant={() => setAssistantOpen((prev) => !prev)}
        user={
          signedInMock
            ? {
                initials: "KP",
                name: "Kasun Perera",
                org: "Lanka Rubber Exports",
                email: "kasun@lankarubber.lk",
              }
            : null
        }
        onSignOut={() => {
          setSignedInMock(false);
          showToast("Signed out preview user", "info");
        }}
      />

      <Panel
        panelKey="shell-preview"
        size={size}
        onSizeChange={setSize}
        sizerEnabled
        tabLabel="Design kit"
        tabIcon={<Compass size={18} weight="light" aria-hidden="true" />}
        tabTop="16px"
        ariaLabel="Design kit preview panel"
        className="fixed left-[96px] top-[12px] bottom-[12px] z-20 flex w-[430px] flex-col overflow-hidden transition-[left,width,transform,opacity] duration-[260ms] [.rail-wide_&]:left-[268px] [&.wide]:w-[600px] [&.min]:pointer-events-none [&.min]:-translate-x-[calc(100%+120px)] [&.min]:opacity-0 max-[760px]:left-0 max-[760px]:right-0 max-[760px]:top-auto max-[760px]:bottom-0 max-[760px]:h-[54dvh] max-[760px]:w-full max-[760px]:rounded-b-none"
      >
        <div className="flex flex-col gap-3 border-b border-[var(--line)] px-[18px] pb-3 pt-4 pr-24 max-[760px]:pr-[18px]">
          <div className="flex items-center gap-2.5">
            <h1 className="h-m">Design Kit &amp; Shell</h1>
            <Chip variant="lime">{lang.toUpperCase()}</Chip>
          </div>
          <SegmentedControl
            ariaLabel="Preview sections"
            value={segmentValue}
            onChange={setSegmentValue}
            options={[
              { value: "kit", label: "Components" },
              { value: "tokens", label: "Fields & Orb" },
              { value: "labels", label: "Rule Labels" },
            ]}
          />
        </div>

        <div className="flex-1 overflow-auto p-[18px]">
          {segmentValue === "kit" ? (
            <StaggerGroup className="grid gap-4">
              <StaggerItem>
                <div className="grid grid-cols-2 gap-2">
                  <Tile
                    icon={<TreeEvergreen size={19} weight="light" />}
                    value={2.45}
                    decimals={2}
                    unit="ha"
                    label="Forest-free verified"
                  />
                  <Tile
                    icon={<ShieldCheck size={19} weight="light" />}
                    value={50}
                    unit="/ 50"
                    label="Benchmark accuracy"
                  />
                </div>
              </StaggerItem>

              <StaggerItem>
                <div className="flex flex-wrap gap-1.5">
                  <Chip variant="pass" dot="pass">
                    Forest-free
                  </Chip>
                  <Chip variant="review" dot="review">
                    Replanting review
                  </Chip>
                  <Chip variant="block" dot="block">
                    Inside reserve
                  </Chip>
                  <Chip variant="dark">Approved</Chip>
                  <DesignOnlyBadge />
                </div>
              </StaggerItem>

              <StaggerItem>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="lime"
                    split
                    splitIcon={
                      <ArrowRight size={17} weight="regular" aria-hidden="true" />
                    }
                    onClick={() => setAssistantOpen((prev) => !prev)}
                  >
                    {assistantOpen
                      ? `Close ${BRAND.assistantName}`
                      : `Open ${BRAND.assistantName}`}
                  </Button>
                  <Button variant="dark" onClick={() => setModalOpen(true)}>
                    Open modal
                  </Button>
                  <Button
                    variant="line"
                    onClick={() => showToast("Plot saved to phone", "check-circle")}
                  >
                    Show toast
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSignedInMock((prev) => !prev)}
                  >
                    Toggle user
                  </Button>
                </div>
              </StaggerItem>

              <StaggerItem>
                <div className="grid gap-2">
                  <span className="label">Loading skeleton</span>
                  <SkeletonBlock height="14px" width="60%" />
                  <SkeletonBlock height="36px" width="100%" />
                </div>
              </StaggerItem>
            </StaggerGroup>
          ) : null}

          {segmentValue === "tokens" ? (
            <div className="grid gap-3.5">
              <Field
                label="Village / GN Division"
                htmlFor="preview-gn"
                fillState="filled"
              >
                <InputBox
                  assistantFilled
                  ok
                  leading={<MapPin size={18} weight="light" />}
                >
                  <input
                    id="preview-gn"
                    defaultValue="Dodangoda West"
                    readOnly
                  />
                </InputBox>
              </Field>

              <Field
                label="Deed extent (A-R-P)"
                htmlFor="preview-arp"
                fillState="low"
              >
                <InputBox low leading={<MapTrifold size={18} weight="light" />}>
                  <input id="preview-arp" defaultValue="2A 1R 15P" readOnly />
                </InputBox>
              </Field>

              <Field
                label="Permit code"
                htmlFor="preview-permit"
                error="Check district code in permit"
              >
                <InputBox bad leading={<Warning size={18} weight="light" />}>
                  <input id="preview-permit" defaultValue="2023/1/RP/02/S" readOnly />
                </InputBox>
              </Field>

              <CheckboxCard
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
              >
                <span>
                  I confirm this plot was verified against the 2020 satellite
                  baseline.
                </span>
              </CheckboxCard>

              <div className="card-2 flex items-center justify-between gap-3 p-3.5">
                <div className="flex items-center gap-3">
                  <AssistantOrb size="sm" state={orbState} />
                  <div className="text-xs">
                    <b className="block">{BRAND.assistantName} orb state</b>
                    <span className="text-[var(--muted)]">{orbState}</span>
                  </div>
                </div>
                <div className="flex gap-1">
                  {(["idle", "thinking", "listening", "speaking"] as const).map(
                    (st) => (
                      <Button
                        key={st}
                        size="sm"
                        variant={orbState === st ? "dark" : "line"}
                        onClick={() => setOrbState(st)}
                      >
                        {st}
                      </Button>
                    ),
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {segmentValue === "labels" ? (
            <div className="grid gap-2">
              {[
                "CASE_1_WDPA_OVERLAP",
                "CASE_4_RP_REPLANTING_REVIEW",
                "CASE_7_PRE_CUTOFF_CLEAN",
                "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW",
              ].map((ruleId) => (
                <div
                  key={ruleId}
                  className="card flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                >
                  <span>{getRuleLabel(ruleId, lang)}</span>
                  <CheckCircle
                    size={17}
                    weight="fill"
                    color="var(--pass)"
                    aria-hidden="true"
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </Panel>

      <AssistantPanel
        open={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        activeTab="check"
        userName="Kasun"
        question="How can I help with your plot?"
        hint="Ask a question, speak in Sinhala, Tamil or English, or attach a deed photo."
        suggestions={[
          {
            label: "When do I need a polygon instead of 1 GPS point?",
            query: "When do I need a polygon instead of 1 GPS point?",
            icon: <MapTrifold size={20} weight="light" />,
          },
          {
            label: "What papers work for family land?",
            query: "What papers work for family land?",
            icon: <Sparkle size={20} weight="light" />,
          },
        ]}
        onOrbStateChange={setOrbState}
      />

      <DialogModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Dialog Modal Preview"
        subtitle="Uses exact prototype .modal and .panel tokens."
        actions={
          <>
            <Button variant="line" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="dark"
              onClick={() => {
                setModalOpen(false);
                showToast("Confirmed action", "check-circle");
              }}
            >
              Confirm
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--ink-2)]">
          All confirmation dialogs, group creation modals, and workspace reset
          prompts use this shared dialog primitive.
        </p>
      </DialogModal>
    </div>
  );
}
