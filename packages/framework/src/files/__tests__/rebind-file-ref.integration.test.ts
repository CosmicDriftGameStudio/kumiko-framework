// rebindFileRef moves a bound file from one record to another, here from an upload or an inbox
// entry to a contact. A handler needs rights on both records like a save of them; a system job
// does not.

import { describe, expect, test } from "bun:test";
import { type RebindFileRefOutcome, rebindFileRef } from "@cosmicdrift/kumiko-framework/files";
import {
  colleagueOf,
  createBarrier,
  outcomeOf,
  probeWriteHandler,
  runJob,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import {
  createBooleanField,
  createEntity,
  createFileField,
  defineFeature,
  HookPhases,
  type SessionUser,
} from "../../engine/index.ts";
import { filesStage, pdfFile, requiredText } from "./files-stage.ts";

const rebindPayload = z.object({
  fileRefId: z.string(),
  source: z.enum(["upload", "inbox"]).default("upload"),
  sourceId: z.string(),
  target: z.enum(["contact", "keepsake"]).default("contact"),
  targetId: z.string(),
  fieldName: z.string().default("doc"),
});
type Rebind = z.input<typeof rebindPayload>;

const ownersOf = (rebind: z.output<typeof rebindPayload>) => ({
  fileRefId: rebind.fileRefId,
  from: { entityType: rebind.source, entityId: rebind.sourceId, fieldName: "file" },
  to: { entityType: rebind.target, entityId: rebind.targetId, fieldName: rebind.fieldName },
});

// Holds the write that archives an upload after its row is written and before the commit.
let archiveHold: { written: () => Promise<void>; committing: Promise<void> } | undefined;

const EVERYONE = ["Clerk", "UploadEditor", "UploadReader", "ContactEditor"];

const rebindFeature = defineFeature("rebinding", (r) => {
  const everyone = { access: { roles: EVERYONE } };
  r.crud(
    createEntity({
      name: "upload",
      table: "rebinding_uploads",
      fields: {
        name: requiredText,
        file: createFileField(),
        isArchived: createBooleanField({ default: false }),
      },
      lockedWhen: { field: "isArchived", eq: true },
    }),
    {
      write: { access: { roles: ["Clerk"] } },
      read: { access: { roles: ["Clerk", "UploadEditor", "UploadReader"] } },
      verbAccess: { update: { roles: ["Clerk", "UploadEditor"] } },
    },
  );
  r.crud(
    createEntity({
      name: "contact",
      table: "rebinding_contacts",
      fields: {
        name: requiredText,
        doc: createFileField({ accept: ["pdf"] }),
        photo: createFileField({ accept: ["png"] }),
      },
    }),
    { write: { access: { roles: ["Clerk", "ContactEditor"] } }, read: everyone },
  );
  // Like a received mail: nobody edits it, so only a system job may take its file.
  r.crud(
    createEntity({
      name: "inbox",
      table: "rebinding_inbox",
      fields: { name: requiredText, file: createFileField() },
    }),
    { write: everyone, read: everyone, verbs: { update: false } },
  );
  // A soft-deleted record keeps its files for a restore, so it may still receive one.
  r.crud(
    createEntity({
      name: "keepsake",
      table: "rebinding_keepsakes",
      softDelete: true,
      fields: { name: requiredText, doc: createFileField() },
    }),
    { write: everyone, read: everyone },
  );
  r.hook({
    type: "postSave",
    target: { allOf: "upload" },
    phase: HookPhases.inTransaction,
    handler: async ({ data }) => {
      if (!archiveHold || data["isArchived"] !== true) return;
      await archiveHold.written();
      await archiveHold.committing;
    },
  });
  r.writeHandler(
    probeWriteHandler(
      "rebind",
      rebindPayload,
      async (ctx, rebind) => ({ outcome: await rebindFileRef(ctx, ownersOf(rebind)) }),
      EVERYONE,
    ),
  );
  r.job({
    name: "rebind-as-system",
    trigger: { manual: true },
    retries: 0,
    handler: async (payload, { db, registry, systemUser }) => {
      const owners = ownersOf(rebindPayload.parse(payload));
      const outcome = await rebindFileRef({ db, registry, user: systemUser }, owners);
      if (outcome !== "rebound") throw new Error(`rebind outcome: ${outcome}`);
    },
  });
});

const files = filesStage({ features: [rebindFeature], jobs: { consumerLane: "worker" } });
const uploads = files.records("rebinding", "upload");
const contacts = files.records("rebinding", "contact");
const REBIND = "rebinding:write:rebind";

const newClerk = () => userOfNewTenant(["Clerk"]);
const newContact = (user: SessionUser) => contacts.create(user, { name: "Ada" });

/** A clerk with a file bound to an upload or inbox entry, and a contact that could take it. */
async function boundFile(source: "upload" | "inbox" = "upload") {
  const clerk = newClerk();
  const file = await files.upload(clerk, pdfFile(), { entityType: source, fieldName: "file" });
  const sourceId = await files.records("rebinding", source).create(clerk, { name: "Scan", file });
  return {
    clerk,
    rebind: { fileRefId: file, source, sourceId, targetId: await newContact(clerk) },
  };
}

async function rebound(user: SessionUser, rebind: Rebind): Promise<RebindFileRefOutcome> {
  const { outcome } = await files.stack.http.writeOk<{ outcome: RebindFileRefOutcome }>(
    REBIND,
    rebind,
    user,
  );
  return outcome;
}
const reboundBySystem = ({ tenantId }: SessionUser, rebind: Rebind) =>
  runJob(files.stack, "rebinding:job:rebind-as-system", { tenantId, ...rebind });

const ownerOf = async ({ fileRefId }: Rebind) => {
  const row = await files.fileRow(fileRefId);
  return [row?.entityType, row?.entityId, row?.fieldName];
};
const sourceOf = ({ source, sourceId }: Rebind) => [source, sourceId, "file"];

describe("a file moves to the new record", () => {
  test("for a caller with rights on both, and moving it again changes nothing", async () => {
    const { clerk, rebind } = await boundFile();
    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));

    for (const _attempt of ["first", "again"]) {
      expect(await rebound(clerk, rebind)).toBe("rebound");
      expect(await ownerOf(rebind)).toStrictEqual(["contact", rebind.targetId, "doc"]);
    }
  });

  test("for good: the contact saves it, its readers open it, the upload can go", async () => {
    const { clerk, rebind } = await boundFile();
    const { fileRefId, sourceId, targetId } = rebind;
    const contactEditor = colleagueOf(clerk, ["ContactEditor"]);
    expect(await files.statuses(fileRefId, contactEditor)).toEqual([404]);

    expect(await rebound(clerk, rebind)).toBe("rebound");
    await contacts.update(clerk, targetId, { doc: fileRefId });
    expect(await contacts.detail(clerk, targetId)).toMatchObject({ doc: fileRefId });
    expect(await files.statuses(fileRefId, contactEditor)).toEqual([200]);

    await uploads.update(clerk, sourceId, { file: null });
    await files.stack.http.writeOk("rebinding:write:upload:delete", { id: sourceId }, clerk);
    expect(await ownerOf(rebind)).toStrictEqual(["contact", targetId, "doc"]);
    expect(await files.statuses(fileRefId, contactEditor)).toEqual([200]);
  });

  test("of two parallel moves one wins and the file points at the winner", async () => {
    const { clerk, rebind } = await boundFile();
    const targetIds = [rebind.targetId, await newContact(clerk)];

    const outcomes = await Promise.all(
      targetIds.map((targetId) => rebound(clerk, { ...rebind, targetId })),
    );

    const losers = outcomes.filter((outcome) => outcome !== "rebound");
    expect(losers).toHaveLength(1);
    expect(losers[0]).toMatch(/^(moved|version-conflict)$/);
    const winner = targetIds[outcomes.indexOf("rebound")];
    expect(await ownerOf(rebind)).toStrictEqual(["contact", winner, "doc"]);
  });
});

