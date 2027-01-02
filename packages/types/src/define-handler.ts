import type * as z from "zod";
import type { ZodType } from "zod";
import type { KumikoEventTypeMap } from "./event-type-map.ts";
import type {
  AccessRule,
  AgentHandlerHints,
  BeforeTransactionPhase,
  BeforeTransactionWhenNested,
  EscapeHatchDeclaration,
  EscapeHatchGrant,
  GrantedHandlerContext,
  HandlerContext,
  PayloadRateLimitOption,
  PreparedOrSkipped,
  PreparedWriteEvent,
  PreTransactionReservation,
  QueryEvent,
  RateLimitDeclaration,
  SystemScopeHandlerContext,
  WriteHandlerTransactionMode,
  WriteResult,
} from "./handlers.ts";
import type { PipelineDef } from "./step.ts";

// --- Write Handler Definition ---
//
// TMap propagates the strict event-type-map through the handler's
// HandlerContext. CRITICAL: TMap is declared as a generic parameter on the
// FUNCTION (defineWriteHandler), not just on the type. Generic-functions
// substitute TMap at the USE-site (the caller's compile context, where
// the augmentation is visible); generic-type-aliases substitute at the
// definition-site (framework's compile, where the augmentation isn't
// visible) and collapse `keyof TMap` to `never`. See the spike-findings
// memory for the empirical proof.
//
// Two authoring forms — `handler` (free-form) or `perform: stepsPipeline(...)`
// (step-pipeline). A `perform` is compiled to a handler-function at
// definition time; the dispatcher only ever sees `handler`.

export type WriteHandlerDefinition<
  TName extends string = string,
  TSchema extends ZodType = ZodType,
  TData = unknown,
  TMap extends object = KumikoEventTypeMap,
  TPrepared = undefined,
  TWhenNested extends BeforeTransactionWhenNested | undefined = undefined,
> = {
  readonly name: TName;
  readonly schema: TSchema;
  readonly access: AccessRule;
  readonly description?: string;
  readonly agent?: AgentHandlerHints;
  /** Set by the entity convention create/update handlers; a hand-written handler may declare it for its form, its own schema still decides what it accepts. See WriteHandlerDef.excludedFields. */
  readonly excludedFields?: readonly string[];
  readonly unsafeSkipTransitionGuard?: boolean;
  readonly rateLimit?: RateLimitDeclaration;
  readonly additionalRateLimits?: readonly PayloadRateLimitOption[];
  /** Tokens each request books on every declared rateLimit bucket, computed from the validated
   *  payload (e.g. `(p) => p.files.length`). Replaces the options' `cost`; results below 1 count as 1. */
  readonly rateLimitCost?: (payload: z.infer<TSchema>) => number;
  readonly escapeHatch?: EscapeHatchDeclaration;
  readonly systemScope?: true;
  readonly reserveBeforeTransaction?: PreTransactionReservation;
  readonly beforeTransaction?: BeforeTransactionPhase<z.infer<TSchema>, TPrepared>;
  readonly beforeTransactionWhenNested?: TWhenNested;
  readonly dispatchOnly?: boolean;
  readonly runsWhenFeatureOff?: boolean;
  readonly tenantlessAnonymous?: boolean;
  /** The answer holds something that is shown only once, so the retry cache keeps it only briefly. */
  readonly returnsSecret?: true;
  readonly transaction?: WriteHandlerTransactionMode;
  readonly handler: (
    event: PreparedWriteEvent<z.infer<TSchema>, PreparedOrSkipped<TPrepared, TWhenNested>>,
    context: HandlerContext<TMap>,
  ) => Promise<WriteResult<TData>>;
  // Preserved when the author wrote a `perform` block — the original
  // PipelineDef. Designer/AI/AST tools read this when present; the
  // dispatcher ignores it and just calls `handler`. Absent on free-form
  // handlers.
  readonly perform?: PipelineDef<z.infer<TSchema>, TData>;
};

