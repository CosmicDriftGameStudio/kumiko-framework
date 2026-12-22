// The sample's mail line: everything lands in memory. One address is a mailbox that does not exist
// any more: the broadcast seed reports its mail as came back, the way a mail provider would.

import { createInMemoryTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { TENANT_ADMIN_EMAIL } from "./auth-constants";

const GONE_ADDRESS = "ausgezogen@hv-berger.example";

const memory = createInMemoryTransport();

export const demoMailTransport = memory;

// People whose mailbox is gone; the broadcast seed fills it.
export const peopleWithGoneMailbox = new Set<string>();

export const demoResolveEmail = async (userId: string): Promise<string> =>
  peopleWithGoneMailbox.has(userId) ? GONE_ADDRESS : TENANT_ADMIN_EMAIL;