describe("a system job", () => {
  async function deletedKeepsake(user: SessionUser): Promise<string> {
    const id = await files.records("rebinding", "keepsake").create(user, { name: "Gone" });
    await files.stack.http.writeOk("rebinding:write:keepsake:delete", { id }, user);
    return id;
  }

  test("moves a file without the checks of a caller", async () => {
    const { clerk, rebind } = await boundFile();
    await reboundBySystem(clerk, rebind);
    expect(await ownerOf(rebind)).toStrictEqual(["contact", rebind.targetId, "doc"]);
  });

  test("may move it to a soft-deleted record of its tenant", async () => {
    const { clerk, rebind } = await boundFile();
    const targetId = await deletedKeepsake(clerk);
    await reboundBySystem(clerk, { ...rebind, target: "keepsake", targetId });
    expect(await ownerOf(rebind)).toStrictEqual(["keepsake", targetId, "doc"]);
  });

  test("cannot move it to a missing record or to another tenant's", async () => {
    const { clerk, rebind } = await boundFile();
    const foreignId = await deletedKeepsake(newClerk());

    const missing = { ...rebind, targetId: crypto.randomUUID() };
    await expect(reboundBySystem(clerk, missing)).rejects.toThrow(/rebind-as-system/);
    const foreign: Rebind = { ...rebind, target: "keepsake", targetId: foreignId };
    await expect(reboundBySystem(clerk, foreign)).rejects.toThrow(/rebind-as-system/);

    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));
  });
});

