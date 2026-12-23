// Prometheus-scrapeable Meter implementation.
//
// The RecordingMeter emits events but doesn't keep rolling totals — it was
// designed as a pass-through to a user-side provider (console, OTLP,
// custom). A /metrics endpoint needs the totals materialised, so this
// module wires the same `Meter` interface to an in-memory accumulator:
//
//   - counter: sum per labelset
//   - gauge:   current value per labelset
//   - histogram: bucket counts + sum + count per labelset
//
// `serializeOpenMetrics(meter)` renders the accumulated state into the
// text format both Prometheus and the OpenMetrics standard accept.
//
// Scope limits:
//   - No sliding windows (absolute counters only — the scraper diffs).
//   - No exemplars (OpenMetrics feature, not used by most scrape configs).
//   - No `_created` timestamps on counters — Prometheus-compatible, not
//     fully OpenMetrics-conformant. Most dashboards don't care.
//
// If the caller wraps a different Meter alongside (e.g. ConsoleProvider
// for dev), they can build a composite meter that forwards to both —
// PrometheusMeter is a leaf, not an aggregator.

import { compareByCodepoint } from "../utils/compare.ts";
import { validateLabelKey } from "./metric-validator.ts";
import type {
  Counter,
  Gauge,
  Histogram,
  Meter,
  MetricDefinition,
  MetricLabels,
} from "./types/index.ts";

// Default buckets follow Prometheus' histogram convention (seconds-scale).
// Callers can override per-metric via MetricDefinition.buckets.
const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const;

// Canonicalise a labels object to a stable key — same labels in different
// insertion order must hash to the same slot.
function labelsKey(labels: MetricLabels | undefined): string {
  if (!labels) return "";
  const keys = Object.keys(labels).sort(compareByCodepoint);
  return keys.map((k) => `${k}=${String(labels[k])}`).join(",");
}

// Escape label values per OpenMetrics: backslash, double-quote, newline.
function escapeLabelValue(v: string | number | boolean): string {
  return String(v).replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n");
}

