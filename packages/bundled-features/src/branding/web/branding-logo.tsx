// Logo of the tenant in the app chrome: the sidebar tile and the sign-in page. Both read the
// logo through the public GET route, so they work for anonymous visitors too.

import { useOptionalDispatcher, useQuery } from "@cosmicdrift/kumiko-renderer";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ReactNode } from "react";
import { BRANDING_LOGO_ROUTE, BRANDING_TOKENS_QUERY_QN } from "./constants.ts";

// The file id is the cache buster: a replaced logo is a new FileRef, so the URL changes with it.
export function useBrandingLogoSrc(): string | null {
  const { data } = useQuery(BRANDING_TOKENS_QUERY_QN, {});
  const logoFile = propertyOf(data, "logoFile");
  return typeof logoFile !== "string" || logoFile === ""
    ? null
    : `${BRANDING_LOGO_ROUTE}?v=${encodeURIComponent(logoFile)}`;
}

export function BrandingLogoTile({ letter }: { readonly letter: string }): ReactNode {
  const src = useBrandingLogoSrc();
  if (src !== null) {
    return <img alt="" src={src} className="size-7 shrink-0 rounded-md object-contain" />;
  }
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground">
      {letter}
    </span>
  );
}

const SHELL_CLASS = "min-h-screen flex items-center justify-center bg-background px-4";

function LogoAbovePanel({ card }: { readonly card: ReactNode }): ReactNode {
  const src = useBrandingLogoSrc();
  if (src === null) return <div className={SHELL_CLASS}>{card}</div>;
  return (
    <div className={`${SHELL_CLASS} flex-col gap-6`}>
      <img alt="" src={src} className="h-12 w-auto max-w-xs object-contain" />
      {card}
    </div>
  );
}

// Matches the auth-email-password AuthShellRenderer; without a dispatcher (no way to ask for the logo) only the card shows.
export function brandingAuthShell(card: ReactNode): ReactNode {
  return <BrandingAuthShell card={card} />;
}

function BrandingAuthShell({ card }: { readonly card: ReactNode }): ReactNode {
  const dispatcher = useOptionalDispatcher();
  if (dispatcher === undefined) return <div className={SHELL_CLASS}>{card}</div>;
  return <LogoAbovePanel card={card} />;
}