describe("a file stays where it is", () => {
  test.each([
    ["may not write the target", ["UploadEditor"], "contact.doc of"],
    ["may read but not write the source", ["UploadReader", "ContactEditor"], "source upload.file"],
  ])("when the caller %s", async (_name, roles, message) => {
    const { clerk, rebind } = await boundFile();

    const refused = await files.stack.http.writeErr(REBIND, rebind, colleagueOf(clerk, roles));

    expect(refused.code).toBe("access_denied");
    expect(refused.message).toContain(message);
    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));
  });

  test("when nobody can edit its source, until a system job moves it", async () => {
    const { clerk, rebind } = await boundFile("inbox");

    const refused = await files.stack.http.writeErr(REBIND, rebind, clerk);
    expect(refused.code).toBe("access_denied");
    expect(refused.message).toContain("source inbox.file");
    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));

    await reboundBySystem(clerk, rebind);
    expect(await ownerOf(rebind)).toStrictEqual(["contact", rebind.targetId, "doc"]);
  });

  test("when the caller cannot read it: the answer is that of an unknown id", async () => {
    const { clerk, rebind } = await boundFile();
    const contactEditor = colleagueOf(clerk, ["ContactEditor"]);
    const foreignClerk = newClerk();
    const foreignContact = await newContact(foreignClerk);

    const unknown = { ...rebind, fileRefId: crypto.randomUUID() };
    expect(await rebound(contactEditor, unknown)).toBe("not-found");
    expect(await rebound(contactEditor, rebind)).toBe("not-found");
    const wrongSource = { ...rebind, sourceId: crypto.randomUUID() };
    expect(await rebound(contactEditor, wrongSource)).toBe("not-found");
    const fromElsewhere = { ...rebind, targetId: foreignContact };
    expect(await rebound(foreignClerk, fromElsewhere)).toBe("not-found");

    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));
  });

  test("when it does not fit the target field", async () => {
    const { clerk, rebind } = await boundFile();
    const toPhoto = { ...rebind, fieldName: "photo" };
    const refused = await files.stack.http.writeErr(REBIND, toPhoto, clerk);
    expect(refused.code).toBe("unprocessable");
    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));
  });

  test("when its source is archived while the move waits for the row", async () => {
    const { clerk, rebind } = await boundFile();
    const written = createBarrier({ expected: 2 });
    const commit = Promise.withResolvers<void>();
    archiveHold = { written: () => written.arrive(), committing: commit.promise };
    const moveWaits = async () => {
      const [waiting] = await executeRawQuery<{ count: number }>(
        files.stack.db,
        `SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND wait_event = 'transactionid'`,
      );
      return (waiting?.count ?? 0) > 0;
    };

    const archiving = uploads.update(clerk, rebind.sourceId, { isArchived: true });
    await written.arrive();
    const moving = files.stack.http.write(REBIND, rebind, clerk);
    // Without the row lock the move would not see the uncommitted archiving and finish here.
    try {
      await waitFor(moveWaits, { delays: Array<number>(40).fill(50) });
    } finally {
      archiveHold = undefined;
      commit.resolve();
    }

    await archiving;
    expect(await outcomeOf(await moving)).toBe("409 record_locked");
    expect(await ownerOf(rebind)).toEqual(sourceOf(rebind));
  });
});
