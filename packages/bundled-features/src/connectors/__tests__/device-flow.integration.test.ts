import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  colleagueOf,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  CONNECTOR_CLIENT_ID,
  CONNECTOR_ROUTE_PATHS,
  ConnectorHandlers,
  ConnectorQueries,
  DEFAULT_CONNECTORS_BASE_PATH,
  DEVICE_CODE_GRANT_TYPE,
} from "../constants.ts";
import { hashDeviceSecret } from "../hash.ts";
import { deviceTable } from "../schema/device.ts";
import {
  pairConnectorDevice,
  postForm,
  runConnectorJobs,
  uploadConnectorFile,
} from "../testing.ts";
import { answerOf, connectorsOf, connectorsSuite } from "./connectors-stack.ts";

const START_PATH = `${DEFAULT_CONNECTORS_BASE_PATH}${CONNECTOR_ROUTE_PATHS.deviceAuthorization}`;
const TOKEN_PATH = `${DEFAULT_CONNECTORS_BASE_PATH}${CONNECTOR_ROUTE_PATHS.token}`;
const CLIENT = { client_id: CONNECTOR_CLIENT_ID };
const UNKNOWN_CODE = "ZZZZ-ZZZZ";

const { stack, pair } = connectorsSuite();
const limited = connectorsSuite({
  trustedProxyHops: 1,
  pairingLimits: { maxOpenPerIp: 3, maxOpenTotal: 4 },
});
const customRoutes = connectorsSuite({
  basePath: "/sync",
  verificationUri: "https://app.example/admin/connector-pair",
});
const bareStack = setupTestStackForSuite(() => ({ features: [] }));

type Started = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
};

const check = (userCode: string, user = userOfNewTenant()) =>
  stack.http.write(ConnectorHandlers.checkDevice, { userCode }, user);
const preview = (userCode: string, user = userOfNewTenant()) =>
  stack.http.query(ConnectorQueries.pendingRequest, { userCode }, user);

async function startPairing(admin = userOfNewTenant()) {
  const response = await postForm(stack, START_PATH, CLIENT);
  const started: Started = await response.json();
  const userCode = started.user_code;
  const pollResponse = () =>
    postForm(stack, TOKEN_PATH, {
      ...CLIENT,
      grant_type: DEVICE_CODE_GRANT_TYPE,
      device_code: started.device_code,
    });
  const confirm = (name: string, user = admin, typedCode = userCode) =>
    stack.http.write(ConnectorHandlers.approveDevice, { userCode: typedCode, name }, user);
  return {
    response,
    started,
    userCode,
    admin,
    pollResponse,
    confirm,
    poll: async () => answerOf(await pollResponse()),
    checkBy: async (user = admin) =>
      expect(await outcomeOf(await check(userCode, user))).toBe("200"),
    /** Check and confirm, the two steps of the pairing screen. */
    async approve(name = "Office server", typedCode = userCode): Promise<string> {
      expect(await outcomeOf(await check(typedCode, admin))).toBe("200");
      const confirmed = await confirm(name, admin, typedCode);
      const { data }: { data: { connectorId: string } } = await confirmed.json();
      return data.connectorId;
    },
    connectorNames: async () => (await connectorsOf(stack, admin)).map(({ name }) => name),
  };
}

const PENDING = { status: 400, error: "authorization_pending" };
const INVALID_GRANT = { status: 400, error: "invalid_grant" };
const GRANTED = {
  status: 200,
  access_token: expect.stringMatching(/^ksat_/),
  token_type: "Bearer",
};

