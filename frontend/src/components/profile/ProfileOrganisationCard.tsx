"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  Briefcase,
  Buildings,
  Check,
  EnvelopeSimple,
  Key,
  LockSimple,
  MapPinArea,
  SignIn,
  SignOut,
  Stack,
  WarningCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useToast } from "@/components/kit/ToastProvider";
import {
  ApiError,
  type WorkspaceOrgType,
  type WorkspaceProfile,
  type WorkspaceProfileSummary,
  updateWorkspaceProfile,
} from "@/lib/api";
import { formatFirebaseAuthError, sendPasswordReset } from "@/lib/firebaseAuth";
import { interpolate } from "@/lib/i18n";

export interface ProfileOrganisationCardProps {
  idToken: string | null;
  email: string | null;
  displayName?: string | null;
  workspace: WorkspaceProfile | null;
  summary: WorkspaceProfileSummary | null;
  onProfileUpdated?: (
    workspace: WorkspaceProfile,
    summary: WorkspaceProfileSummary,
  ) => void;
  onSignOut?: () => Promise<void> | void;
  compact?: boolean;
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "WS";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function ProfileOrganisationCard({
  idToken,
  email,
  displayName,
  workspace,
  summary,
  onProfileUpdated,
  onSignOut,
  compact = false,
}: ProfileOrganisationCardProps) {
  const { messages } = useLanguage();
  const { showToast } = useToast();
  const pm = messages.profile;
  const sm = messages.signin;

  const initialName = workspace?.org_name || displayName || "Workspace";
  const initialType: WorkspaceOrgType = workspace?.org_type || "exporter";

  const [orgName, setOrgName] = useState(initialName);
  const [orgType, setOrgType] = useState<WorkspaceOrgType>(initialType);
  const [saving, setSaving] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setOrgName(workspace?.org_name || displayName || "Workspace");
    setOrgType(workspace?.org_type || "exporter");
  }, [workspace?.org_name, workspace?.org_type, displayName]);

  const orgTypeLabelMap: Record<WorkspaceOrgType, string> = {
    exporter: sm.orgTypeExporter,
    auditor: sm.orgTypeAuditor,
    ngo: sm.orgTypeNgo,
    government: sm.orgTypeGov,
  };

  const dirty =
    orgName.trim() !== (workspace?.org_name || initialName).trim() ||
    orgType !== initialType;

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setErrorMsg(null);
    const trimmed = orgName.trim();
    if (!trimmed) {
      setErrorMsg("Organisation name cannot be blank.");
      return;
    }
    if (!idToken) {
      setErrorMsg("Sign in again to update your organisation profile.");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateWorkspaceProfile(idToken, {
        org_name: trimmed,
        org_type: orgType,
      });
      onProfileUpdated?.(updated.workspace, updated.summary);
      showToast(pm.savedToast, "check-circle");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Could not save profile changes.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSendPasswordReset() {
    if (!email) return;
    setErrorMsg(null);
    setResetSuccessMsg(null);
    setResetSending(true);
    try {
      await sendPasswordReset(email);
      const sentText = interpolate(pm.resetPasswordSent, { email });
      setResetSuccessMsg(sentText);
      showToast(sentText, "check-circle");
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setResetSending(false);
    }
  }

  const effectiveName = orgName.trim() || initialName;
  const initials = getInitials(effectiveName);
  const currentYear = summary?.ledger_year ?? new Date().getUTCFullYear();

  return (
    <div className="grid gap-5">
      <div className="card-2 flex flex-wrap items-center gap-3.5 rounded-[18px] p-4">
        <span
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--forest)] text-[15px] font-semibold text-[var(--lime)]"
          aria-hidden="true"
        >
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <b className="truncate text-[16px] font-semibold text-[var(--ink)]">
              {effectiveName}
            </b>
            <span className="chip">{orgTypeLabelMap[orgType]}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
            <EnvelopeSimple size={14} weight="light" aria-hidden="true" />
            <span className="truncate">{email || "Signed-in account"}</span>
          </div>
        </div>
      </div>

      {summary ? (
        <div className="grid gap-2">
          <span className="label">{pm.summaryHeading}</span>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="tile">
              <span className="ti">
                <Stack size={18} weight="light" aria-hidden="true" />
              </span>
              <span className="tv">{summary.active_groups}</span>
              <span className="tl">{pm.activeGroupsLabel}</span>
            </div>
            <div className="tile">
              <span className="ti">
                <LockSimple size={18} weight="light" aria-hidden="true" />
              </span>
              <span className="tv">{summary.approved_groups}</span>
              <span className="tl">{pm.approvedGroupsLabel}</span>
            </div>
            <div className="tile">
              <span className="ti">
                <Buildings size={18} weight="light" aria-hidden="true" />
              </span>
              <span className="tv">
                {Math.round(summary.ledger_total_approved_dry_kg).toLocaleString("en-US")}
                <small>kg</small>
              </span>
              <span className="tl">
                {interpolate(pm.ledgerHeading, { year: currentYear })} ({summary.ledger_plot_count} {pm.ledgerPlotsSuffix})
              </span>
            </div>
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSave(e)} className="grid gap-4">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div className="field">
            <span className="label">{pm.orgNameLabel}</span>
            <label className="input">
              <Buildings size={18} weight="light" className="adorn" aria-hidden="true" />
              <input
                value={orgName}
                maxLength={120}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder={pm.orgNamePlaceholder}
                aria-label={pm.orgNameLabel}
              />
            </label>
          </div>

          <div className="field">
            <span className="label">{pm.orgTypeLabel}</span>
            <label className="input">
              <Briefcase size={18} weight="light" className="adorn" aria-hidden="true" />
              <select
                value={orgType}
                onChange={(e) => setOrgType(e.target.value as WorkspaceOrgType)}
                aria-label={pm.orgTypeLabel}
              >
                <option value="exporter">{sm.orgTypeExporter}</option>
                <option value="auditor">{sm.orgTypeAuditor}</option>
                <option value="ngo">{sm.orgTypeNgo}</option>
                <option value="government">{sm.orgTypeGov}</option>
              </select>
            </label>
          </div>
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[14px] bg-[var(--block-bg)] p-3 text-xs text-[var(--block)]"
          >
            <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        ) : null}

        {resetSuccessMsg ? (
          <div className="flex items-start gap-2 rounded-[14px] bg-[var(--pass-bg)] p-3 text-xs font-medium text-[var(--pass)]">
            <Check size={16} weight="bold" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{resetSuccessMsg}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="submit"
            className="btn btn-lime"
            disabled={saving || !orgName.trim() || !dirty}
          >
            {saving ? pm.savingBtn : pm.saveBtn}
          </button>
          {!compact ? (
            <Link href="/watch" className="btn btn-line">
              <MapPinArea size={17} weight="light" aria-hidden="true" />
              <span>{pm.openWatchBtn}</span>
            </Link>
          ) : null}
        </div>
      </form>

      <div className="divider" />

      <div className="grid gap-2.5">
        <span className="label">{pm.securityHeading}</span>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            className="btn btn-line btn-sm"
            disabled={!email || resetSending}
            onClick={() => void handleSendPasswordReset()}
          >
            <Key size={16} weight="light" aria-hidden="true" />
            <span>{resetSending ? pm.resetPasswordSending : pm.resetPasswordBtn}</span>
          </button>

          {onSignOut ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => void onSignOut()}
            >
              <SignOut size={16} weight="light" aria-hidden="true" />
              <span>{pm.signOutBtn}</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ProfileSignedOutCard() {
  const { messages } = useLanguage();
  const pm = messages.profile;

  return (
    <div className="panel grid gap-4 p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--forest-3)]">
          <Buildings size={22} weight="light" aria-hidden="true" />
        </span>
        <div>
          <h2 className="m-0 text-[20px] font-semibold tracking-[-0.02em]">
            {pm.signInRequiredTitle}
          </h2>
          <p className="mt-1 mb-0 text-[14.5px] leading-[1.6] text-[var(--muted)]">
            {pm.signInRequiredBody}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <Link href="/signin" className="btn btn-lime">
          <SignIn size={17} weight="light" aria-hidden="true" />
          <span>{messages.site.header.signIn}</span>
        </Link>
        <Link href="/check" className="btn btn-line">
          <MapPinArea size={17} weight="light" aria-hidden="true" />
          <span>{pm.openCheckBtn}</span>
        </Link>
      </div>
    </div>
  );
}

export default ProfileOrganisationCard;
