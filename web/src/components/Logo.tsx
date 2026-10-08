/** The nsemble mark: a lowercase n cut into two leaves that meet at a point. */
export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 -4.5 392 392" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M0 352V115A115 115 0 0 1 115 0C155 0 175 15 193 35L225 80C173 90 115 132 115 217V237A115 115 0 0 1 0 352ZM225 80C323 99 392 147 392 237V383C293 377 225 317 225 247Z"
      />
    </svg>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-landing-ink ${className}`}>
      <LogoMark className="h-7 w-7 text-landing-accent" />
      <span className="font-brand text-[20px] font-bold leading-none tracking-[-0.02em]">nsemble</span>
    </span>
  );
}
