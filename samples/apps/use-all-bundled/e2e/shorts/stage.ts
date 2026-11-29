// @runtime test
import type { E2eSeededTenant } from "@cosmicdrift/kumiko-testing/e2e";
import type { VideoSceneContext } from "@cosmicdrift/kumiko-testing/video";

export const SHORTS_COMPANY_NAME = "Hartmann Logistik GmbH";
export const ANNA_NAME = "Anna Berger";
export const JONAS_NAME = "Jonas Keller";

type SeededUser = Awaited<ReturnType<E2eSeededTenant["addUser"]>>;

export interface ShortStage {
  readonly tenant: E2eSeededTenant;
  readonly anna: SeededUser;
  readonly jonas: SeededUser;
  readonly recordId: string;
}

const STAGE_KEY = "stage";

export function rememberStage(ctx: VideoSceneContext, stage: ShortStage): void {
  ctx.state.set(STAGE_KEY, stage);
}

// The setup scene writes the stage before any shot runs.
export function stageOf(ctx: VideoSceneContext): ShortStage {
  const stage = ctx.state.get(STAGE_KEY);
  if (!isShortStage(stage)) throw new Error("short stage missing: setup did not run");
  return stage;
}

function isShortStage(value: unknown): value is ShortStage {
  return typeof value === "object" && value !== null && "tenant" in value && "recordId" in value;
}
