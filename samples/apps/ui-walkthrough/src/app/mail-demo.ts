// The sample's mail line: everything lands in memory, and one address is a mailbox that does not
// exist any more, so a broadcast can show a mail that came back.

import { createInMemoryTransport } from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { TENANT_ADMIN_EMAIL } from "./auth-constants";

const GONE_ADDRESS = "ausgezogen@hv-berger.example";

const memory = createInMemoryTransport();

export const demoMailTransport = {
  sent: memory.sent,
  async send(message: Parameters<typeof memory.send>[0]): Promise<void> {
    if (message.to === GONE_ADDRESS) throw new Error("mailbox does not exist");
    await memory.send(message);
  },
};

// People whose mailbox is gone; the broadcast seed fills it.
export const peopleWithGoneMailbox = new Set<string>();

export const demoResolveEmail = async (userId: string): Promise<string> =>
  peopleWithGoneMailbox.has(userId) ? GONE_ADDRESS : TENANT_ADMIN_EMAIL;
