import { describe, expect, mock, test } from "bun:test";
import {
  createSseBroker,
  type LocalSseBroker,
  type SseEvent,
  shouldInvalidateListener,
} from "../sse-broker.ts";

type Listener = Parameters<typeof shouldInvalidateListener>[0];
type Scope = Parameters<typeof shouldInvalidateListener>[1];

const EVENT: SseEvent = { type: "user.created", data: { id: 1 } };

describe("channels", () => {
  test("count their clients and deliver to all of them, to no other channel", () => {
    const broker = createSseBroker();
    const sends = [mock(), mock()];
    const sendOther = mock();
    for (const send of sends) broker.addClient("users", send, mock());
    broker.addClient("other", sendOther, mock());

    expect(broker.getClientCount("users")).toBe(2);
    expect(broker.getClientCount("other")).toBe(1);
    expect(broker.getTotalClientCount()).toBe(3);

    broker.pushToChannel("users", EVENT);
    expect(sends.map((send) => send.mock.calls)).toEqual([[[EVENT]], [[EVENT]]]);
    expect(sendOther).not.toHaveBeenCalled();
  });

  test("removeClient stops delivery", () => {
    const broker = createSseBroker();
    const send = mock();
    broker.removeClient("ch", broker.addClient("ch", send, mock()));
    broker.pushToChannel("ch", EVENT);
    expect(send).not.toHaveBeenCalled();
    expect(broker.getClientCount("ch")).toBe(0);
  });

  test("a push to an empty channel and a removal from an unknown one do nothing", () => {
    const broker = createSseBroker();
    expect(() => broker.pushToChannel("empty", EVENT)).not.toThrow();
    expect(() => broker.removeClient("unknown", "fake-id")).not.toThrow();
    expect(broker.getClientCount("empty")).toBe(0);
    expect(broker.getClientCount("unknown")).toBe(0);
  });
});

describe("access invalidation", () => {
  function accessInvalidation(broker: LocalSseBroker = createSseBroker()) {
    const { subscribeAccessInvalidation: subscribe, publishAccessInvalidation: publish } = broker;
    if (!subscribe || !publish) throw new Error("the broker must implement access invalidation");
    return { subscribe, publish };
  }

  test("fires every listener of that user and none of another", () => {
    const { subscribe, publish } = accessInvalidation();
    const [first, second, otherUser] = [mock(), mock(), mock()];
    subscribe("user-a", first);
    subscribe("user-a", second);
    subscribe("user-b", otherUser);
    publish("user-a");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(otherUser).not.toHaveBeenCalled();
    expect(() => publish("nobody-listening")).not.toThrow();
  });

  test("the returned closure unsubscribes", () => {
    const { subscribe, publish } = accessInvalidation();
    const onInvalidate = mock();
    subscribe("user-a", onInvalidate)();
    publish("user-a");
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  test("a fired listener can unsubscribe itself without skipping other listeners", () => {
    const { subscribe, publish } = accessInvalidation();
    let unsubscribeSelf: () => void = () => {};
    const self = mock(() => unsubscribeSelf());
    const other = mock();
    unsubscribeSelf = subscribe("user-a", self);
    subscribe("user-a", other);
    publish("user-a");
    expect(self).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
  });

  // A listener without credentials always closes (fail-closed). all-except-session is a keep-list,
  // not a kill-list: a session revoked earlier through an eventless path must still close.
  const LISTENERS: Record<string, Listener | undefined> = {
    "sid-1": { sid: "sid-1" },
    "sid-2": { sid: "sid-2" },
    "tok-1": { patTokenId: "tok-1" },
    "tok-2": { patTokenId: "tok-2" },
    "no credentials": {},
    "no argument": undefined,
  };
  const ALL = Object.keys(LISTENERS);
  const CREDENTIALLESS = ["no credentials", "no argument"];

  test.each<[string, Scope | undefined, string[]]>([
    ["no scope closes all", undefined, ALL],
    ["user closes all", { kind: "user" }, ALL],
    [
      "all-except-session spares only the exact kept sid",
      { kind: "all-except-session", keptSessionId: "sid-1" },
      ALL.filter((name) => name !== "sid-1"),
    ],
    [
      "sessions closes the matching sid, no other sid and no PAT",
      { kind: "sessions", sessionIds: ["sid-1"] },
      ["sid-1", ...CREDENTIALLESS],
    ],
    [
      "pat-tokens closes the matching token, no other token and no session",
      { kind: "pat-tokens", tokenIds: ["tok-1"] },
      ["tok-1", ...CREDENTIALLESS],
    ],
  ])("scope: %s", (_label, scope, expected) => {
    const { subscribe, publish } = accessInvalidation();
    const closed: string[] = [];
    for (const [name, listener] of Object.entries(LISTENERS)) {
      subscribe("user-a", () => closed.push(name), listener);
    }
    publish("user-a", scope);
    expect(closed).toEqual(expected);

    const decided = ALL.filter((name) =>
      shouldInvalidateListener(LISTENERS[name] ?? {}, scope ?? { kind: "user" }),
    );
    expect(decided).toEqual(expected);
  });
});
