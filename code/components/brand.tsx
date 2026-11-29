import { cn } from "@/lib/utils";

/**
 * Help study brand: the @-cat logo and Muro, the cat mascot (the tutor). Plain SVG coloured
 * with theme classes, so they work in server and client components alike.
 */

/** The @ with cat ears. */
export function LogoMark({ className, inverted }: { className?: string; inverted?: boolean }) {
  const line = inverted ? "stroke-white" : "stroke-brand-600";
  return (
    <svg viewBox="0 0 64 64" className={cn("h-10 w-10", className)} aria-hidden fill="none">
      {/* ears */}
      <path
        d="M13 22 L15 5 L28 14 Z M51 22 L49 5 L36 14 Z"
        className={inverted ? "fill-white stroke-white" : "fill-brand-600 stroke-brand-600"}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path d="M17 15 L18 9 L22 13 Z M47 15 L46 9 L42 13 Z" className={inverted ? "fill-brand-300" : "fill-[#f5a89a]"} />
      {/* the @: a ring open at the bottom right, ending in a tail */}
      <path
        d="M50 57 Q44 60 37 59 A23 23 0 1 1 55 37 L55 40"
        className={line}
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      {/* the u inside */}
      <path
        d="M24 27 V37 A7 7 0 0 0 38 37 V27 M38 30 V40 Q38 46 44 46 Q50 46 50 39"
        className={line}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Mark plus the hand-written "Help study". */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      <span className="font-hand text-[1.75rem] leading-none font-bold text-ink">Help study</span>
    </span>
  );
}

export type MascotMood = "curious" | "idea" | "happy" | "thinking" | "sleepy";

/** Muro, the cat — the tutor. Moods follow the brand sheet: ?, a bulb, joy, a think, a nap. */
export function Mascot({
  mood = "curious",
  className,
  title,
}: {
  mood?: MascotMood;
  className?: string;
  /** Accessible name; leave out when the mascot is decoration. */
  title?: string;
}) {
  const eyes = (() => {
    switch (mood) {
      case "happy":
        return <path d="M30 56 Q36 49 42 56 M58 56 Q64 49 70 56" className="stroke-ink" strokeWidth="3.5" strokeLinecap="round" fill="none" />;
      case "sleepy":
        return <path d="M30 54 Q36 59 42 54 M58 54 Q64 59 70 54" className="stroke-ink" strokeWidth="3.5" strokeLinecap="round" fill="none" />;
      case "thinking":
        return (
          <>
            <path d="M30 52 L42 54 M58 54 L70 52" className="stroke-ink" strokeWidth="3" strokeLinecap="round" />
            <circle cx="37" cy="58" r="4" className="fill-ink" />
            <circle cx="63" cy="58" r="4" className="fill-ink" />
          </>
        );
      default:
        return (
          <>
            <circle cx="36" cy="55" r="5.5" className="fill-ink" />
            <circle cx="64" cy="55" r="5.5" className="fill-ink" />
            <circle cx="37.8" cy="53.2" r="1.8" className="fill-white" />
            <circle cx="65.8" cy="53.2" r="1.8" className="fill-white" />
          </>
        );
    }
  })();

  return (
    <svg
      viewBox="0 0 100 100"
      className={cn("h-12 w-12 shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {/* ears */}
      <path d="M17 46 L13 12 L40 27 Z M83 46 L87 12 L60 27 Z" className="fill-brand-300 stroke-ink" strokeWidth="4" strokeLinejoin="round" />
      <path d="M21 37 L19 20 L32 28 Z M79 37 L81 20 L68 28 Z" className="fill-[#f5a89a]" />
      {/* head and muzzle */}
      <ellipse cx="50" cy="59" rx="36" ry="31" className="fill-brand-300 stroke-ink" strokeWidth="4" />
      <ellipse cx="50" cy="71" rx="17" ry="12" className="fill-brand-100" />
      {eyes}
      {/* nose, mouth, whiskers */}
      <path d="M46 65 L54 65 L50 70 Z" className="fill-[#f5a89a] stroke-ink" strokeWidth="1.5" strokeLinejoin="round" />
      {mood === "sleepy" ? (
        <ellipse cx="50" cy="75" rx="2.5" ry="3" className="stroke-ink" strokeWidth="2" fill="none" />
      ) : (
        <path d="M44 72 Q47 76 50 72 Q53 76 56 72" className="stroke-ink" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      )}
      <path d="M8 63 L30 66 M10 75 L30 71 M92 63 L70 66 M90 75 L70 71" className="stroke-ink" strokeWidth="2.5" strokeLinecap="round" />
      {/* what the mood adds */}
      {mood === "curious" && (
        <text x="86" y="16" className="fill-brand-600 font-display" fontSize="22" fontWeight="700">?</text>
      )}
      {mood === "idea" && (
        <g>
          <circle cx="88" cy="12" r="7" className="fill-hint stroke-ink" strokeWidth="2" />
          <path d="M85 20 H91" className="stroke-ink" strokeWidth="2" strokeLinecap="round" />
        </g>
      )}
      {mood === "happy" && (
        <g className="fill-hint">
          <circle cx="8" cy="30" r="2.5" />
          <circle cx="93" cy="34" r="2.5" />
          <circle cx="50" cy="5" r="2.5" className="fill-reward" />
          <circle cx="90" cy="88" r="2" className="fill-reward" />
          <circle cx="10" cy="88" r="2" className="fill-brand-600" />
        </g>
      )}
      {mood === "thinking" && (
        <circle cx="80" cy="82" r="7" className="fill-brand-100 stroke-ink" strokeWidth="2.5" />
      )}
      {mood === "sleepy" && (
        <text x="84" y="18" className="fill-brand-600 font-display" fontSize="14" fontWeight="700">z</text>
      )}
    </svg>
  );
}
