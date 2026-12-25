import { Phone } from "lucide-react";
import type { ReactNode } from "react";

// The round one-tap call target of the phone rows and cards.
export function CallButton({
  label,
  number,
  href,
}: {
  readonly label: string;
  readonly number: string;
  readonly href: string;
}): ReactNode {
  return (
    <a
      href={href}
      aria-label={`${label}: ${number}`}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-input text-primary hover:bg-accent"
    >
      <Phone className="size-5" aria-hidden="true" />
    </a>
  );
}
