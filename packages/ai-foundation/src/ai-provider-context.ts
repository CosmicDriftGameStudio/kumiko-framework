import type { HandlerContext, JobContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";

export type AiProviderContext = HandlerContext | JobContext;

/** A provider context that carries the acting user, which platform metering books under. */
export type AiMeteringContext = AiProviderContext & { readonly user: SessionUser };

/** Job contexts carry no user, so metering resolvers see the system user instead. */
export function meteringContextOf(ctx: AiProviderContext): AiMeteringContext {
  return "user" in ctx ? ctx : { ...ctx, user: ctx.systemUser };
}

// Job dbs carry no outsideTransaction: a job is not bound to a caller's transaction.
export function hasOutsideTransaction(ctx: AiProviderContext): boolean {
  return "outsideTransaction" in ctx.db && ctx.db.outsideTransaction !== undefined;
}
