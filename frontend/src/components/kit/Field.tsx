"use client";

import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { CheckCircle, Eye, EyeSlash, WarningCircle } from "@phosphor-icons/react";
import { BRAND } from "@/config/brand";

export interface FieldProps {
  label?: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  fillState?: "filled" | "low" | null;
  fillLabel?: string;
  className?: string;
  children: ReactNode;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  fillState = null,
  fillLabel,
  className = "",
  children,
}: FieldProps) {
  const defaultFillLabel =
    fillState === "low"
      ? `Filled by ${BRAND.assistantName}. Please check.`
      : `Filled by ${BRAND.assistantName}`;

  return (
    <div className={`field ${error ? "bad" : ""} ${className}`.trim()}>
      {(label || fillState) && (
        <div className="flabel flex items-center justify-between gap-2">
          {label ? (
            <label htmlFor={htmlFor} className="label">
              {label}
            </label>
          ) : (
            <span />
          )}
          {fillState ? (
            <span className={`fill-badge ${fillState === "low" ? "low" : ""}`}>
              {fillLabel ?? defaultFillLabel}
            </span>
          ) : null}
        </div>
      )}
      {children}
      {error ? (
        <div className="err" role="alert">
          <WarningCircle size={15} weight="fill" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : hint ? (
        <div className="hint">{hint}</div>
      ) : null}
    </div>
  );
}

export interface InputBoxProps {
  leading?: ReactNode;
  trailing?: ReactNode;
  ok?: boolean;
  bad?: boolean;
  assistantFilled?: boolean;
  low?: boolean;
  textarea?: boolean;
  passwordToggle?: boolean;
  className?: string;
  children: ReactNode;
}

export function InputBox({
  leading,
  trailing,
  ok = false,
  bad = false,
  assistantFilled = false,
  low = false,
  textarea = false,
  className = "",
  children,
}: InputBoxProps) {
  const classes = ["input"];
  if (textarea) classes.push("textarea");
  if (assistantFilled && !low) classes.push("atlas-filled");
  if (low) classes.push("low");
  if (bad) classes.push("bad");
  if (className) classes.push(className);

  return (
    <div className={classes.join(" ")}>
      {leading ? (
        <span className="adorn" aria-hidden="true">
          {leading}
        </span>
      ) : null}
      {children}
      {ok ? (
        <span className="ok" aria-hidden="true">
          <CheckCircle size={18} weight="fill" />
        </span>
      ) : null}
      {trailing}
    </div>
  );
}

export interface PasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  leading?: ReactNode;
  bad?: boolean;
}

export function PasswordInput({
  leading,
  bad = false,
  ...rest
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <InputBox
      leading={leading}
      bad={bad}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? "Hide password" : "Show password"}
          className="adorn inline-flex items-center justify-center border-0 bg-transparent p-1"
        >
          {visible ? (
            <EyeSlash size={18} weight="light" aria-hidden="true" />
          ) : (
            <Eye size={18} weight="light" aria-hidden="true" />
          )}
        </button>
      }
    >
      <input type={visible ? "text" : "password"} {...rest} />
    </InputBox>
  );
}

export interface CheckboxCardProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  children: ReactNode;
}

export function CheckboxCard({
  className = "",
  children,
  ...rest
}: CheckboxCardProps) {
  return (
    <label className={`check ${className}`.trim()}>
      <input type="checkbox" {...rest} />
      <span>{children}</span>
    </label>
  );
}
