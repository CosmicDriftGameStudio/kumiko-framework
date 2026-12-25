// Conversation-identity + ownership helpers shared by `feature.ts` (turn
// stream/approve/reject) and `attachments-feature.ts` (attach write
// handler). Split out of feature.ts so the attachments feature — an opt-in
// add-on — can reuse the same ownership check without an import cycle
// (feature.ts, in turn, needs the attachment table/resolver that
// attachment-store.ts owns).

import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  entityTableFromRegistry,
  type SchemaTable,
  selectMany,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import { MAX_LIST_LIMIT, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import { v5 as uuidv5 } from "uuid";
import { aiAgentConversationEntity, aiAgentTurnEntity, TURN_ENTITY_NAME } from "./entity.ts";
import type { AgentTurn, AgentTurnKind, AgentTurnPayload, AgentTurnRole } from "./types.ts";

// Fixed UUIDv5 namespace for the turn aggregate-id derivation. In stone:
// changing it re-keys every turn stream -> broken event-replay.
const AI_AGENT_TURN_NAMESPACE = "8f2c6e94-3a71-4d5b-9e0a-6c4f1b8d2a57";

// @wrapper-known uuid-domain
export function aiAgentTurnAggregateId(
  tenantId: string,
  conversationId: string,
  seq: number,
): string {
  return uuidv5(`${tenantId}|${conversationId}|${seq}`, AI_AGENT_TURN_NAMESPACE);
}

// Separate namespace for the proposal-resolution claim: one id per proposal, whatever seq the
// resolving turn lands on, so concurrent approve/reject calls collide in the event store.
const AI_AGENT_PROPOSAL_CLAIM_NAMESPACE = "d41a9c07-62be-4f3a-b5e8-91c7a03e5d26";

// @wrapper-known uuid-domain
export function aiAgentProposalClaimAggregateId(
  tenantId: string,
  conversationId: string,
  proposalTurnId: string,
): string {
  return uuidv5(
    `${tenantId}|${conversationId}|${proposalTurnId}`,
    AI_AGENT_PROPOSAL_CLAIM_NAMESPACE,
  );
}

export const CONVERSATION_ENTITY_NAME = "ai-agent-conversation";

// Fixed UUIDv5 namespace for the conversation-header aggregate-id. In stone
// like the turn namespace above, and deliberately a different value: reusing
// it would let a header id collide with a turn id.
const AI_AGENT_CONVERSATION_NAMESPACE = "b3d7a1c2-5e48-4f96-8a0d-2c9e71f4b6a3";

// @wrapper-known uuid-domain
export function aiAgentConversationAggregateId(tenantId: string, conversationId: string): string {
  return uuidv5(`${tenantId}|${conversationId}`, AI_AGENT_CONVERSATION_NAMESPACE);
}

export const aiAgentConversationTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, CONVERSATION_ENTITY_NAME, aiAgentConversationEntity);

export const aiAgentTurnTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, TURN_ENTITY_NAME, aiAgentTurnEntity);

export type AiAgentTurnRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly seq: number;
  readonly role: AgentTurnRole;
  readonly kind: AgentTurnKind;
  readonly payload: string;
  readonly authorId: string | null;
  readonly answersTurnId: string | null;
  readonly runId: string | null;
};

export type TurnReadCtx = { readonly db: TenantDb; readonly registry: Registry };

const TURN_PII_FIELDS = collectPiiSubjectFields(aiAgentTurnEntity);

// Raw selectMany returns the stored ciphertext under a configured KMS (payload is personal, see the
// entity); without a KMS the rows are plaintext and pass through unchanged.
export async function loadTurns(
  ctx: TurnReadCtx,
  conversationId: string,
): Promise<readonly AiAgentTurnRow[]> {
  const table = aiAgentTurnTableFromRegistry(ctx.registry);
  const rows = await selectMany<AiAgentTurnRow>(
    ctx.db,
    table,
    { conversationId },
    { orderBy: { col: "seq", direction: "asc" } },
  );
  const kms = configuredPiiSubjectKms();
  if (kms === undefined) return rows;
  const requestId = requestContext.get()?.requestId ?? "ai-agent:turn-read";
  return Promise.all(
    rows.map(async (row) => {
      const decrypted = await decryptPiiFieldValues(row, TURN_PII_FIELDS, kms, { requestId });
      // @cast-boundary engine-bridge — only the declared PII columns were replaced.
      return decrypted as unknown as AiAgentTurnRow;
    }),
  );
}

export const isErasedTurn = (row: AiAgentTurnRow): boolean => row.payload === PII_ERASED_SENTINEL;

