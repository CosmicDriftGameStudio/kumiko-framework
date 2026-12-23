/**
 * A port for a test server on all addresses that requests reach through 127.0.0.1. With port 0
 * macOS may hand such a server a port that another program already holds on 127.0.0.1; that
 * program then answers instead. The other way round is possible too, so both must be free.
 */
export async function freeLoopbackPort(): Promise<number> {
  for (;;) {
    const port = await openAndClose({ hostname: "127.0.0.1", port: 0 });
    try {
      return await openAndClose({ port });
    } catch {
      // Taken on another address: try the next one.
    }
  }
}

async function openAndClose(address: { hostname?: string; port: number }): Promise<number> {
  const probe = Bun.serve({ ...address, fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  if (port === undefined) throw new Error("the probe server got no port");
  return port;
}
