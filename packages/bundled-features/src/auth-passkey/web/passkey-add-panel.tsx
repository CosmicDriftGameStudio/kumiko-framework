import { useDispatcher, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { formatDeviceLabel, parseUserAgent } from "../../sessions/web/index.ts";
import { isPasskeySupported, registerPasskey } from "./passkey-client.ts";

type PanelStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "success" }
  | { readonly kind: "error"; readonly messageKey: string };

export function suggestPasskeyName(userAgent: string | null): string | null {
  return formatDeviceLabel(parseUserAgent(userAgent));
}

function currentUserAgent(): string | null {
  return typeof navigator === "undefined" ? null : navigator.userAgent;
}

// Custom only because navigator.credentials has no declarative counterpart; list, rename and delete are declarative screens.
export function PasskeyAddPanel(): ReactNode {
  const t = useTranslation();
  const { Field, Input, Button, Text } = usePrimitives();
  const dispatcher = useDispatcher();
  const [name, setName] = useState(
    () => suggestPasskeyName(currentUserAgent()) ?? t("auth.passkey.add.defaultName"),
  );
  const [status, setStatus] = useState<PanelStatus>({ kind: "idle" });

  const onAdd = (): void => {
    void (async () => {
      setStatus({ kind: "busy" });
      const result = await registerPasskey(dispatcher, name.trim());
      if (result.kind === "cancelled") {
        setStatus({ kind: "idle" });
      } else if (result.kind === "success") {
        setStatus({ kind: "success" });
      } else {
        setStatus({
          kind: "error",
          messageKey:
            result.error.reason === "passkey_unsupported"
              ? "auth.passkey.add.unsupported"
              : "auth.passkey.add.failed",
        });
      }
    })();
  };

  const busy = status.kind === "busy";
  return (
    <div className="flex flex-col gap-4">
      <Field id="passkey-add-name" label={t("auth.passkey.add.name")} required>
        <Input
          kind="text"
          id="passkey-add-name"
          name="passkey-add-name"
          value={name}
          onChange={setName}
          disabled={busy}
          required
        />
      </Field>
      <Text>{t("auth.passkey.add.hint")}</Text>
      {status.kind === "success" && <Text>{t("auth.passkey.add.success")}</Text>}
      {status.kind === "error" && <Text>{t(status.messageKey)}</Text>}
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          disabled={busy || name.trim() === "" || !isPasskeySupported()}
          onClick={onAdd}
        >
          {t("auth.passkey.add.submit")}
        </Button>
      </div>
    </div>
  );
}
