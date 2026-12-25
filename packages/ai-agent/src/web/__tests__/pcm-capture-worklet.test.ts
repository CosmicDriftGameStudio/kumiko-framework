// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import {
  PCM_CAPTURE_PROCESSOR_NAME,
  PCM_CAPTURE_WORKLET_SOURCE,
  PCM_CHUNK_SAMPLES,
} from "../pcm-capture-worklet.ts";

// The source string is what the browser runs. It is evaluated here in a stand-in
// AudioWorkletGlobalScope; the two pure functions are read back out of that same scope.
type ResamplerState = { position: number; lastSample: number };
type Scope = {
  resampleChunk(
    input: Float32Array,
    ratio: number,
    state: ResamplerState,
  ): { output: Float32Array; state: ResamplerState };
  floatsToPcm16(input: Float32Array): Int16Array;
  registered: { name: string; ctor: new (options: unknown) => WorkletProcessor } | undefined;
};
type WorkletProcessor = {
  process(inputs: Float32Array[][]): boolean;
  port: { posted: unknown[]; onmessage: null | (() => void) };
};

function evaluateWorklet(sampleRate: number): Scope {
  class FakeProcessor {
    readonly port = {
      posted: [] as unknown[],
      onmessage: null as null | (() => void),
      postMessage(data: unknown) {
        this.posted.push(data);
      },
    };
  }
  const scope = { registered: undefined } as unknown as Scope; // @cast-boundary test scope, filled below
  const exposed = new Function(
    "AudioWorkletProcessor",
    "registerProcessor",
    "sampleRate",
    `${PCM_CAPTURE_WORKLET_SOURCE}\nreturn { resampleChunk, floatsToPcm16 };`,
  )(
    FakeProcessor,
    (name: string, ctor: new (options: unknown) => WorkletProcessor) => {
      scope.registered = { name, ctor };
    },
    sampleRate,
  ) as Pick<Scope, "resampleChunk" | "floatsToPcm16">; // @cast-boundary new Function has no types
  return Object.assign(scope, exposed);
}

const INITIAL: ResamplerState = { position: 1, lastSample: 0 };
const { resampleChunk, floatsToPcm16 } = evaluateWorklet(48_000);

function ramp(length: number, from = 0): Float32Array {
  return Float32Array.from({ length }, (_, index) => from + index);
}

describe("resampleChunk", () => {
  test("48 kHz to 24 kHz halves the sample count and picks every second sample", () => {
    const { output } = resampleChunk(ramp(480), 2, INITIAL);
    expect(output.length).toBe(240);
    expect(Array.from(output.slice(0, 3))).toEqual([0, 2, 4]);
  });

  test("44.1 kHz to 24 kHz interpolates linearly between neighbours", () => {
    const ratio = 44_100 / 24_000;
    const { output } = resampleChunk(ramp(441), ratio, INITIAL);
    expect(output.length).toBe(240);
    // a ramp stays a ramp: output[n] sits at input position 1 + n * ratio, whose value is n * ratio
    expect(output[0]).toBeCloseTo(0, 5);
    expect(output[10]).toBeCloseTo(10 * ratio, 4);
  });

  test("splitting the input into blocks gives the same samples as one big block", () => {
    const ratio = 44_100 / 24_000;
    const whole = resampleChunk(ramp(1_000), ratio, INITIAL).output;

    const collected: number[] = [];
    let state = INITIAL;
    for (let offset = 0; offset < 1_000; offset += 128) {
      const block = ramp(Math.min(128, 1_000 - offset), offset);
      const result = resampleChunk(block, ratio, state);
      collected.push(...result.output);
      state = result.state;
    }

    expect(collected.length).toBe(whole.length);
    for (let index = 0; index < whole.length; index++) {
      expect(collected[index]).toBeCloseTo(whole[index] as number, 3);
    }
  });

  test("an empty block changes nothing", () => {
    const result = resampleChunk(new Float32Array(0), 2, INITIAL);
    expect(result.output.length).toBe(0);
    expect(result.state).toBe(INITIAL);
  });
});

describe("floatsToPcm16", () => {
  test("maps the range and clamps overshoot", () => {
    const pcm = floatsToPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]));
    expect(Array.from(pcm)).toEqual([0, 32767, -32768, 32767, -32768, 16383]);
  });
});

describe("the worklet processor", () => {
  function loadProcessor(sampleRate: number): WorkletProcessor {
    const registered = evaluateWorklet(sampleRate).registered;
    if (!registered) throw new Error("processor not registered");
    expect(registered.name).toBe(PCM_CAPTURE_PROCESSOR_NAME);
    return new registered.ctor({ processorOptions: { targetRate: 24_000 } });
  }

  test("emits 100 ms chunks of 24 kHz PCM16, a flush hands over the rest and then signals the end", () => {
    const processor = loadProcessor(48_000);
    // 1 s at 48 kHz, in 128-frame render quanta, stereo (downmixed to mono)
    const frames = 128;
    let fed = 0;
    while (fed < 48_000) {
      const left = new Float32Array(frames).fill(0.5);
      const right = new Float32Array(frames).fill(0.5);
      expect(processor.process([[left, right]])).toBe(true);
      fed += frames;
    }
    const chunks = processor.port.posted.filter((item): item is ArrayBuffer => item !== null);
    expect(chunks.length).toBeGreaterThanOrEqual(9);
    for (const chunk of chunks) expect(chunk.byteLength).toBe(PCM_CHUNK_SAMPLES * 2);
    expect(new Int16Array(chunks[1] as ArrayBuffer)[100]).toBe(Math.trunc(0.5 * 0x7fff));

    const before = processor.port.posted.length;
    processor.port.onmessage?.();
    const flushed = processor.port.posted.slice(before);
    expect(flushed.at(-1)).toBeNull();
    for (const item of flushed.slice(0, -1)) {
      expect((item as ArrayBuffer).byteLength % 2).toBe(0);
    }
  });

  test("a flush with nothing buffered only signals the end", () => {
    const processor = loadProcessor(24_000);
    processor.port.onmessage?.();
    expect(processor.port.posted).toEqual([null]);
  });
});
