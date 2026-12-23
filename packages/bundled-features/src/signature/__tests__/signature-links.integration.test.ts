// The signing link: who gets it, how often it works, and that a refusal tells nothing.
import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { signSignatureLinkToken } from "../grant.ts";
import {
  SIGNATURE_MAX_LINK_OPENS,
  SignatureEvents,
  SignatureHandlers,
  SignatureJobs,
} from "../web/constants.ts";
import {
  anonymously,
  DRAWN,
  deliveries,
  LINK_SECRET,
  linkHolder,
  printServiceForSuite,
  signatureApp,
  signaturesOf,
} from "./signature-stage.ts";

const INVALID_LINK = "422 invalid_or_expired_link";
const { openByLink, signByLink } = SignatureHandlers;

// Stands in for the mail an app writes in deliverLink.
const mailEntity = createEntity({
  name: "mail",
  table: "signature_test_mails",
  fields: {
    signerId: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
});
const { executor: mailExecutor, table: mailTable } = createEntityExecutor(mailEntity);
const mailFeature = defineFeature("signature-test-mail", (r) => {
  r.entity(mailEntity);
  r.writeHandler({
    name: "enqueue",
    schema: z.object({ signerId: z.string() }),
    handler: async (event, ctx) => mailExecutor.create(event.payload, event.user, ctx.db),
    access: { roles: ["TenantAdmin"] },
  });
});
const rejectedSigners = new Set<string>();

printServiceForSuite();
const stack = setupTestStackForSuite(() =>
  signatureApp(
    {
      deliverLink: async (ctx, delivery) => {
        const { signerId } = delivery;
        deliveries.set(signerId, delivery);
        const mail = await ctx.dispatch.write("signature-test-mail:write:enqueue", { signerId });
        if (!mail.isSuccess) throw new Error(mail.error.message);
        if (rejectedSigners.has(signerId)) throw new Error("the mail provider rejected it");
      },
    },
    [mailFeature],
  ),
);
const holder = linkHolder(stack);

async function requestTo<const Names extends readonly string[]>(names: Names) {
  const signatures = signaturesOf(stack);
  return { ...signatures, ...(await signatures.request(names)) };
}

describe("a new link", () => {
  test("goes to the signer, never to the user who issued it", async () => {
    const { signerIds, user } = await requestTo(["Ada"]);
    const [signerId] = signerIds;
    const issued = await stack.http.writeOk(SignatureHandlers.issueLink, { signerId }, user);
    expect(issued).toEqual({ signerId, linkSentAt: expect.any(String) });
    expect(deliveries.get(signerId)).toMatchObject({
      email: "signer0@example.test",
      issuedBy: { id: user.id },
      url: expect.stringMatching(/^https:\/\/app\.example\/sign#.+/),
    });
    expect(await selectMany(stack.db, mailTable, { signerId })).toHaveLength(1);
  });

  test("replaces the old one", async () => {
    const { link, signerIds } = await requestTo(["Ada"]);
    const oldToken = await link(signerIds[0]);
    const newToken = await link(signerIds[0]);
    expect(await holder.open(oldToken)).toBe(INVALID_LINK);
    expect(await holder.open(newToken)).toBe("200");
  });

  test("that cannot be delivered leaves no mail behind, and the old one works", async () => {
    const { link, signerIds, storedSigner, user } = await requestTo(["Ada"]);
    const [signerId] = signerIds;
    const token = await link(signerId);
    const before = await storedSigner(signerId);
    rejectedSigners.add(signerId);
    // Outside dev and test the answer does not carry the cause.
    const failed = await stack.http.writeErr(SignatureHandlers.issueLink, { signerId }, user);
    expect(failed).toMatchObject({
      httpStatus: 500,
      code: "internal_error",
      message: "internal error",
    });
    expect(deliveries.get(signerId)?.url).not.toContain(token);
    expect(await selectMany(stack.db, mailTable, { signerId })).toHaveLength(1);
    const { linkAnchor, linkSentAt } = await storedSigner(signerId);
    expect([linkAnchor, String(linkSentAt)]).toEqual([
      before.linkAnchor,
      String(before.linkSentAt),
    ]);
    expect(await holder.open(token)).toBe("200");
  });
});

describe("a link", () => {
  test("that is forged, foreign, revoked, expired or used up is refused the same way", async () => {
    const signatures = await requestTo(["Ada", "Grace", "Alan", "Linus"]);
    const { link, outcome, storedSigner, user } = signatures;
    const [ada, revokedFor, signedFor, usedUpFor] = signatures.signerIds;
    const revoked = await link(revokedFor);
    expect(await outcome(SignatureHandlers.revokeLink, { signerId: revokedFor })).toBe("200");
    const signed = await link(signedFor);
    expect(await holder.sign(signed)).toBe("200");
    const usedUp = await link(usedUpFor);
    for (let opened = 0; opened < SIGNATURE_MAX_LINK_OPENS; opened++) {
      expect(await holder.open(usedUp)).toBe("200");
    }
    const { viewCount } = await storedSigner(usedUpFor);
    expect(viewCount).toBe(SIGNATURE_MAX_LINK_OPENS);

    await link(ada);
    const { linkAnchor } = await storedSigner(ada);
    const now = Temporal.Now.instant();
    const adas = { tenantId: user.tenantId, signerId: ada, linkAnchor, secret: LINK_SECRET, now };
    const expiredAt = now.subtract({ hours: 24 * 30 });
    const tokens = [
      `${ada}.1.deadbeef`,
      signSignatureLinkToken({ ...adas, secret: `${LINK_SECRET}-of-another-app` }).token,
      signSignatureLinkToken({ ...adas, now: expiredAt }).token,
      revoked,
      signed,
      "garbage",
    ];
    const answers = [await anonymously(stack, openByLink, { token: usedUp })];
    for (const token of tokens) {
      answers.push(await anonymously(stack, openByLink, { token }));
      answers.push(await anonymously(stack, signByLink, { token, imagePngBase64: DRAWN }));
    }
    // Everything a caller could tell apart: only the id and the time of the call may differ.
    const visible = await Promise.all(
      answers.map(async (answer) => {
        const body = JSON.stringify(await answer.json(), (key, value) =>
          key === "requestId" || key === "timestamp" ? undefined : value,
        );
        return `${answer.status} ${body}`;
      }),
    );
    expect([...new Set(visible)]).toEqual([
      expect.stringMatching(/^422 .*"invalid_or_expired_link"/),
    ]);
    expect(await storedSigner(ada)).toMatchObject({ viewCount: 0, status: "pending" });
    // The same token with the right secret and date works, so each was refused for its flaw.
    expect(await holder.open(signSignatureLinkToken(adas).token)).toBe("200");
  });

  test("signs once, even when it is used twice at the same time", async () => {
    const signatures = await requestTo(["Ada", "Grace"]);
    const [ada] = signatures.signerIds;
    const token = await signatures.link(ada);
    const outcomes = await Promise.all([holder.sign(token), holder.sign(token)]);
    expect(outcomes.sort()).toEqual(["200", INVALID_LINK]);
    expect(await signatures.storedSigner(ada)).toMatchObject({ status: "signed" });
    expect(await signatures.files({ mimeType: "image/png" })).toHaveLength(1);
    const request = await signatures.storedRequest(signatures.requestId);
    expect(request).toMatchObject({ status: "open" });
  });

  test("of each of the last two signers, used at once, completes the request once", async () => {
    const signatures = await requestTo(["Ada", "Grace"]);
    const [ada, grace] = signatures.signerIds;
    const tokens = [await signatures.link(ada), await signatures.link(grace)];
    const outcomes = await Promise.all(tokens.map((token) => holder.sign(token)));
    expect(outcomes).toEqual(["200", "200"]);
    await signatures.run(SignatureJobs.sweep);
    const request = await signatures.storedRequest(signatures.requestId);
    expect(request).toMatchObject({ status: "completed" });
    expect(await signatures.events(SignatureEvents.completed)).toHaveLength(1);
  });

  test("cannot be guessed: an address gets 30 calls a minute", async () => {
    const outcomes: string[] = [];
    for (let call = 0; call < 40; call++) {
      const answer = await anonymously(stack, openByLink, { token: "guess" }, "192.0.2.77");
      outcomes.push(await outcomeOf(answer));
    }
    expect(outcomes[0]).toBe(INVALID_LINK);
    expect(outcomes).toContain("429 rate_limited");
    expect(await holder.open("guess")).toBe(INVALID_LINK);
  });
});

describe.each([
  ["empty", ""],
  ["blank", "   "],
])("with a linkSecret that is %s", (_label, linkSecret) => {
  const unsafeStack = setupTestStackForSuite(() => signatureApp({ linkSecret }));

  test("the app starts, but no link works", async () => {
    const { open, sign } = linkHolder(unsafeStack);
    const { outcome, request } = signaturesOf(unsafeStack);
    const { signerIds } = await request(["Ada"]);
    const [signerId] = signerIds;
    expect(await outcome(SignatureHandlers.issueLink, { signerId })).toBe("200");
    const [, issued = ""] = deliveries.get(signerId)?.url.split("#") ?? [];
    expect(issued).toContain(signerId);
    for (const token of [issued, "x", "a.b.c", "forged-token"]) {
      expect(await open(token)).toBe(INVALID_LINK);
      expect(await sign(token)).toBe(INVALID_LINK);
    }
  });
});