describe("connectors device flow", () => {
  test("a confirmed pairing hands out the token once and stores only its hash", async () => {
    const pairing = await startPairing();
    expect(pairing.response.status).toBe(200);
    expect(pairing.response.headers.get("cache-control")).toBe("no-store");
    expect(pairing.userCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(pairing.started).toMatchObject({ expires_in: 600, interval: 5 });
    expect(await pairing.poll()).toEqual(PENDING);

    const connectorId = await pairing.approve("Warehouse PC");
    const response = await pairing.pollResponse();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const granted = await answerOf(response);
    expect(granted).toEqual(GRANTED);
    expect(await pairing.poll()).toEqual(INVALID_GRANT);

    const token = String(granted["access_token"]);
    const devices = await selectMany(stack.db, deviceTable, { tokenHash: hashDeviceSecret(token) });
    expect(devices).toEqual([expect.objectContaining({ connectorId })]);
    expect(JSON.stringify(devices)).not.toContain(token);
    expect(await connectorsOf(stack, pairing.admin)).toEqual([
      expect.objectContaining({ id: connectorId, name: "Warehouse PC", status: "active" }),
    ]);
  });

  test("a connector revoked before the satellite collected its token gets none", async () => {
    const pairing = await startPairing();
    const connectorId = await pairing.approve();
    await stack.http.writeOk(ConnectorHandlers.revoke, { id: connectorId }, pairing.admin);
    expect(await pairing.poll()).toEqual(INVALID_GRANT);
    expect(await selectMany(stack.db, deviceTable, { connectorId })).toEqual([]);
  });

  test("the user code is accepted as typed: lower case, no dash, I/L/O read as 1/0", async () => {
    const pairing = await startPairing();
    const lowerCase = pairing.userCode.replace("-", " ").toLowerCase();
    await pairing.approve("Typed", lowerCase.replaceAll("1", "l").replaceAll("0", "o"));
    expect(await pairing.poll()).toEqual(GRANTED);
  });

  test("polling faster than the interval answers slow_down and widens the interval", async () => {
    const pairing = await startPairing();
    await pairing.poll();
    expect(await pairing.poll()).toEqual({ status: 400, error: "slow_down" });
    // Longer than the first interval of 5 seconds, shorter than the widened one.
    stack.clock?.advance({ seconds: 6 });
    expect(await pairing.poll()).toEqual({ status: 400, error: "slow_down" });
    stack.clock?.advance({ seconds: 16 });
    expect(await pairing.poll()).toEqual(PENDING);
  });

  test("a code expires after 600 seconds, for the device and for the admin", async () => {
    const pairing = await startPairing();
    await pairing.checkBy();
    stack.clock?.advance({ seconds: 601 });
    expect(await pairing.poll()).toEqual({ status: 400, error: "expired_token" });
    expect(await outcomeOf(await pairing.confirm("Late"))).toBe("422 invalid_user_code");
  });

  test("a confirmation needs a check by the same admin in the last 5 minutes", async () => {
    const pairing = await startPairing();
    expect(await outcomeOf(await pairing.confirm("Unchecked"))).toBe("422 invalid_user_code");

    await pairing.checkBy(colleagueOf(pairing.admin));
    expect(await outcomeOf(await pairing.confirm("Other admin"))).toBe("422 invalid_user_code");

    await pairing.checkBy();
    stack.clock?.advance({ seconds: 301 });
    expect(await outcomeOf(await pairing.confirm("Stale"))).toBe("422 invalid_user_code");

    await pairing.checkBy();
    expect(await outcomeOf(await pairing.confirm("Checked"))).toBe("200");
    expect(await pairing.connectorNames()).toEqual(["Checked"]);
  });

  test("a confirmation in the last seconds of the code is still collected afterwards", async () => {
    const pairing = await startPairing();
    stack.clock?.advance({ seconds: 595 });
    await pairing.approve();
    stack.clock?.advance({ seconds: 30 });
    expect(await pairing.poll()).toEqual(GRANTED);
  });

  test("only a TenantAdmin can confirm, and an unknown code claims nothing", async () => {
    const pairing = await startPairing();
    const { admin, confirm } = pairing;
    const intruder = await confirm("Intruder", colleagueOf(admin, ["User"]));
    expect(await outcomeOf(intruder)).toBe("403 access_denied");
    const nobody = await confirm("Nobody", admin, UNKNOWN_CODE);
    expect(await outcomeOf(nobody)).toBe("422 invalid_user_code");
    expect(await pairing.poll()).toEqual(PENDING);
    expect(await pairing.connectorNames()).toEqual([]);
  });

  test("two pairings yield two independent connectors", async () => {
    const first = await pair("First");
    const second = await pair("Second", first.admin);
    expect(first.token).not.toBe(second.token);
    expect(first.connectorId).not.toBe(second.connectorId);
  });

  test("parallel polls of one confirmed pairing redeem exactly one token", async () => {
    const pairing = await startPairing();
    const connectorId = await pairing.approve();
    const answers = await Promise.all(Array.from({ length: 8 }, pairing.poll));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(answers.filter(({ error }) => error === "invalid_grant")).toHaveLength(7);
    expect(await selectMany(stack.db, deviceTable, { connectorId })).toHaveLength(1);
  });

  test("a code confirmed twice at once creates one connector and one winner", async () => {
    const pairing = await startPairing();
    await pairing.checkBy();
    const responses = await Promise.all(["Left", "Right"].map((name) => pairing.confirm(name)));
    expect(responses.filter(({ ok }) => ok)).toHaveLength(1);
    expect(await pairing.connectorNames()).toHaveLength(1);
  });
});

describe("OAuth client errors", () => {
  const basicAuth = (credentials: string) =>
    stack.app.request(START_PATH, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${credentials}`,
      },
      body: "",
    });
  const base64 = (text: string) => Buffer.from(text).toString("base64");
  const INVALID_CLIENT = { status: 401, error: "invalid_client" };

  test("a wrong client_id is 401, and Basic auth carries the client", async () => {
    const wrongClient = await postForm(stack, START_PATH, { client_id: "someone-else" });
    expect(await answerOf(wrongClient)).toEqual(INVALID_CLIENT);
    expect((await basicAuth(base64("kumiko-satellite:"))).status).toBe(200);
    expect(await answerOf(await basicAuth(base64("%E0%A4%A:")))).toEqual(INVALID_CLIENT);
    expect(await answerOf(await basicAuth("!!!not-base64!!!"))).toEqual(INVALID_CLIENT);
  });

  test.each([
    ["a wrong grant", "password", "unsupported_grant_type"],
    ["a device code never issued", DEVICE_CODE_GRANT_TYPE, "invalid_grant"],
  ])("%s is 400", async (_name, grant_type, error) => {
    const form = { client_id: "kumiko-satellite", grant_type, device_code: "never-issued" };
    expect(await answerOf(await postForm(stack, TOKEN_PATH, form))).toEqual({ status: 400, error });
  });
});

describe("the pairing screen's first step", () => {
  async function refusalOf(response: Response) {
    const { error }: { error?: { code: string; message: string } } = await response.json();
    return { status: response.status, code: error?.code, message: error?.message };
  }

  test("a pending code shows when and from where it was requested", async () => {
    const { userCode, admin } = await startPairing();
    const now = stack.clock?.now();
    const request = await stack.http.queryOk<Record<string, string>>(
      ConnectorQueries.pendingRequest,
      { userCode: userCode.toLowerCase() },
      admin,
    );
    const toTheSecond = (instant?: { toString(): string }) => String(instant).slice(0, 19);
    expect(request["requestedAt"]).toStartWith(toTheSecond(now));
    expect(request["expiresAt"]).toStartWith(toTheSecond(now?.add({ seconds: 600 })));
    expect(request["requestIp"]).not.toBe("");
    expect(request["requestIp"]).toBeString();
  });

  test("an open code passes the check and is returned normalized", async () => {
    const { userCode, admin } = await startPairing();
    const typed = { userCode: userCode.toLowerCase() };
    const checked = await stack.http.writeOk(ConnectorHandlers.checkDevice, typed, admin);
    expect(checked).toEqual({ userCode });
  });

  test.each([
    ["preview", preview],
    ["check", check],
  ])("%s: expired, confirmed and unknown codes answer the same error", async (_name, ask) => {
    const confirmed = await startPairing();
    await confirmed.approve();
    const late = await startPairing();
    const unknown = await refusalOf(await ask(UNKNOWN_CODE));
    expect(unknown.status).toBe(422);
    expect(await refusalOf(await ask(confirmed.userCode))).toEqual(unknown);
    stack.clock?.advance({ seconds: 601 });
    expect(await refusalOf(await ask(late.userCode))).toEqual(unknown);
  });

  test.each([
    ["preview", preview],
    ["check", check],
  ])("%s: a non-admin is rejected", async (_name, ask) => {
    const { userCode, admin } = await startPairing();
    expect((await ask(userCode, colleagueOf(admin, ["User"]))).status).toBe(403);
  });
});

describe("connectors verification URI", () => {
  test("defaults to the pairing screen's URL on the address the satellite reached", async () => {
    const { started, userCode } = await startPairing();
    expect(started).toMatchObject({
      verification_uri: "http://localhost/connector-pair",
      verification_uri_complete: `http://localhost/connector-pair?userCode=${userCode}`,
    });
  });

  test("APP_BASE_URL wins over the request address", async () => {
    await withEnv({ APP_BASE_URL: "https://app.example/some/path" }, async () => {
      const { started } = await startPairing();
      expect(started.verification_uri).toBe("https://app.example/connector-pair");
    });
  });

  test("the verificationUri option wins over the default", async () => {
    const path = `/sync${CONNECTOR_ROUTE_PATHS.deviceAuthorization}`;
    const started: Started = await (await postForm(customRoutes.stack, path, CLIENT)).json();
    expect(started.verification_uri).toBe("https://app.example/admin/connector-pair");
  });
});

