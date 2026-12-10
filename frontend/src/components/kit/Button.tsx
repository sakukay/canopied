"use client";

import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "lime" | "dark" | "line" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

interface SharedButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  split?: boolean;
  noRot?: boolean;
  splitIconRotates?: boolean;
  splitIcon?: ReactNode;
  className?: string;
  children: ReactNode;
}

type ButtonAsButtonProps = SharedButtonProps &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    href?: undefined;
  };

type ButtonAsLinkProps = SharedButtonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
    href: string;
  };

export type ButtonProps = ButtonAsButtonProps | ButtonAsLinkProps;

function buildButtonClasses({
  variant = "lime",
  size = "md",
  block = false,
  split = false,
  noRot = false,
  className = "",
}: Pick<
  SharedButtonProps,
  "variant" | "size" | "block" | "split" | "noRot" | "className"
>): string {
  const classes = ["btn", `btn-${variant}`];
  if (size === "sm") classes.push("btn-sm");
  if (size === "lg") classes.push("btn-lg");
  if (block) classes.push("btn-block");
  if (split) classes.push("btn-split");
  if (split && noRot) classes.push("no-rot");
  if (className) classes.push(className);
  return classes.join(" ");
}

export function Button(props: ButtonProps) {
  const {
    variant = "lime",
    size = "md",
    block = false,
    split = false,
    noRot = false,
    splitIconRotates = false,
    splitIcon,
    className = "",
    children,
    ...rest
  } = props;

  const classes = buildButtonClasses({
    variant,
    size,
    block,
    split,
    noRot,
    className,
  });

  const content = (
    <>
      <span>{children}</span>
      {split && splitIcon ? (
        <span
          className={splitIconRotates && !noRot ? "bi bi-arrow" : "bi"}
          aria-hidden="true"
        >
          {splitIcon}
        </span>
      ) : null}
    </>
  );

  if ("href" in props && typeof props.href === "string") {
    const { href, ...linkProps } = rest as Omit<
      ButtonAsLinkProps,
      keyof SharedButtonProps
    >;
    return (
      <Link href={href} className={classes} {...linkProps}>
        {content}
      </Link>
    );
  }

  const buttonRest = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button
      type={buttonRest.type ?? "button"}
      className={classes}
      {...buttonRest}
    >
      {split ? content : children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  flat?: boolean;
  sm?: boolean;
  "aria-label": string;
}

export function IconButton({
  flat = false,
  sm = false,
  className = "",
  type = "button",
  children,
  ...rest
}: IconButtonProps) {
  const classes = ["icon-btn"];
  if (flat) classes.push("flat");
  if (sm) classes.push("sm");
  if (className) classes.push(className);
  return (
    <button type={type} className={classes.join(" ")} {...rest}>
      {children}
    </button>
  );
}
