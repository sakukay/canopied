"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Briefcase,
  Buildings,
  CheckCircle,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  LockSimple,
  MapPinArea,
  WarningCircle,
} from "@phosphor-icons/react";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { LogoMark } from "@/components/kit/LogoMark";
import { StaggerGroup, StaggerItem } from "@/components/kit/MotionPrimitives";
import { SegmentedControl } from "@/components/kit/SegmentedControl";
import { StatusBanner } from "@/components/kit/StatusBanner";
import { useToast } from "@/components/kit/ToastProvider";
import { BRAND } from "@/config/brand";
import { bootstrapWorkspace, type WorkspaceOrgType } from "@/lib/api";
import {
  createAccountWithEmail,
  formatFirebaseAuthError,
  getCurrentIdToken,
  isFirebaseConfigured,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  subscribeAuthState,
} from "@/lib/firebaseAuth";
import { interpolate } from "@/lib/i18n";

type AuthMode = "signin" | "register";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

export interface WatchAuthGateProps {
  onBeforeRegister?: (profile: {
    org_name?: string;
    org_type?: WorkspaceOrgType;
  } | null) => void;
  onAuthenticated?: (profile?: {
    org_name?: string;
    org_type?: WorkspaceOrgType;
  }) => void;
  redirectTo?: string;
}

