// ai-agent:write:speak — text in, audio out, via the tenant's `speechProvider`
// from ai-foundation.
//
// Stateless like transcribe: neither the text nor the audio is stored. The
// client sends an answer in chunks of at most MAX_SPEAK_TEXT_CHARS.

import {
  createSpeechProviderForTenant,
  type SpeechProvider,
} from "@cosmicdrift/kumiko-ai-foundation";
import { withAiRun } from "@cosmicdrift/kumiko-ai-foundation/ai-calls";
import { CapExceededError } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { type CallerAccess, MAX_SPEAK_TEXT_CHARS, SPEAK_QN } from "./constants.ts";
import { AGENT_REASONS } from "./types.ts";

const speakSchema = z.object({ text: z.string().min(1).max(MAX_SPEAK_TEXT_CHARS) });

export type SpeakResult = { readonly audio: string; readonly mimeType: string };

export function buildSpeakHandler(callerAccess: CallerAccess) {
  return defineWriteHandler({
    name: "speak",
    schema: speakSchema,
    ...callerAccess,
    // Triggered by the read-aloud button in the UI, not by the agent's own tool loop.
    agent: { expose: false },
    rateLimit: { per: "user", limit: 60, windowSeconds: 60 },
    handler: async (event, ctx): Promise<WriteResult<SpeakResult>> => {
      const { text } = event.payload;

      let provider: SpeechProvider;
      try {
        provider = await createSpeechProviderForTenant(ctx, event.user.tenantId, SPEAK_QN);
      } catch (err) {
        // A tenant gap is an UnconfiguredError the tenant admin can fix; a missing
        // plugin registration is a deployment fault and keeps its own loud error.
        if (err instanceof UnprocessableError) {
          return failUnprocessable(AGENT_REASONS.speakUnavailable);
        }
        throw err;
      }

      let audio: Uint8Array;
      let mimeType: string;
      try {
        const response = await withAiRun(() => provider.speak({ text }));
        audio = response.audio;
        mimeType = response.mimeType;
      } catch (err) {
        // The character budget is enforced inside the provider's speak(); its 429 must reach the client.
        if (err instanceof CapExceededError) throw err;
        // The provider's message can echo the request or key: log only the error name, never relay it.
        ctx.obs.log.warn("ai-agent: speak provider failed", {
          tenantId: event.user.tenantId,
          errorName: err instanceof Error ? err.name : typeof err,
        });
        return failUnprocessable(AGENT_REASONS.speakFailed);
      }

      return {
        isSuccess: true,
        data: { audio: Buffer.from(audio).toString("base64"), mimeType },
      };
    },
  });
}
