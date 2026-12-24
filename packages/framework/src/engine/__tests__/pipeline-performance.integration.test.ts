// Guards against a pipeline engine that slows down unnoticed: the same handler as pipeline and
// as plain function. One step only, so the dispatcher dominates; a slower single step shows up
// here only when it is massive.

import { expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineFeature, defineWriteHandler, stepsPipeline } from "../index.ts";

// No database write: its latency would hide what the step engine adds.
const schema = z.object({ n: z.number() });
const access = { roles: ["Admin"] };
const doubled = (n: number) => ({ isSuccess: true as const, data: { doubled: n * 2 } });

const perfFeature = defineFeature("perftest", (feature) => {
  feature.writeHandler(
    defineWriteHandler({
      name: "pipeline",
      schema,
      access,
      perform: stepsPipeline<z.infer<typeof schema>, { doubled: number }>(({ event, r }) => [
        r.step.return(() => doubled(event.payload.n)),
      ]),
    }),
  );
  feature.writeHandler(
    defineWriteHandler({
      name: "freeform",
      schema,
      access,
      handler: async (event) => doubled(event.payload.n),
    }),
  );
});

const stack = setupTestStackForSuite(() => ({ features: [perfFeature], systemHooks: [] }));

const N = 100;

async function timed(handler: "pipeline" | "freeform", calls: number) {
  const samples: number[] = [];
  for (let i = 0; i < calls; i++) {
    const start = performance.now();
    await stack.http.writeOk(`perftest:write:${handler}`, { n: 1 }, TestUsers.admin);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const at = (share: number) => samples[Math.floor(calls * share)]?.toFixed(2);
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / calls;
  return { mean, summary: `mean=${mean.toFixed(2)}ms p50=${at(0.5)}ms p95=${at(0.95)}ms` };
}

test(`a pipeline takes on average less than 3× a plain handler (N=${N})`, async () => {
  // Warmup, otherwise JIT and the connection pool dominate the first samples.
  await timed("pipeline", 10);
  await timed("freeform", 10);

  const pipeline = await timed("pipeline", N);
  const freeform = await timed("freeform", N);
  // The baseline for the CI log; p95 is not asserted, it is too noisy on a loaded runner.
  console.log(`[perf] pipeline ${pipeline.summary} | freeform ${freeform.summary}`);
  expect(pipeline.mean).toBeLessThan(freeform.mean * 3);
});
