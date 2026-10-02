/** The nsemble mark: an N drawn as rounded bars, the diagonal split in two. */
export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 540 540" className={className} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="108" strokeLinecap="round">
        <path d="M95 190v225" />
        <path d="M445 150v200" />
        <path d="M240 95l80 190" />
        <path d="M250 300l90 160" />
      </g>
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-landing-ink ${className}`}>
      <LogoMark className="h-7 w-7 text-landing-accent" />
      <span className="font-sans text-[19px] font-bold leading-none tracking-tight">nsemble</span>
    </span>
  );
}
