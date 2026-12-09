"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion, type Variants } from "motion/react";

export const MOTION_EASE_OUT: [number, number, number, number] = [
  0.22, 1, 0.36, 1,
];

export const MOTION_DURATION_FAST = 0.15;
export const MOTION_DURATION_NORM = 0.26;
export const MOTION_DURATION_SLOW = 0.42;

export interface StaggerGroupProps {
  staggerMs?: number;
  delayMs?: number;
  className?: string;
  children: ReactNode;
}

export function StaggerGroup({
  staggerMs = 55,
  delayMs = 0,
  className = "",
  children,
}: StaggerGroupProps) {
  const reduced = useReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  const variants: Variants = {
    hidden: {},
    show: {
      transition: {
        delayChildren: delayMs / 1000,
        staggerChildren: staggerMs / 1000,
      },
    },
  };

  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={variants}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface StaggerItemProps {
  risePx?: number;
  className?: string;
  children: ReactNode;
}

export function StaggerItem({
  risePx = 10,
  className = "",
  children,
}: StaggerItemProps) {
  const reduced = useReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  const variants: Variants = {
    hidden: { opacity: 0, y: risePx },
    show: {
      opacity: 1,
      y: 0,
      transition: {
        duration: MOTION_DURATION_SLOW,
        ease: MOTION_EASE_OUT,
      },
    },
  };

  return (
    <motion.div variants={variants} className={className}>
      {children}
    </motion.div>
  );
}

export interface ScrollRevealProps {
  risePx?: number;
  className?: string;
  children: ReactNode;
}

export function ScrollReveal({
  risePx = 16,
  className = "",
  children,
}: ScrollRevealProps) {
  const reduced = useReducedMotion();

  if (reduced) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: risePx }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: MOTION_DURATION_SLOW, ease: MOTION_EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface SkeletonBlockProps {
  width?: string;
  height?: string;
  className?: string;
}

export function SkeletonBlock({
  width = "100%",
  height = "16px",
  className = "",
}: SkeletonBlockProps) {
  return (
    <div
      className={`sk ${className}`.trim()}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}
