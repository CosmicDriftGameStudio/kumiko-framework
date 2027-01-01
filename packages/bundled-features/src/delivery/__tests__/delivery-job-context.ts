import { createSystemDbView } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";

export const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

export type DispatchedJob = {
  name: string;
  payload: Record<string, unknown>;
  jobId?: string | undefined;
  done?: boolean;
};

type RecordingJobRunner = {
  dispatch(
    name: string,
    payload: Record<string, unknown>,
    meta?: { readonly priority?: number; readonly jobId?: string },
  ): Promise<string>;
};

export function createRecordingJobRunner(sink: DispatchedJob[]): RecordingJobRunner {
  return {
    async dispatch(name, payload, meta) {
      sink.push({ name, payload, jobId: meta?.jobId });
      return "stub-job-id";
    },
  };
}

export type DeliveryJobContextOptions = {
  readonly stack: TestStack;
  readonly tenantId: TenantId;
  readonly cipher: EnvelopeCipher;
  readonly canDefer?: boolean;
  readonly defaultLocale?: string;
  readonly extensions?: Record<string, unknown>;
  readonly onDefer?: (delayMs: number) => void;
  readonly jobRunner?: RecordingJobRunner;
};

export function createDeliveryJobContext(options: DeliveryJobContextOptions): JobContext {
  const { stack, tenantId, cipher } = options;
  return {
    canDefer: options.canDefer ?? true,
    defer: (delayMs: number) => {
      options.onDefer?.(delayMs);
      return { kind: "job-deferral", delayMs } as const;
    },
    db: stack.db,
    registry: stack.registry,
    services: {
      extensions: options.extensions ?? {},
      configEncryption: cipher,
      jobRunner: options.jobRunner ?? createRecordingJobRunner([]),
    },
    lifecycle: {},
    ...(options.defaultLocale !== undefined && { defaultLocale: options.defaultLocale }),
    obs: { log: silentLog },
    systemDb: createSystemDbView(
      createTenantDb({
        db: stack.db,
        tenantId,
        mode: "system",
        reason: "test: job context mirrors the systemScope() grant",
        grants: { unsafeRaw: { reason: "test: job context", grants: ["unsafeRaw"] } },
      }),
    ),
  } as unknown as JobContext; // @cast-boundary test-seam — fields the delivery jobs read
}
