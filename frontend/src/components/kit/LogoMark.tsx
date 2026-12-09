import { BRAND } from "@/config/brand";

interface LogoMarkProps {
  className?: string;
  decorative?: boolean;
}

export function LogoMark({ className = "", decorative = true }: LogoMarkProps) {
  return (
    <span className={`logo-mark ${className}`.trim()}>
      <svg
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden={decorative ? true : undefined}
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : BRAND.appName}
      >
        <path
          d="M16 4c-5 0-8.6 3.4-8.9 7.6C4.8 12.4 3 14.7 3 17.4 3 21 6 24 9.6 24H22.4C26 24 29 21 29 17.4c0-2.7-1.8-5-4.1-5.8C24.6 7.4 21 4 16 4Z"
          fill="#C9F24B"
        />
        <path
          d="M16 24v5M16 17.5l-3.5-3M16 20l4-3.6"
          stroke="#123524"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export default LogoMark;
