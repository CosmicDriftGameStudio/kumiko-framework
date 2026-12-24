import { createServer } from "node:net";

/**
 * A port for a test server on all addresses that requests reach through 127.0.0.1. With port 0
 * macOS may hand such a server a port that another program already holds on 127.0.0.1; that
 * program then answers instead. The other way round is possible too, so both must be free.
 */
export async function freeLoopbackPort(): Promise<number> {
  for (;;) {
    const port = await openAndClose("127.0.0.1", 0);
    try {
      return await openAndClose("0.0.0.0", port);
    } catch (error) {
      if (!isAddressInUse(error)) throw error;
    }
  }
}

function isAddressInUse(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}

// node:net, not Bun.serve: Bun reports every failed bind as EADDRINUSE.
function openAndClose(host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ host, port }, () => {
      const address = probe.address();
      probe.close(() => {
        if (address !== null && typeof address === "object") resolve(address.port);
        else reject(new Error("the probe server got no port"));
      });
    });
  });
}