// The two authoring forms, parameterised over the context the handler receives.
type WriteHandlerBody<TSchema extends ZodType, TData, TPrepared, TWhenNested, TContext> =
  | {
      readonly handler: (
        event: PreparedWriteEvent<z.infer<TSchema>, PreparedOrSkipped<TPrepared, TWhenNested>>,
        context: TContext,
      ) => Promise<WriteResult<TData>>;
      readonly perform?: never;
    }
  | {
      readonly perform: PipelineDef<z.infer<TSchema>, TData>;
      readonly handler?: never;
    };

// Author-facing input — accepts either the free-form `handler` or the
// pipeline-form `perform`. defineWriteHandler narrows them to the
// canonical WriteHandlerDefinition shape.
export type WriteHandlerInput<
  TName extends string = string,
  TSchema extends ZodType = ZodType,
  TData = unknown,
  TMap extends object = KumikoEventTypeMap,
  TPrepared = undefined,
  TWhenNested extends BeforeTransactionWhenNested | undefined = undefined,
  TGrant extends EscapeHatchGrant = EscapeHatchGrant,
> = {
  readonly name: TName;
  readonly schema: TSchema;
  readonly access: AccessRule;
  readonly description?: string;
  readonly agent?: AgentHandlerHints;
  /** See WriteHandlerDefinition.excludedFields. */
  readonly excludedFields?: readonly string[];
  readonly unsafeSkipTransitionGuard?: boolean;
  readonly rateLimit?: RateLimitDeclaration;
  readonly additionalRateLimits?: readonly PayloadRateLimitOption[];
  /** Tokens each request books on every declared rateLimit bucket, computed from the validated
   *  payload (e.g. `(p) => p.files.length`). Replaces the options' `cost`; results below 1 count as 1. */
  readonly rateLimitCost?: (payload: z.infer<TSchema>) => number;
  readonly escapeHatch?: EscapeHatchDeclaration<TGrant>;
  readonly reserveBeforeTransaction?: PreTransactionReservation;
  readonly beforeTransaction?: BeforeTransactionPhase<z.infer<TSchema>, TPrepared>;
  readonly beforeTransactionWhenNested?: TWhenNested;
  readonly dispatchOnly?: boolean;
  readonly runsWhenFeatureOff?: boolean;
  readonly tenantlessAnonymous?: boolean;
  /** The answer holds something that is shown only once, so the retry cache keeps it only briefly. */
  readonly returnsSecret?: true;
  readonly transaction?: WriteHandlerTransactionMode;
} & ( // A literal `systemScope: true` switches the handler's context; absent keeps HandlerContext.
  | ({ readonly systemScope?: undefined } & WriteHandlerBody<
      TSchema,
      TData,
      TPrepared,
      TWhenNested,
      GrantedHandlerContext<HandlerContext<TMap>, TGrant>
    >)
  | ({ readonly systemScope: true } & WriteHandlerBody<
      TSchema,
      TData,
      TPrepared,
      TWhenNested,
      GrantedHandlerContext<SystemScopeHandlerContext<TMap>, TGrant>
    >)
);

// --- Query Handler Definition ---

export type QueryHandlerDefinition<
  TName extends string = string,
  TSchema extends ZodType = ZodType,
  TResult = unknown,
  TMap extends object = KumikoEventTypeMap,