describe("pairing requests per network address", () => {
  const SLOW_DOWN = { status: 429, error: "slow_down" };
  const startFrom = (ip: string) =>
    limited.stack.app.request(START_PATH, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip },
      body: new URLSearchParams(CLIENT).toString(),
    });
  async function openFrom(...addresses: string[]): Promise<Started[]> {
    const started: Started[] = [];
    for (const ip of addresses) {
      const response = await startFrom(ip);
      expect(response.status).toBe(200);
      started.push(await response.json());
    }
    return started;
  }
  const expireAllRequests = () => limited.stack.clock?.advance({ seconds: 601 });
  beforeEach(expireAllRequests);

  test("a fourth open request of an address is refused, a confirmed one makes room", async () => {
    const ip = "198.51.100.1";
    const [first] = await openFrom(ip, ip, ip);
    const refused = await startFrom(ip);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await answerOf(refused)).toEqual(SLOW_DOWN);

    const { http } = limited.stack;
    const admin = userOfNewTenant();
    const userCode = first?.user_code;
    await http.writeOk(ConnectorHandlers.checkDevice, { userCode }, admin);
    await http.writeOk(ConnectorHandlers.approveDevice, { userCode, name: "Office" }, admin);
    await openFrom(ip);
  });

  test("an expired request frees its place", async () => {
    const ip = "198.51.100.1";
    await openFrom(ip, ip, ip);
    expect((await startFrom(ip)).status).toBe(429);
    expireAllRequests();
    await openFrom(ip);
  });

  test("fresh addresses of one /64 share one set of open requests", async () => {
    await openFrom("2001:db8:1:2::1", "2001:db8:1:2::2", "2001:db8:1:2:aaaa::3");
    const refused = await startFrom("2001:db8:1:2:ffff:ffff:ffff:ffff");
    expect(await answerOf(refused)).toEqual(SLOW_DOWN);
    await openFrom("2001:db8:1:3::1");
  });

  test("the overall cap refuses a start although the address has places left", async () => {
    await openFrom("198.51.100.1", "203.0.113.1", "192.0.2.1", "2001:db8:1:2::1");
    expect(await answerOf(await startFrom("2001:db8:9:9::1"))).toEqual(SLOW_DOWN);
  });

  // Only loopback itself is called local, not the rest of ::/64.
  test.each([
    ["::1", "::1", "connectors.pair.request.ipLocal"],
    ["127.0.0.1", "127.0.0.1", "connectors.pair.request.ipLocal"],
    ["::2", "::/64", undefined],
    ["203.0.113.7", "203.0.113.0/24", undefined],
  ])("a request from %s is shown as %s", async (ip, requestIp, requestIpLocal) => {
    const [started] = await openFrom(ip);
    const shown = await limited.stack.http.queryOk<Record<string, string>>(
      ConnectorQueries.pendingRequest,
      { userCode: started?.user_code },
      userOfNewTenant(),
    );
    expect(shown["requestIp"]).toBe(requestIp);
    expect(shown["requestIpLocal"]).toBe(requestIpLocal);
  });
});

