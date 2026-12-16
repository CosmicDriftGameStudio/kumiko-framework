// Shared web primitives for the auth screens. Only layout/style helpers are
// left here; Form/Field/Input/Button/Banner come through usePrimitives() from
// the framework contract, so apps and tests can override the implementations
// via PrimitivesProvider.
//
//   <AuthCard>          — card wrapper for the auth screen layouts
//                         (full-screen, centered, max-w-sm). Web-only.
//   parseUrlToken       — URL param helper (window.location.search).
//
// Link styles go through the Link primitive (variant="button"/"muted"); the
// former authButtonClass/authMutedLinkClass moved there.

import { useNow, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { BareFormProvider, cn, Stack } from "@cosmicdrift/kumiko-renderer/web";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";

// Wraps the centered auth card in its surrounding layout. The default is
// fullscreen-centered for standalone auth pages. Apex/marketing chrome can
// provide its own variant through AuthShellProvider without `min-h-screen`
// covering that chrome.
export type AuthShellRenderer = (card: ReactNode) => ReactNode;

const defaultAuthShell: AuthShellRenderer = (card) => (
  <div className="min-h-screen flex items-center justify-center bg-background px-4">{card}</div>
);

const AuthShellContext = createContext<AuthShellRenderer | null>(null);

export function AuthShellProvider({
  shell,
  children,
}: {
  readonly shell: AuthShellRenderer;
  readonly children: ReactNode;
}): ReactNode {
  return <AuthShellContext.Provider value={shell}>{children}</AuthShellContext.Provider>;
}

// client-plugin.ts has no JSX, so the provider component for its `providers` list lives here.
export function makeAuthShellProvider(
  shell: AuthShellRenderer,
): ComponentType<{ readonly children: ReactNode }> {
  return ({ children }) => <AuthShellProvider shell={shell}>{children}</AuthShellProvider>;
}

export function useAuthShell(): AuthShellRenderer | null {
  return useContext(AuthShellContext);
}

// Inside a window the window is the frame: auth cards render without their own card and page heading.
const AuthCardInWindowContext = createContext(false);

export function AuthCardInWindowProvider({
  children,
}: {
  readonly children: ReactNode;
}): ReactNode {
  return <AuthCardInWindowContext value={true}>{children}</AuthCardInWindowContext>;
}

export type AuthCardProps = {
  readonly title?: string;
  readonly subtitle?: ReactNode;
  /** Merged onto the Card (default `w-full max-w-sm`). */
  readonly className?: string;
  readonly headerClassName?: string;
  readonly titleClassName?: string;
  /** Merged onto the body wrapper (default `p-6 pt-0 flex flex-col gap-4`). */
  readonly bodyClassName?: string;
  readonly children: ReactNode;
};

// biome-ignore lint/plugin: Wraps usePrimitives().Card, pure domain name for the auth-screen chrome, not a primitive reimplementation
export function AuthCard({
  title,
  subtitle,
  className,
  headerClassName,
  titleClassName,
  bodyClassName,
  children,
}: AuthCardProps): ReactNode {
  const { Card } = usePrimitives();
  const shell = useAuthShell() ?? defaultAuthShell;
  const inWindow = useContext(AuthCardInWindowContext);
  if (inWindow) {
    return (
      <Stack gap="md">
        {title !== undefined && <h3 className="text-sm font-medium">{title}</h3>}
        {subtitle !== undefined && (
          <p className="text-sm text-muted-foreground break-words">{subtitle}</p>
        )}
        {children}
      </Stack>
    );
  }
  // Keep an h1 (page heading) through the header slot; the Card's default
  // header would be h3. padded:false keeps the form edge-to-edge as before
  // (bare form).
  const card = (
    <Card
      className={cn("w-full max-w-sm", className)}
      options={{ padded: false }}
      slots={{
        header:
          title !== undefined || subtitle !== undefined ? (
            <div className={cn("flex flex-col space-y-1.5 p-6 pb-4", headerClassName)}>
              {title !== undefined && (
                <h1 className={cn("text-xl font-semibold tracking-tight", titleClassName)}>
                  {title}
                </h1>
              )}
              {subtitle !== undefined && (
                <p className="text-sm text-muted-foreground break-words">{subtitle}</p>
              )}
            </div>
          ) : undefined,
      }}
    >
      <BareFormProvider>
        <div className={cn("p-6 pt-0 flex flex-col gap-4", bodyClassName)}>{children}</div>
      </BareFormProvider>
    </Card>
  );
  return shell(card);
}

// Inline notice for info, success and error messages: one build (bar, icon), only the color changes.
// A plain Banner looks like a disabled field in the auth cards.
const NOTICE_VARIANT = { info: "primary", success: "ok", error: "error" } as const;
const NOTICE_ICON = { info: "info", success: "check", error: "alert-triangle" } as const;

export function AuthNotice({
  tone,
  children,
  testId,
}: {
  readonly tone: "info" | "success" | "error";
  readonly children: ReactNode;
  readonly testId?: string;
}): ReactNode {
  const { Banner } = usePrimitives();
  return (
    <Banner
      variant={NOTICE_VARIANT[tone]}
      icon={NOTICE_ICON[tone]}
      {...(testId !== undefined && { testId })}
    >
      {children}
    </Banner>
  );
}

const TEXT_LINK_CLASS =
  "self-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground";

// The way back at the foot of a code step: same look in every auth card.
export function AuthTextAction({
  onClick,
  disabled,
  children,
}: {
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { Button } = usePrimitives();
  return (
    <Button
      type="button"
      variant="link"
      className={TEXT_LINK_CLASS}
      onClick={onClick}
      {...(disabled !== undefined && { disabled })}
    >
      {children}
    </Button>
  );
}

// Fixed code-field width of the 336px auth card, so code cells keep the same size wherever the field sits.
export const CODE_FIELD_WIDTH_CLASS = "w-full max-w-[21rem]";

// Marker passed as `{email}` so the translated sentence can be split around the address.
export const ADDRESS_MARKER = "\uE000";

const ADDRESS_HALF_CLASS =
  "hyphens-none whitespace-nowrap inline-block max-w-full [overflow-wrap:anywhere]";

// An address breaks at most before the "@"; a half only wraps when it alone is wider than the card.
export function AddressText({ address }: { readonly address: string }): ReactNode {
  const at = address.indexOf("@");
  if (at <= 0) return <span className={ADDRESS_HALF_CLASS}>{address}</span>;
  return (
    <>
      <span className={ADDRESS_HALF_CLASS}>{address.slice(0, at)}</span>
      <wbr />
      <span className={ADDRESS_HALF_CLASS}>{address.slice(at)}</span>
    </>
  );
}

export function textWithAddress(translated: string, address: string): ReactNode {
  const at = translated.indexOf(ADDRESS_MARKER);
  if (at === -1) return translated;
  return (
    <>
      {translated.slice(0, at)}
      <AddressText address={address} />
      {translated.slice(at + 1).replaceAll(ADDRESS_MARKER, address)}
    </>
  );
}

// Reads `?<paramName>=<value>` from the current URL, as used by token-bearing
// pages (reset, verify). Returns "" during SSR or when the parameter is absent.
//
// This is intentionally not read through useState/useEffect: that would be a
// read-once-on-mount pattern, while URL changes are irrelevant here because
// token pages reload for new tokens. Callers can use
// useState(() => parseUrlToken(...)) when needed.
export function parseUrlToken(paramName = "token"): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(paramName) ?? "";
}

// Reads the magic-link token from `?<paramName>=` once on mount, then strips
// that param from the URL via history.replaceState so the single-use token
// doesn't linger in browser history / Referer. An explicit `override`
// (server-injected token) short-circuits both the URL read and the scrub.
export function useUrlToken(override?: string, paramName = "token"): string {
  const [token] = useState(() => override ?? parseUrlToken(paramName));
  // biome-ignore lint/plugin: DOM integration: history.replaceState scrubs the token from browser history once, no framework query/mutation equivalent
  useEffect(() => {
    if (override !== undefined) return;
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(paramName)) return;
    url.searchParams.delete(paramName);
    window.history.replaceState(window.history.state, "", url.toString());
  }, [override, paramName]);
  return token;
}

