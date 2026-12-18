import * as z from "zod";
import { DELIVERY_ATTEMPT_HEADER, type FeedbackOutcome } from "../delivery/index.ts";

const scalewayEventSchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  email_headers: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
  blocklist_type: z.string().optional(),
});

export type ScalewayMailEvent = z.infer<typeof scalewayEventSchema>;

export type MailFeedbackMapping = {
  readonly outcome: FeedbackOutcome;
  readonly blocksAddress: boolean;
};

export type ScalewayEventParse =
  | { readonly kind: "parsed"; readonly event: ScalewayMailEvent }
  // `problems` holds Zod paths and codes only: the payload carries recipient addresses.
  | { readonly kind: "unreadable"; readonly problems: readonly string[] };

export function parseScalewayEvent(message: string): ScalewayEventParse {
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return { kind: "unreadable", problems: ["invalid_json"] };
  }
  const parsed = scalewayEventSchema.safeParse(json);
  if (parsed.success) return { kind: "parsed", event: parsed.data };
  return {
    kind: "unreadable",
    problems: parsed.error.issues.map((issue) => `${issue.path.join(".")}:${issue.code}`),
  };
}

const ATTEMPT_HEADER_LOWERCASE = DELIVERY_ATTEMPT_HEADER.toLowerCase();

export function attemptIdOf(event: ScalewayMailEvent): string | undefined {
  const header = event.email_headers?.find((h) => h.key.toLowerCase() === ATTEMPT_HEADER_LOWERCASE);
  return header !== undefined && z.string().uuid().safeParse(header.value).success
    ? header.value
    : undefined;
}

export function mapScalewayEvent(event: ScalewayMailEvent): MailFeedbackMapping | undefined {
  switch (event.type) {
    case "email_delivered":
      return { outcome: "delivered", blocksAddress: false };
    case "email_mailbox_not_found":
      return { outcome: "undeliverable", blocksAddress: true };
    // A drop can also be a rejection for content or policy, so it must not block the address.
    case "email_dropped":
      return { outcome: "undeliverable", blocksAddress: false };
    case "email_blocklisted":
      if (event.blocklist_type === "mailbox_not_found") {
        return { outcome: "undeliverable", blocksAddress: true };
      }
      if (event.blocklist_type === "mailbox_full") {
        return { outcome: "mailbox_full", blocksAddress: false };
      }
      return undefined;
    case "email_spam":
      return { outcome: "spam", blocksAddress: false };
    default:
      return undefined;
  }
}