describe("connectors across tenants", () => {
  test("each tenant sees only its own connectors, with version and last-seen", async () => {
    const deviceA = await pair("Tenant A server");
    const adminB = userOfNewTenant();
    await deviceA.beat(undefined, "9.9.9");
    expect((await deviceA.row())?.reportedVersion).toBe("9.9.9");
    expect(await connectorsOf(stack, adminB)).toEqual([]);

    const deviceB = await pair("Tenant B server", adminB);
    const idsOf = async (user: typeof adminB) =>
      (await connectorsOf(stack, user)).map(({ id }) => id);
    expect(await idsOf(adminB)).toEqual([deviceB.connectorId]);
    expect(await idsOf(deviceA.admin)).toEqual([deviceA.connectorId]);
  });

  test("a tenant cannot revoke another tenant's connector, whose token keeps working", async () => {
    const device = await pair();
    const target = { id: device.connectorId };
    const refused = await stack.http.write(ConnectorHandlers.revoke, target, userOfNewTenant());
    expect(refused.status).toBeGreaterThanOrEqual(400);
    await device.deliver("a/file.bin");
  });
});

describe("connector testing helpers", () => {
  test("reach routes mounted under a custom basePath", async () => {
    const basePath = "/sync";
    const admin = userOfNewTenant();
    await expect(pairConnectorDevice(customRoutes.stack, admin)).rejects.toThrow("basePath");
    const { token } = await pairConnectorDevice(customRoutes.stack, admin, { basePath });
    const file = { path: "a.csv", bytes: new TextEncoder().encode("Q-2\n") };
    const sent = await uploadConnectorFile(customRoutes.stack, token, file, { basePath });
    expect(sent.status).toBe(201);
  });

  test("name what a stack without connector routes or without a job lane is missing", async () => {
    await expect(pairConnectorDevice(bareStack, userOfNewTenant())).rejects.toThrow(
      "createConnectorRoutes()",
    );
    await expect(runConnectorJobs(bareStack)).rejects.toThrow("consumerLane");
  });
});