// Separates the main sign-in action from the other ways in, as a rule with a centred label.
export function OrDivider(): ReactNode {
  const t = useTranslation();
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <hr className="m-0 h-px flex-1 border-0 bg-border" />
      <span>{t("auth.login.or")}</span>
      <hr className="m-0 h-px flex-1 border-0 bg-border" />
    </div>
  );
}

// The renderer's Button has no second line, so the hint sits centred right under the button it explains.
export function HintedAction({
  hint,
  children,
}: {
  readonly hint: string;
  readonly children: ReactNode;
}): ReactNode {
  const { Text } = usePrimitives();
  return (
    <div className="flex flex-col gap-1.5">
      {children}
      <div className="text-center">
        <Text variant="muted">{hint}</Text>
      </div>
    </div>
  );
}

// Counts down a pause in which no new code may be requested; `start` restarts it.
export function useSendWait(): {
  readonly active: boolean;
  readonly secondsLeft: number;
  readonly start: (seconds: number) => void;
} {
  const [untilMs, setUntilMs] = useState<number | null>(null);
  useNow(untilMs === null ? null : 1000);
  const secondsLeft = untilMs === null ? 0 : Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
  return {
    active: secondsLeft > 0,
    secondsLeft,
    start: (seconds) => setUntilMs(Date.now() + seconds * 1000),
  };
}

export function ResendCodeControl({
  secondsLeft,
  disabled,
  onResend,
}: {
  readonly secondsLeft: number;
  readonly disabled: boolean;
  readonly onResend: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <Button variant="secondary" onClick={onResend} disabled={disabled}>
      {secondsLeft > 0
        ? t("auth.login.codeResendIn", { seconds: secondsLeft })
        : t("auth.login.codeResend")}
    </Button>
  );
}
