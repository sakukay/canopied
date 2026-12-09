"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  LockSimple,
  ShieldCheck,
  SignIn,
  TreeEvergreen,
  UserPlus,
} from "@phosphor-icons/react";
import { LogoMark } from "@/components/kit/LogoMark";
import { BRAND } from "@/config/brand";
import type { WorkspaceOrgType } from "@/lib/api";
import {
  createAccountWithEmail,
  formatFirebaseAuthError,
  isFirebaseConfigured,
  signInWithEmail,
  signInWithGoogle,
} from "@/lib/firebaseAuth";

type AuthMode = "signin" | "register";

export interface WatchAuthGateProps {
  onBeforeRegister?: (profile: {
    org_name?: string;
    org_type?: WorkspaceOrgType;
  } | null) => void;
  onAuthenticated?: (profile?: {
    org_name?: string;
    org_type?: WorkspaceOrgType;
  }) => void;
}

export default function WatchAuthGate({ onBeforeRegister, onAuthenticated }: WatchAuthGateProps) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState<WorkspaceOrgType>("exporter");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const firebaseReady = isFirebaseConfigured();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!email.trim() || !password) {
      setErrorMsg("Please enter both your work email and password.");
      return;
    }

    if (mode === "register") {
      if (password.length < 6) {
        setErrorMsg("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg("Passwords do not match. Please check and try again.");
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === "signin") {
        onBeforeRegister?.(null);
        await signInWithEmail(email, password);
        onAuthenticated?.();
      } else {
        const regProfile = {
          org_name: orgName.trim() || "Workspace",
          org_type: orgType,
        };
        onBeforeRegister?.(regProfile);
        await createAccountWithEmail(email, password);
        onAuthenticated?.(regProfile);
      }
    } catch (err) {
      onBeforeRegister?.(null);
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleAuth() {
    setErrorMsg(null);
    onBeforeRegister?.(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
      onAuthenticated?.();
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <Link href="/" className="inline-flex items-center gap-2.5 text-[17px] font-bold tracking-tight text-[var(--ink)] no-underline">
          <LogoMark />
          <span>{BRAND.appName}</span>
        </Link>
        <Link href="/check" className="btn btn-line btn-sm">
          <span>Plot Check</span>
        </Link>
      </div>
      <div className="grid gap-6 md:grid-cols-12">
        <section className="flex flex-col justify-between gap-5 rounded-[8px] border border-border bg-surface p-6 md:col-span-5">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-brand-soft text-brand">
                <TreeEvergreen size={20} weight="light" aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-brand">{BRAND.appName}</p>
                <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink-primary">
                  Forest Watch
                </h1>
              </div>
            </div>

            <p className="text-sm leading-6 text-ink-secondary">
              Sign in to screen supplier plots against 2020 forests and Sri Lankan protected
              reserves, track annual rubber volume limits, and sign off EU TRACES exports.
            </p>

            <ul className="flex flex-col gap-2.5 text-xs leading-5 text-ink-secondary">
              <li className="flex items-start gap-2">
                <LockSimple size={16} weight="light" className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                <span>
                  Every organization receives an isolated tenant workspace protected by server JWT
                  verification and Firestore security rules.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck size={16} weight="light" className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                <span>
                  Deed and field photos are processed strictly in RAM with automatic Sri Lankan NIC
                  and phone masking under PDPA 2022.
                </span>
              </li>
            </ul>
          </div>

          <div className="rounded-[6px] border border-border bg-surface-subtle p-4">
            <p className="text-xs font-medium text-ink-primary">
              Checking a single farm plot?
            </p>
            <p className="mt-1 text-xs leading-[18px] text-ink-secondary">
              Farmers and field officers do not need an account on Forest-Safe Plot Check.
            </p>
            <Link
              href="/check"
              className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-brand hover:underline"
            >
              <span>Open Forest-Safe Plot Check</span>
              <ArrowRight size={14} weight="regular" aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          aria-label="Account authentication"
          className="flex flex-col gap-5 rounded-[8px] border border-border bg-surface p-6 md:col-span-7"
        >
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-2 rounded-[6px] border border-border bg-surface-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signin"}
              onClick={() => {
                setMode("signin");
                setErrorMsg(null);
              }}
              className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] px-3 text-sm font-medium transition-colors ${
                mode === "signin"
                  ? "bg-surface text-ink-primary shadow-xs border border-border"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <SignIn size={16} weight="light" className="text-brand" aria-hidden="true" />
              <span>Sign in</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => {
                setMode("register");
                setErrorMsg(null);
              }}
              className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] px-3 text-sm font-medium transition-colors ${
                mode === "register"
                  ? "bg-surface text-ink-primary shadow-xs border border-border"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <UserPlus size={16} weight="light" className="text-brand" aria-hidden="true" />
              <span>Create account</span>
            </button>
          </div>

          {!firebaseReady && (
            <div
              role="status"
              className="rounded-[6px] border border-review-border bg-review-bg p-3 text-xs leading-[18px] text-review-ink"
            >
              Firebase web authentication keys are not configured in this local build. Add{" "}
              <code className="font-mono">NEXT_PUBLIC_FIREBASE_*</code> in{" "}
              <code className="font-mono">.env</code> to enable live sign-in.
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
            {mode === "register" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ink-secondary">
                    Organization name
                  </span>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g. Kalutara Exports"
                    className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ink-secondary">
                    Organization role
                  </span>
                  <select
                    value={orgType}
                    onChange={(e) => setOrgType(e.target.value as WorkspaceOrgType)}
                    className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                  >
                    <option value="exporter">Rubber exporter / factory</option>
                    <option value="auditor">Compliance auditor</option>
                    <option value="ngo">Forest watchdog / NGO</option>
                    <option value="government">Public agency</option>
                  </select>
                </label>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ink-secondary">Work email</span>
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="compliance@exporter.lk"
                className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ink-secondary">Password</span>
              <input
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "signin" ? "Enter your password" : "Minimum 6 characters"}
                className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
              />
            </label>

            {mode === "register" && (
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-ink-secondary">
                  Confirm password
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="min-h-[48px] rounded-[6px] border border-border bg-surface px-3 text-[15px] text-ink-primary focus:border-border-strong focus:outline-none sm:text-sm"
                />
              </label>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-[6px] border border-block-border bg-block-bg p-3 text-xs leading-[18px] text-block-ink"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {mode === "signin" ? (
                <>
                  <SignIn size={16} weight="light" aria-hidden="true" />
                  <span>{submitting ? "Signing in..." : "Sign in"}</span>
                </>
              ) : (
                <>
                  <UserPlus size={16} weight="light" aria-hidden="true" />
                  <span>
                    {submitting ? "Creating workspace..." : "Create isolated workspace"}
                  </span>
                </>
              )}
            </button>

            <div className="relative my-1 flex items-center justify-center">
              <span className="h-px w-full bg-border" />
              <span className="bg-surface px-3 text-xs text-ink-muted">or</span>
              <span className="h-px w-full bg-border" />
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleAuth}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[6px] border border-border-strong bg-surface px-4 text-sm font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-60"
            >
              <span>Continue with Google</span>
            </button>
            <p className="text-center text-xs leading-[18px] text-ink-muted">
              Signs in or creates a new isolated workspace automatically.
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
