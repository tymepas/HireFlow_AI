import Link from "next/link";

/** The mark is a three-segment evidence strip: full, half and outlined. */
export function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      href="/dashboard"
      onClick={onNavigate}
      className="flex min-h-11 items-center gap-2.5 rounded-md px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <svg aria-hidden viewBox="0 0 22 18" className="h-[18px] w-[22px] shrink-0">
        <rect width="6" height="18" rx="1" className="fill-primary" />
        <rect x="8" width="6" height="18" rx="1" className="fill-primary-soft" />
        <path d="M8 9h6v8a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z" className="fill-primary" />
        <rect
          x="16.75"
          y="0.75"
          width="4.5"
          height="16.5"
          rx="0.5"
          strokeWidth="1.5"
          className="fill-card stroke-primary"
        />
      </svg>
      <span className="text-[17px] leading-6 font-semibold tracking-[-0.01em] text-primary">
        HireFlow
      </span>
    </Link>
  );
}
