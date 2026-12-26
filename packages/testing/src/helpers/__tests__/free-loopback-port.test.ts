import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Server } from "node:net";
import { freeLoopbackPort } from "../free-loopback-port";

const listen = Server.prototype.listen;
let spy: { mockRestore: () => void } | undefined;
afterEach(() => spy?.mockRestore());

/** The first bind on all addresses fails with `code`; the next ones take any free port, because the
 *  picked one may really be in use on a busy machine. */
function failFirstBindOnAllAddresses(code: string) {
  const hosts: string[] = [];
  spy = spyOn(Server.prototype, "listen").mockImplementation(function (
    this: Server,
    ...args: unknown[]
  ) {
    const { host } = Object(args[0]);
    hosts.push(host);
    if (host === "0.0.0.0" && hosts.filter((seen) => seen === host).length === 1) {
      process.nextTick(() => this.emit("error", Object.assign(new Error(code), { code })));
      return this;
    }
    if (host === "0.0.0.0") return Reflect.apply(listen, this, [{ host, port: 0 }, args[1]]);
    return Reflect.apply(listen, this, args);
  });
  return hosts;
}

describe("freeLoopbackPort", () => {
  test("tries the next port while the picked one is taken", async () => {
    const hosts = failFirstBindOnAllAddresses("EADDRINUSE");
    expect(await freeLoopbackPort()).toBeGreaterThan(0);
    expect(hosts).toEqual(["127.0.0.1", "0.0.0.0", "127.0.0.1", "0.0.0.0"]);
  });

  test("throws any other bind error instead of retrying", async () => {
    const hosts = failFirstBindOnAllAddresses("EACCES");
    await expect(freeLoopbackPort()).rejects.toThrow("EACCES");
    expect(hosts).toEqual(["127.0.0.1", "0.0.0.0"]);
  });
});