// Art.-17 anonymize nulls authorId and shreds the subject key; both turns of an exchange share the
// author, so they drop together and the replay never holds a tool_result without its tool_use.
export function toAgentTurns(rows: readonly AiAgentTurnRow[]): AgentTurn[] {
  return rows.filter((row) => !isErasedTurn(row)).map(toAgentTurn);
}

/** The stored fields only the replay needs (`sentContext`, `continuationText`) never leave the server:
 *  `sentContext` carries the app context the server resolved, which the client did not send. */
export function toClientTurn(turn: AgentTurn): AgentTurn {
  const { payload } = turn;
  if (payload.kind === "text") {
    const {
      sentContext: _sentContext,
      continuationText: _continuationText,
      ...clientPayload
    } = payload;
    return { ...turn, payload: clientPayload };
  }
  const { continuationText: _continuationText, ...clientPayload } = payload;
  return { ...turn, payload: clientPayload };
}

function toAgentTurn(row: AiAgentTurnRow): AgentTurn {
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: row.seq,
    role: row.role,
    kind: row.kind,
    // @cast-boundary parse-boundary — this string is JSON we wrote ourselves
    // (JSON.stringify(AgentTurnPayload)) in appendTurn.
    payload: parseJsonOrThrow<AgentTurnPayload>(row.payload, "ai-agent-turn.payload"),
    ...(row.answersTurnId !== null && { answersTurnId: row.answersTurnId }),
    ...(row.runId !== null && { runId: row.runId }),
  };
}

/** A null authorId (GDPR anonymize severed the link) counts as foreign: without a KMS the payload stays
 *  readable, so an anonymized conversation must not be taken over by another user of the tenant. */
export function foreignTurnIn(
  turns: readonly AiAgentTurnRow[],
  userId: string,
): AiAgentTurnRow | undefined {
  return turns.find((turn) => turn.authorId !== userId);
}

export type BackgroundConversationRow = {
  readonly conversationId: string;
  readonly title: string;
  readonly lastActivityAt: string;
};

const CONVERSATION_PII_FIELDS = collectPiiSubjectFields(aiAgentConversationEntity);

/** The owner's conversations that were prepared without a session, newest first. The title is
 *  personal data, so rows are decrypted like the turns are. */
export async function loadBackgroundConversations(
  ctx: TurnReadCtx,
  ownerId: string,
): Promise<readonly BackgroundConversationRow[]> {
  const rows = await selectMany<BackgroundConversationRow>(
    ctx.db,
    aiAgentConversationTableFromRegistry(ctx.registry),
    { ownerId, origin: "background" },
    {
      orderBy: { col: "lastActivityAt", direction: "desc" },
      limit: MAX_LIST_LIMIT,
    },
  );
  const kms = configuredPiiSubjectKms();
  if (kms === undefined) return rows;
  const requestId = requestContext.get()?.requestId ?? "ai-agent:conversation-read";
  return Promise.all(
    rows.map(async (row) => {
      const decrypted = await decryptPiiFieldValues(row, CONVERSATION_PII_FIELDS, kms, {
        requestId,
      });
      const title = decrypted["title"];
      return {
        conversationId: row.conversationId,
        title: typeof title === "string" ? title : row.title,
        lastActivityAt: row.lastActivityAt,
      };
    }),
  );
}

type ProposalTurnRow = { readonly id: string; readonly conversationId: string };
type AnswerLinkRow = { readonly answersTurnId: string | null };

/** Of the given conversations, those holding a proposal no later turn answers. Reads no payload,
 *  so nothing is decrypted. */
export async function conversationIdsWithOpenProposal(
  ctx: TurnReadCtx,
  conversationIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (conversationIds.length === 0) return new Set();
  const table = aiAgentTurnTableFromRegistry(ctx.registry);
  const proposals = await selectMany<ProposalTurnRow>(
    ctx.db,
    table,
    { conversationId: { in: conversationIds }, kind: "proposal" satisfies AgentTurnKind },
    { fields: ["id", "conversationId"] },
  );
  if (proposals.length === 0) return new Set();
  const answers = await selectMany<AnswerLinkRow>(
    ctx.db,
    table,
    { conversationId: { in: conversationIds }, answersTurnId: { ne: null } },
    { fields: ["answersTurnId"] },
  );
  const answeredTurnIds = new Set(answers.map((row) => row.answersTurnId));
  const open = new Set<string>();
  for (const proposal of proposals) {
    if (!answeredTurnIds.has(proposal.id)) open.add(proposal.conversationId);
  }
  return open;
}