export default function WatchAuthGate({
  onBeforeRegister,
  onAuthenticated,
  redirectTo,
}: WatchAuthGateProps) {
  const router = useRouter();
  const { messages } = useLanguage();
  const { showToast } = useToast();
  const m = messages.signin;

  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState<WorkspaceOrgType>("exporter");
  const [submitting, setSubmitting] = useState(false);
  const [emailError, setEmailError] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetMode, setResetMode] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [wfIndex, setWfIndex] = useState(0);

  const emailBoxRef = useRef<HTMLLabelElement | null>(null);
  const authInFlightRef = useRef(false);
  const firebaseReady = isFirebaseConfigured();
  const emailValid = EMAIL_RE.test(email.trim());

  const workflowSteps = [m.wf1, m.wf2, m.wf3] as const;

  useEffect(() => {
    if (!redirectTo) return;
    const unsubscribe = subscribeAuthState((user) => {
      if (user && !authInFlightRef.current) {
        router.replace(redirectTo);
      }
    });
    return () => unsubscribe();
  }, [redirectTo, router]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduced) return;

    const timer = window.setInterval(() => {
      setWfIndex((prev) => (prev + 1) % 3);
    }, 2600);
    return () => window.clearInterval(timer);
  }, []);

  function shakeEmailBox() {
    const box = emailBoxRef.current;
    if (!box || typeof box.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    box.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-6px)" },
        { transform: "translateX(6px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 280 },
    );
  }

  async function handlePasswordReset() {
    setErrorMsg(null);
    setResetSentMsg(null);
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setEmailError(true);
      shakeEmailBox();
      return;
    }
    setEmailError(false);
    setResetSending(true);
    try {
      await sendPasswordReset(trimmedEmail);
      const sentText = interpolate(m.resetSent, { email: trimmedEmail });
      setResetSentMsg(sentText);
      showToast(sentText, "check-circle");
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setResetSending(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resetMode) {
      await handlePasswordReset();
      return;
    }

    setErrorMsg(null);
    setResetSentMsg(null);

    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setEmailError(true);
      shakeEmailBox();
      return;
    }
    setEmailError(false);

    if (!password) {
      setErrorMsg(m.passwordRequired);
      return;
    }

    if (mode === "register" && password.length < 8) {
      setErrorMsg(m.passwordMinLen);
      return;
    }

    authInFlightRef.current = true;
    setSubmitting(true);
    let succeeded = false;
    try {
      if (mode === "signin") {
        onBeforeRegister?.(null);
        await signInWithEmail(trimmedEmail, password);
        onAuthenticated?.();
      } else {
        const regProfile = {
          org_name: orgName.trim() || "Workspace",
          org_type: orgType,
        };
        onBeforeRegister?.(regProfile);
        await createAccountWithEmail(trimmedEmail, password);
        if (!onBeforeRegister) {
          try {
            const token = await getCurrentIdToken(true);
            if (token) {
              await bootstrapWorkspace(token, regProfile);
            }
          } catch {
            // /watch will complete bootstrap on mount if transient failure occurs.
          }
        }
        onAuthenticated?.(regProfile);
      }

      if (redirectTo) {
        succeeded = true;
        router.replace(redirectTo);
      }
    } catch (err) {
      onBeforeRegister?.(null);
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      if (!succeeded) {
        authInFlightRef.current = false;
      }
      setSubmitting(false);
    }
  }

  async function handleGoogleAuth() {
    setErrorMsg(null);
    setResetSentMsg(null);
    onBeforeRegister?.(null);
    authInFlightRef.current = true;
    setSubmitting(true);
    let succeeded = false;
    try {
      await signInWithGoogle();
      onAuthenticated?.();
      if (redirectTo) {
        succeeded = true;
        router.replace(redirectTo);
      }
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      if (!succeeded) {
        authInFlightRef.current = false;
      }
      setSubmitting(false);
    }
  }

  return (
    <div className="signin-shell">
      <div className="frame">
        <section className="vis" aria-label={messages.nav.supplyWatch}>
          <svg
            className="draw"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polygon
              points="8,12 90,4 96,86 12,96"
              fill="rgba(201,242,75,.15)"
              stroke="#C9F24B"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </svg>

          <Link className="vbrand" href="/">
            <LogoMark className="!h-10 !w-10 !rounded-[13px]" />
            <span>{BRAND.appName}</span>
          </Link>

          <StaggerGroup staggerMs={60}>
            <StaggerItem risePx={12}>
              <span
                className="chip"
                style={{ background: "rgba(255,255,255,.16)", color: "#fff" }}
              >
                <Buildings size={15} weight="light" aria-hidden="true" />
                <span>{m.audienceChip}</span>
              </span>
            </StaggerItem>
            <StaggerItem risePx={12}>
              <h1>{m.heroTitle}</h1>
            </StaggerItem>
            <StaggerItem risePx={12}>
              <p>{m.heroBody}</p>
            </StaggerItem>
            <StaggerItem risePx={12}>
              <div className="wf">
                {workflowSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className={`wfc ${idx === wfIndex ? "on" : ""}`.trim()}
                  >
                    <span className="n">{idx + 1}</span>
                    <span>{step}</span>
                  </div>
                ))}
              </div>
            </StaggerItem>
          </StaggerGroup>
        </section>

        <section className="form" aria-label={m.tabSignIn}>
          <div className="in">
            <div style={{ display: "flex", justifyContent: "center" }}>
              <SegmentedControl
                tone="white"
                ariaLabel={m.tabSignIn}
                value={mode}
                onChange={(next) => {
                  setMode(next);
                  setResetMode(false);
                  setResetSentMsg(null);
                  setEmailError(false);
                  setErrorMsg(null);
                }}
                options={[
                  { value: "signin", label: m.tabSignIn },
                  { value: "register", label: m.tabCreate },
                ]}
              />
            </div>

            <h2>
              {resetMode
                ? m.resetTitle
                : mode === "register"
                  ? m.createWorkspace
                  : m.welcomeBack}
            </h2>
            <p className="sub">
              {resetMode
                ? m.resetHint
                : mode === "register"
                  ? m.createSub
                  : m.signInSub}
            </p>

            {!firebaseReady && (
              <StatusBanner tone="review">{m.firebaseMissing}</StatusBanner>
            )}

            <form onSubmit={handleSubmit} noValidate style={{ display: "grid", gap: "14px" }}>
              {!resetMode && mode === "register" && (
                <>
                  <div className="field">
                    <span className="label">{m.orgNameLabel}</span>
                    <label className="input">
                      <Buildings size={18} weight="light" className="adorn" aria-hidden="true" />
                      <input
                        id="org"
                        type="text"
                        value={orgName}
                        onChange={(e) => setOrgName(e.target.value)}
                        placeholder={m.orgNamePlaceholder}
                      />
                    </label>
                    <span className="hint">{m.orgNameHint}</span>
                  </div>

                  <div className="field">
                    <span className="label">{m.orgTypeLabel}</span>
                    <label className="input">
                      <Briefcase size={18} weight="light" className="adorn" aria-hidden="true" />
                      <select
                        id="orgType"
                        value={orgType}
                        onChange={(e) => setOrgType(e.target.value as WorkspaceOrgType)}
                        aria-label={m.orgTypeLabel}
                        style={{
                          height: "auto",
                          padding: "10px 0",
                          lineHeight: "1.4",
                        }}
                      >
                        <option value="exporter">{m.orgTypeExporter}</option>
                        <option value="auditor">{m.orgTypeAuditor}</option>
                        <option value="ngo">{m.orgTypeNgo}</option>
                        <option value="government">{m.orgTypeGov}</option>
                      </select>
                    </label>
                  </div>
                </>
              )}

              <div className="field">
                <span className="label">{m.workEmailLabel}</span>
                <label className="input" ref={emailBoxRef}>
                  <EnvelopeSimple size={18} weight="light" className="adorn" aria-hidden="true" />
                  <input
                    id="em"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(false);
                    }}
                    placeholder={m.emailPlaceholder}
                  />
                  {emailValid ? (
                    <CheckCircle size={18} weight="fill" className="ok" aria-hidden="true" />
                  ) : null}
                </label>
                {emailError ? (
                  <span className="err" role="alert">
                    <WarningCircle size={15} weight="fill" aria-hidden="true" />
                    <span>{m.emailError}</span>
                  </span>
                ) : null}
              </div>

              {!resetMode && (
                <div className="field">
                  <div className="flex items-center justify-between gap-2">
                    <span className="label">{m.passwordLabel}</span>
                    {mode === "signin" ? (
                      <button
                        type="button"
                        className="text-xs font-medium text-[var(--forest-3)] underline-offset-4 hover:underline"
                        onClick={() => {
                          setResetMode(true);
                          setErrorMsg(null);
                          setResetSentMsg(null);
                        }}
                      >
                        {m.forgotPassword}
                      </button>
                    ) : null}
                  </div>
                  <label className="input">
                    <LockSimple size={18} weight="light" className="adorn" aria-hidden="true" />
                    <input
                      id="pw"
                      type={showPassword ? "text" : "password"}
                      autoComplete={mode === "signin" ? "current-password" : "new-password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={m.passwordPlaceholder}
                    />
                    <button
                      type="button"
                      className="eye"
                      aria-label={showPassword ? m.hidePassword : m.showPassword}
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      {showPassword ? (
                        <EyeSlash size={19} weight="light" aria-hidden="true" />
                      ) : (
                        <Eye size={19} weight="light" aria-hidden="true" />
                      )}
                    </button>
                  </label>
                  {mode === "register" ? (
                    <span className="hint">{m.passwordHint}</span>
                  ) : null}
                </div>
              )}

              {resetSentMsg ? (
                <StatusBanner tone="pass">{resetSentMsg}</StatusBanner>
              ) : null}

              {errorMsg ? (
                <StatusBanner tone="block" role="alert">
                  {errorMsg}
                </StatusBanner>
              ) : null}

              {resetMode ? (
                <div className="grid gap-2">
                  <button
                    className="btn btn-lime btn-lg btn-block"
                    type="submit"
                    disabled={resetSending}
                  >
                    {resetSending ? (
                      <>
                        <span className="spin-dot" aria-hidden="true" />
                        <span>{m.resetSending}</span>
                      </>
                    ) : (
                      <span>{m.resetBtn}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setResetMode(false);
                      setErrorMsg(null);
                      setResetSentMsg(null);
                    }}
                  >
                    {m.backToSignIn}
                  </button>
                </div>
              ) : (
                <button
                  className="btn btn-lime btn-lg btn-block"
                  type="submit"
                  disabled={submitting}
                >
                  {submitting ? (
                    <>
                      <span className="spin-dot" aria-hidden="true" />
                      <span>
                        {mode === "register" ? m.creatingAccount : m.signingIn}
                      </span>
                    </>
                  ) : (
                    <span>{mode === "register" ? m.tabCreate : m.tabSignIn}</span>
                  )}
                </button>
              )}
            </form>

            {!resetMode ? (
              <>
                <div className="or">or</div>

                <button
                  type="button"
                  className="gbtn"
                  disabled={submitting}
                  onClick={() => void handleGoogleAuth()}
                >
                  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#FFC107"
                      d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
                    />
                    <path
                      fill="#FF3D00"
                      d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
                    />
                    <path
                      fill="#4CAF50"
                      d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
                    />
                    <path
                      fill="#1976D2"
                      d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
                    />
                  </svg>
                  <span>{m.googleBtn}</span>
                </button>
                <p className="small text-center" style={{ margin: "-6px 0 0" }}>
                  {m.googleNote}
                </p>
              </>
            ) : null}

            <Link className="farm" href="/check">
              <MapPinArea
                size={22}
                weight="light"
                style={{ color: "var(--ink)", flex: "none" }}
                aria-hidden="true"
              />
              <span>
                <b>{m.singlePlotBold}</b> {m.singlePlotBody}
              </span>
              <ArrowRight
                size={18}
                weight="light"
                style={{ marginLeft: "auto", flex: "none" }}
                aria-hidden="true"
              />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