function renderLabels(labels: MetricLabels | undefined, extra: MetricLabels = {}): string {
  const entries = [...Object.entries(labels ?? {}), ...Object.entries(extra)].sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (entries.length === 0) return "";
  const inner = entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`).join(",");
  return `{${inner}}`;
}

type ValueState = { labels: MetricLabels | undefined; value: number };
type HistogramState = {
  labels: MetricLabels | undefined;
  buckets: number[]; // cumulative counts, indexed by boundary position
  sum: number;
  count: number;
  boundaries: readonly number[]; // pinned at first observe so late-changes don't skew
};

function addToSlot(
  slots: Map<string, ValueState>,
  labels: MetricLabels | undefined,
  delta: number,
): void {
  const key = labelsKey(labels);
  const slot = slots.get(key);
  if (slot) slot.value += delta;
  else slots.set(key, { labels, value: delta });
}

class PrometheusCounter implements Counter {
  constructor(private readonly slots: Map<string, ValueState>) {}
  inc(value?: number, labels?: MetricLabels): void {
    addToSlot(this.slots, labels, value ?? 1);
  }
}

class PrometheusGauge implements Gauge {
  constructor(private readonly slots: Map<string, ValueState>) {}
  set(value: number, labels?: MetricLabels): void {
    this.slots.set(labelsKey(labels), { labels, value });
  }
  inc(value?: number, labels?: MetricLabels): void {
    addToSlot(this.slots, labels, value ?? 1);
  }
  dec(value?: number, labels?: MetricLabels): void {
    addToSlot(this.slots, labels, -(value ?? 1));
  }
}

class PrometheusHistogram implements Histogram {
  constructor(
    private readonly def: MetricDefinition,
    private readonly slots: Map<string, HistogramState>,
  ) {}
  observe(value: number, labels?: MetricLabels): void {
    const state = this.slots.getOrInsertComputed(labelsKey(labels), () => {
      const boundaries = this.def.buckets ?? DEFAULT_BUCKETS;
      const buckets = new Array(boundaries.length).fill(0);
      return { labels, buckets, sum: 0, count: 0, boundaries };
    });
    state.sum += value;
    state.count += 1;
    for (const [i, boundary] of state.boundaries.entries()) {
      if (value <= boundary) state.buckets[i] = (state.buckets[i] ?? 0) + 1;
    }
  }
}

export type PrometheusMeterSnapshot = ReadonlyMap<
  string,
  { def: MetricDefinition; slots: ReadonlyArray<ValueState | HistogramState> }
>;

export interface PrometheusMeter extends Meter {
  // Returns the current accumulated state. Used by serializeOpenMetrics
  // — exposed separately so callers can inspect without parsing the text
  // output (handy in tests).
  snapshot(): PrometheusMeterSnapshot;
}

function registeredOrThrow<Instrument>(
  instruments: ReadonlyMap<string, Instrument>,
  kind: "Counter" | "Gauge" | "Histogram",
  name: string,
): Instrument {
  const instrument = instruments.get(name);
  if (!instrument) {
    throw new Error(`[Kumiko Observability] ${kind} "${name}" not registered or wrong type.`);
  }
  return instrument;
}

export function createPrometheusMeter(): PrometheusMeter {
  const defs = new Map<string, MetricDefinition>();
  const slotsByName = new Map<string, ReadonlyMap<string, ValueState | HistogramState>>();
  const counters = new Map<string, Counter>();
  const gauges = new Map<string, Gauge>();
  const histograms = new Map<string, Histogram>();

  function createSlots<State extends ValueState | HistogramState>(
    name: string,
  ): Map<string, State> {
    const slots = new Map<string, State>();
    slotsByName.set(name, slots);
    return slots;
  }

  return {
    registerMetric(def) {
      if (defs.has(def.name)) {
        throw new Error(`[Kumiko Observability] Metric "${def.name}" already registered.`);
      }
      for (const label of def.labels ?? []) validateLabelKey(label);
      defs.set(def.name, def);
      if (def.type === "counter") {
        counters.set(def.name, new PrometheusCounter(createSlots(def.name)));
      } else if (def.type === "gauge") {
        gauges.set(def.name, new PrometheusGauge(createSlots(def.name)));
      } else {
        histograms.set(def.name, new PrometheusHistogram(def, createSlots(def.name)));
      }
    },
    counter: (name) => registeredOrThrow(counters, "Counter", name),
    gauge: (name) => registeredOrThrow(gauges, "Gauge", name),
    histogram: (name) => registeredOrThrow(histograms, "Histogram", name),
    definitions() {
      return defs;
    },
    snapshot() {
      return new Map(
        [...defs].map(([name, def]) => [
          name,
          { def, slots: [...(slotsByName.get(name)?.values() ?? [])] },
        ]),
      );
    },
  };
}

// --- OpenMetrics text-format serializer -----------------------------------

// Cumulative bucket counts, the +Inf terminator and the sum/count suffixes.
function histogramLines(name: string, state: HistogramState): string[] {
  const bucketLine = (le: string, count: number | undefined) =>
    `${name}_bucket${renderLabels(state.labels, { le })} ${count}`;
  return [
    ...state.boundaries.map((boundary, i) => bucketLine(String(boundary), state.buckets[i])),
    bucketLine("+Inf", state.count),
    `${name}_sum${renderLabels(state.labels)} ${state.sum}`,
    `${name}_count${renderLabels(state.labels)} ${state.count}`,
  ];
}

export function serializeOpenMetrics(meter: PrometheusMeter): string {
  // Sorted by name for deterministic output — diff-friendly in tests,
  // Prometheus doesn't care but humans do.
  const metrics = [...meter.snapshot()].sort(([a], [b]) => compareByCodepoint(a, b));
  const lines = metrics.flatMap(([name, { def, slots }]) => [
    ...(def.description ? [`# HELP ${name} ${def.description}`] : []),
    `# TYPE ${name} ${def.type}`,
    ...slots.flatMap((slot) =>
      "buckets" in slot
        ? histogramLines(name, slot)
        : [`${name}${renderLabels(slot.labels)} ${slot.value}`],
    ),
  ]);

  // OpenMetrics requires a trailing newline + `# EOF` — Prometheus ignores
  // but conformant scrapers rely on it.
  lines.push("# EOF");
  return `${lines.join("\n")}\n`;
}
