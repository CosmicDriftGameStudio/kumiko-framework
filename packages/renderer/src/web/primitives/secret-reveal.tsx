/// <reference path="../qrcode-browser.d.ts" />
import { type ReactNode, useEffect, useState } from "react";
import { withOccurrenceKeys } from "../../app/occurrence-keys.ts";
import type { SecretRevealProps, SecretRevealValue } from "../../index.ts";
import { CopyButton } from "./share-actions.tsx";
import "../react-css-custom-properties.ts";

// otpauth:// enrollment URI → scannable QR (errorCorrectionLevel "H", ~30%
// redundancy — more resilient to camera/lighting issues than the default, no
// downside for a code this short-lived). Own component (not inline in
// values.map) because QRCode.toString is async — a hook inside .map would
// violate the rules of hooks.
function QrSecretValue({ value }: { readonly value: string }): ReactNode {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    // Loaded on first QR render, not with the primitives. The main entry pulls
    // Node-only deps (yargs/pngjs) under bundlers that ignore package.json#browser
    // (Metro), hence the explicit browser subpath.
    import("qrcode/lib/browser.js")
      .then(({ default: QRCode }) =>
        QRCode.toString(value, { type: "svg", errorCorrectionLevel: "H" }),
      )
      .then((result) => {
        if (!cancelled) setSvg(result);
      })
      .catch(() => {
        // A generic `qr` field may have no separate text display, so fall back to the plain value.
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [value]);
  if (failed) {
    return <code className={VALUE_BOX_CLASS}>{value}</code>;
  }
  if (svg === null) return null;
  return (
    <div
      className="h-40 w-40"
      // qrcode's own SVG string output, not user input — safe to inline
      // biome-ignore lint/security/noDangerouslySetInnerHtml: qrcode-generated SVG, no user input
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

// Looks like a read-only form field.
const VALUE_BOX_CLASS =
  "min-h-[38px] min-w-0 flex-1 whitespace-pre-wrap break-all rounded-[7px] border-[1.5px] border-border bg-muted/50 px-3 py-2 font-mono text-sm";

function RevealedValue({ entry }: { readonly entry: SecretRevealValue }): ReactNode {
  if (entry.qr === true) return <QrSecretValue value={entry.value} />;
  if (entry.open === "text") return <span className="self-center text-sm">{entry.value}</span>;
  if (entry.multiline) return <pre className={VALUE_BOX_CLASS}>{entry.value}</pre>;
  return <code className={VALUE_BOX_CLASS}>{entry.value}</code>;
}

/** One-time secret reveal (secretMint): each value laid out like a form field,
 *  with a copy button of the same width in every row. */
export function DefaultSecretReveal({
  values: declaredValues,
  copyLabel,
  copiedLabel,
  testId,
  onCopied,
}: SecretRevealProps): ReactNode {
  const values = declaredValues.map((entry) =>
    entry.open === "appUrl"
      ? { ...entry, value: new URL(entry.value, window.location.origin).href }
      : entry,
  );
  const reportManualCopy = (value: string): void => {
    // A partial selection leaves the clipboard without the whole value.
    if (window.getSelection()?.toString().includes(value)) onCopied?.(value);
  };
  return (
    <div data-testid={testId} className="flex flex-col gap-5">
      {withOccurrenceKeys(values, (entry) => entry.label).map(({ entry, key }) => (
        <div
          key={key}
          className="flex max-w-[40rem] flex-col gap-1.5"
          {...(entry.copyable && { onCopy: () => reportManualCopy(entry.value) })}
        >
          <span className="text-[13px] leading-snug font-medium text-foreground">
            {entry.label}
          </span>
          <div className="flex items-start gap-2">
            <RevealedValue entry={entry} />
            {entry.copyable && (
              <CopyButton
                text={entry.value}
                label={copyLabel}
                copiedLabel={copiedLabel}
                onCopied={() => onCopied?.(entry.value)}
                className="h-[38px] min-h-[38px] min-w-28 shrink-0 max-md:min-h-11"
              />
            )}
          </div>
          {entry.description !== undefined && (
            <div className="text-[13px] text-muted-foreground">{entry.description}</div>
          )}
        </div>
      ))}
    </div>
  );
}
