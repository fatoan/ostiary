import { brand, logoMark } from "@ostiary/core/lib/brand";
import { cn } from "@ostiary/core/lib/utils";

/**
 * The mark: an arched door with a keyhole. Geometry lives in `lib/brand.ts` (shared with
 * the favicon and social images); colors follow the `--brand-*` tokens, so the tile
 * inverts in dark mode.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox={logoMark.viewBox} aria-hidden className={cn("size-7 shrink-0", className)}>
      <rect width="32" height="32" rx={logoMark.radius} className="fill-[var(--brand-tile)]" />
      <path d={logoMark.path} fillRule="evenodd" className="fill-[var(--brand-mark)]" />
    </svg>
  );
}

/** Mark + wordmark. The wordmark is the name set in the heading font. */
export function Logo({ className, name, markSrc }: { className?: string; name?: string | null; markSrc?: string | null }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2.5", className)}>
      {markSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={markSrc} alt="" className="size-7 shrink-0 object-contain" />
      ) : <LogoMark />}
      <span className="truncate font-heading text-[1.05rem] font-semibold tracking-[-0.02em]">{name ?? brand.name}</span>
    </span>
  );
}