> = {
  readonly name: TName;
  readonly schema: TSchema;
  readonly access: AccessRule;
  readonly description?: string;
  readonly agent?: AgentHandlerHints;
  readonly rateLimit?: RateLimitDeclaration;
  readonly additionalRateLimits?: readonly PayloadRateLimitOption[];
  readonly escapeHatch?: EscapeHatchDeclaration;
  readonly systemScope?: true;
  readonly dispatchOnly?: boolean;
  readonly tenantlessAnonymous?: boolean;
  readonly handler: (
    query: QueryEvent<z.infer<TSchema>>,
    context: HandlerContext<TMap>,
  ) => Promise<TResult>;
  /** Zod schema of `handler`'s actual return value — see QueryHandlerDef's
   *  doc (handlers.ts) for the boot-validator checks this unlocks. Not
   *  inferred from `TResult`: TResult is a compile-time-only type param
   *  (this function never receives a runtime schema for it), so callers
   *  that want boot-time column checks declare `outputSchema` explicitly,
   *  same as `schema` for the input side. */
  readonly outputSchema?: ZodType;
  /** Entities whose changes this query reflects. Anonymous callers with
   *  access to this query receive /api/sse change signals (no field values)
   *  for these entities. Every name must be a registered entity. */
  readonly liveEntities?: readonly string[];
  /** Multi-stream projections (qualified name as registered), r.storeTable table names or event
   *  streams without an entity (`subscription`) whose content this query reads. Their changes signal the same way liveEntities do, once the data is
   *  readable: a projection after its turn committed, a store table after the writer's commit.
   *  A source opens signals for roles that may call this query, never rows. */
  readonly liveSources?: readonly string[];
  /** Entities and sources of features an app may leave out: a name counts like one in
   *  `liveEntities`/`liveSources` when it is registered and is skipped when it is not. A typo
   *  is skipped too, so use it only for names the feature cannot require. */
  readonly liveIfMounted?: readonly string[];
  /** Publishes this query's answer to anonymous visitors: the server computes it once per change
   *  and process and pushes it on /api/sse (`?answers=<query>`), instead of every browser refetching.
   *  Set it only when the answer for payload `{}` is identical for every visitor of the tenant:
   *  nothing personal, nothing that depends on the visitor (locale, IP, cookies, role), no row the
   *  public must not see. The answer is computed as the anonymous user of the tenant, also for
   *  signed-in connections that ask. Needs anonymous access, a schema that accepts `{}`, at least
   *  one liveEntities/liveSources name, and only per-IP rate limits. */
  readonly sharedAnswer?: true;
  /** The entity whose field read rules and writeOnly mask apply to the result (a row, an array
   *  of rows or `{ rows }`). It does not map the handler to the entity: no effect on live
   *  signals, access or hooks. */
  readonly resultEntity?: string;
  /** Marks a query whose result holds no entity rows (options, counts, derived values), so no
   *  field filter applies. Excludes `resultEntity`. */
  readonly unfilteredResult?: { readonly reason: string };
};

// Author-facing input of defineQueryHandler/definePagedQueryHandler.
export type QueryHandlerInput<
  TName extends string = string,
  TSchema extends ZodType = ZodType,
  TResult = unknown,
  TMap extends object = KumikoEventTypeMap,
  TGrant extends EscapeHatchGrant = EscapeHatchGrant,
> = Omit<
  QueryHandlerDefinition<TName, TSchema, TResult, TMap>,
  "handler" | "systemScope" | "escapeHatch"
> & { readonly escapeHatch?: EscapeHatchDeclaration<TGrant> } & (
    | {
        readonly systemScope?: undefined;
        readonly handler: (
          query: QueryEvent<z.infer<TSchema>>,
          context: GrantedHandlerContext<HandlerContext<TMap>, TGrant>,
        ) => Promise<TResult>;
      }
    | {
        readonly systemScope: true;
        readonly handler: (
          query: QueryEvent<z.infer<TSchema>>,
          context: GrantedHandlerContext<SystemScopeHandlerContext<TMap>, TGrant>,
        ) => Promise<TResult>;
      }
  );

// --- Stream Handler Definition ---
//
// Scaffolding only — access/rateLimit read by the boot-validator,
// dispatch-time consumption (async-generator, SSE) lands later.

export type StreamHandlerDefinition<
  TName extends string = string,
  TSchema extends ZodType = ZodType,
  TChunk = unknown,
  TMap extends object = KumikoEventTypeMap,
> = {
  readonly name: TName;
  readonly schema: TSchema;
  readonly access: AccessRule;
  readonly rateLimit?: RateLimitDeclaration;
  // Stream handlers can't reach db.global() (that gate is write-only), but
  // they can still switch identity to SYSTEM via ctx.dispatch.queryAs — this opts
  // in, same contract as WriteHandlerDefinition.escapeHatch.
  readonly escapeHatch?: EscapeHatchDeclaration;
  readonly handler: (
    query: QueryEvent<z.infer<TSchema>>,
    context: HandlerContext<TMap>,
  ) => AsyncGenerator<TChunk>;
};
