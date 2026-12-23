import {
  LETTER_ENVELOPES,
  LETTER_SHIPPING_MODES,
  type LetterAcceptance,
  type LetterAddress,
  type LetterCancelRefusalReason,
  type LetterCancelResult,
  type LetterMoney,
  type LetterProvider,
  type LetterProviderCapabilities,
  type LetterProviderOrder,
  type LetterProviderStatus,
  type LetterQuote,
  type LetterRejectionCode,
  type LetterShippingMode,
  type LetterSpec,
  type LetterSubmission,
  type LetterSubmitResult,
  type LetterThrottled,
} from "@cosmicdrift/kumiko-bundled-features/letter-foundation";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { PDFDocument } from "pdf-lib";

const CURRENCY = "EUR";
const SENDER_LINE = "Beispiel Hausverwaltung GmbH, Beispielweg 1, 54321 Beispielstadt";
const VAT_PERCENT = 19;
const BASE_CENTS = 85;
const PER_SHEET_CENTS = 12;
const COLOR_SURCHARGE_CENTS = 8;
const TRACKED_MODES: readonly LetterShippingMode[] = ["einwurf", "uebergabe", "rueckschein"];
const MODE_SURCHARGE_CENTS: Readonly<Record<LetterShippingMode, number>> = {
  standard: 0,
  einwurf: 230,
  uebergabe: 350,
  rueckschein: 480,
};

type MutableCapabilities = {
  -readonly [K in keyof LetterProviderCapabilities]: LetterProviderCapabilities[K];
};

const DEFAULT_CAPABILITIES: LetterProviderCapabilities = {
  shippingModes: LETTER_SHIPPING_MODES,
  envelopes: LETTER_ENVELOPES,
  maxSheets: 20,
  maxBytes: 10 * 1024 * 1024,
  maxFlatSheets: undefined,
  lookupRequestsPerLetter: undefined,
  cancelWindowSeconds: 600,
};

// One object whose fields tests overwrite in place: the plugin registered at boot keeps this reference.
export const INMEMORY_CAPABILITIES: MutableCapabilities = { ...DEFAULT_CAPABILITIES };

/** What the provider answers to `submit`. `timeout-*` throw like a lost connection; the order is
 *  then missing (`timeout-lost`) or placed anyway (`timeout-accepted`, found by `findByReference`).
 *  `throttled` answers the first `times` submits with a retry wait and accepts after that. */
export type SubmitBehavior =
  | { readonly kind: "accept" }
  | { readonly kind: "reject"; readonly code: LetterRejectionCode; readonly message: string }
  | { readonly kind: "timeout-lost" }
  | { readonly kind: "timeout-accepted" }
  | { readonly kind: "throttled"; readonly retryAfterMs: number; readonly times: number };

/** The state an accepted order reaches once its cancel window has passed. */
export type FinalProviderState = "sent" | "on-hold" | "failed" | "returned";

export type LetterScenario = {
  readonly submit: SubmitBehavior;
  readonly finalState: FinalProviderState;
  readonly actualNet?: LetterMoney;
  readonly actualVat?: LetterMoney;
  /** Differently recognized address zone: another street than the expected one. */
  readonly misrecognizedAddress: boolean;
  /** What `findByReference` answers for an order the provider rejected after the handover got no answer. */
  readonly lookupRejection?: { readonly code: LetterRejectionCode; readonly message: string };
  /** Thrown by every `quote`, or by every `findByReference`, instead of an answer. */
  readonly quoteError?: Error;
  readonly lookupError?: Error;
};

/** Reference and spec of an order; the document stays out of memory unless a test asks for it with `keepDocuments`. */
export type StoredSubmission = Pick<LetterSubmission, "reference" | "spec"> & {
  readonly pdf?: Uint8Array;
};

export type SimulatedOrder = {
  readonly providerJobId: string;
  readonly submission: StoredSubmission;
  readonly acceptedAt: Temporal.Instant;
  readonly canceled: boolean;
  readonly returned: boolean;
  readonly recognizedAddress: string;
  readonly trackingNumber: string | undefined;
  readonly actualNet: LetterMoney;
  readonly actualVat: LetterMoney;
  readonly finalState: FinalProviderState;
};

const NO_CALLS = {
  quote: 0,
  submit: 0,
  status: 0,
  cancel: 0,
  findByReference: 0,
  findByJobId: 0,
};

const DEFAULT_SCENARIO: LetterScenario = {
  submit: { kind: "accept" },
  finalState: "sent",
  misrecognizedAddress: false,
};

function money(amount: number): LetterMoney {
  return { amount, currency: CURRENCY };
}

function netCentsFor(spec: LetterSpec): number {
  return (
    BASE_CENTS +
    spec.sheetCount * PER_SHEET_CENTS +
    (spec.color ? spec.sheetCount * COLOR_SURCHARGE_CENTS : 0) +
    MODE_SURCHARGE_CENTS[spec.shippingMode]
  );
}

function addressZone(address: LetterAddress, misrecognized: boolean): string {
  const street = misrecognized ? "Beispielgasse" : address.street;
  const lines = [
    SENDER_LINE,
    "",
    address.name,
    ...(address.addressExtra === undefined ? [] : [address.addressExtra]),
    `${street} ${address.houseNumber}`,
    `${address.postalCode} ${address.city}`,
  ];
  return lines.join(", ");
}

async function proofPdf(order: SimulatedOrder): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  page.drawText(`Proof of delivery ${order.providerJobId}`, { x: 50, y: 750 });
  return doc.save();
}

/** In-memory print provider for tests and demos. One instance per process; tests steer it with
 *  `setScenario` and `setClock`, and read what reached it from `submissions` and `calls`. */
export function createLetterSimulator() {
  let scenario: LetterScenario = DEFAULT_SCENARIO;
  let clock: () => Temporal.Instant = () => Temporal.Now.instant();
  let nextJobNumber = 1;
  const orders = new Map<string, SimulatedOrder>();
  const jobIdByReference = new Map<string, string>();
  const calls = { ...NO_CALLS };
  const statusCallsByJob = new Map<string, number>();
  const quotedSpecs: LetterSpec[] = [];
  let cancelRefusal: LetterCancelRefusalReason | undefined;
  let keepDocuments = false;
  let throttledAnswers = 0;

  function storedSubmission(submission: LetterSubmission): StoredSubmission {
    const { reference, spec, pdf } = submission;
    return { reference, spec, ...(keepDocuments && { pdf }) };
  }

  function placeOrder(submission: LetterSubmission): SimulatedOrder {
    const known = jobIdByReference.get(submission.reference);
    const existing = known === undefined ? undefined : orders.get(known);
    if (existing !== undefined) return existing;
    const net = netCentsFor(submission.spec);
    const providerJobId = `sim-${nextJobNumber++}`;
    const order: SimulatedOrder = {
      providerJobId,
      submission: storedSubmission(submission),
      acceptedAt: clock(),
      canceled: false,
      returned: false,
      recognizedAddress: addressZone(submission.expectedRecipient, scenario.misrecognizedAddress),
      trackingNumber: TRACKED_MODES.includes(submission.spec.shippingMode)
        ? `SIM${providerJobId.replace("sim-", "").padStart(8, "0")}`
        : undefined,
      actualNet: scenario.actualNet ?? money(net),
      actualVat: scenario.actualVat ?? money(Math.round((net * VAT_PERCENT) / 100)),
      finalState: scenario.finalState,
    };
    orders.set(providerJobId, order);
    jobIdByReference.set(submission.reference, providerJobId);
    return order;
  }

  function acceptanceOf(order: SimulatedOrder): LetterAcceptance {
    const windowSeconds = INMEMORY_CAPABILITIES.cancelWindowSeconds;
    return {
      kind: "accepted",
      providerJobId: order.providerJobId,
      actualNet: order.actualNet,
      actualVat: order.actualVat,
      recognizedAddress: order.recognizedAddress,
      ...(windowSeconds !== null && {
        cancelableUntil: order.acceptedAt.add({ seconds: windowSeconds }),
      }),
      ...(order.trackingNumber !== undefined && { trackingNumber: order.trackingNumber }),
    };
  }

  function isWithinCancelWindow(order: SimulatedOrder): boolean {
    const windowSeconds = INMEMORY_CAPABILITIES.cancelWindowSeconds;
    if (windowSeconds === null) return false;
    return Temporal.Instant.compare(clock(), order.acceptedAt.add({ seconds: windowSeconds })) <= 0;
  }

  const provider: LetterProvider = {
    async quote(spec): Promise<LetterQuote> {
      calls.quote += 1;
      quotedSpecs.push(spec);
      if (scenario.quoteError !== undefined) throw scenario.quoteError;
      return { net: money(netCentsFor(spec)), priceSource: "simulated" };
    },
    async submit(submission): Promise<LetterSubmitResult | LetterThrottled> {
      calls.submit += 1;
      const { submit } = scenario;
      if (submit.kind === "reject") {
        return { kind: "rejected", code: submit.code, message: submit.message };
      }
      if (submit.kind === "throttled" && throttledAnswers < submit.times) {
        throttledAnswers += 1;
        return { kind: "throttled", retryAfterMs: submit.retryAfterMs };
      }
      if (submit.kind === "timeout-lost") throw new Error("letter provider timed out");
      const order = placeOrder(submission);
      if (submit.kind === "timeout-accepted") throw new Error("letter provider timed out");
      return acceptanceOf(order);
    },
    async status(providerJobId): Promise<LetterProviderStatus> {
      calls.status += 1;
      statusCallsByJob.set(providerJobId, (statusCallsByJob.get(providerJobId) ?? 0) + 1);
      const order = orders.get(providerJobId);
      if (order === undefined || order.canceled) return { state: "not-found" };
      if (order.returned) return { recognizedAddress: order.recognizedAddress, state: "returned" };
      const base = {
        recognizedAddress: order.recognizedAddress,
        ...(order.trackingNumber !== undefined && { trackingNumber: order.trackingNumber }),
      };
      if (isWithinCancelWindow(order)) return { ...base, state: "queued" };
      if (order.finalState !== "sent") return { ...base, state: order.finalState };
      return {
        ...base,
        state: "sent",
        ...(order.trackingNumber !== undefined && {
          trackingStatus: "Delivered",
          proofs: [
            { fileName: `proof-${order.providerJobId}.pdf`, content: await proofPdf(order) },
          ],
        }),
      };
    },
    async cancel(providerJobId): Promise<LetterCancelResult> {
      calls.cancel += 1;
      if (cancelRefusal !== undefined) return { kind: "refused", reason: cancelRefusal };
      const order = orders.get(providerJobId);
      if (order === undefined || order.canceled) return { kind: "refused", reason: "unknown_job" };
      if (!isWithinCancelWindow(order)) return { kind: "refused", reason: "window_closed" };
      orders.set(providerJobId, { ...order, canceled: true });
      return { kind: "canceled" };
    },
    async findByReference(reference): Promise<LetterSubmitResult | null> {
      calls.findByReference += 1;
      if (scenario.lookupError !== undefined) throw scenario.lookupError;
      if (scenario.lookupRejection !== undefined) {
        return { kind: "rejected", ...scenario.lookupRejection };
      }
      const jobId = jobIdByReference.get(reference);
      const order = jobId === undefined ? undefined : orders.get(jobId);
      return order === undefined || order.canceled ? null : acceptanceOf(order);
    },
    async findByJobId(providerJobId): Promise<LetterProviderOrder | null> {
      calls.findByJobId += 1;
      const order = orders.get(providerJobId);
      if (order === undefined || order.canceled) return null;
      return { reference: order.submission.reference, acceptance: acceptanceOf(order) };
    },
  };

  return {
    provider,
    calls,
    get submissions(): readonly StoredSubmission[] {
      return [...orders.values()].map((order) => order.submission);
    },
    orders: (): readonly SimulatedOrder[] => [...orders.values()],
    get quotedSpecs(): readonly LetterSpec[] {
      return quotedSpecs;
    },
    /** Makes every cancel answer with this refusal, whatever the order's real state. */
    setCancelRefusal(next: LetterCancelRefusalReason | undefined): void {
      cancelRefusal = next;
    },
    statusCallsFor: (providerJobId: string): number => statusCallsByJob.get(providerJobId) ?? 0,
    setScenario(next: Partial<LetterScenario>): void {
      scenario = { ...DEFAULT_SCENARIO, ...next };
      throttledAnswers = 0;
    },
    /** The order comes back undelivered after it was sent. */
    returnOrder(providerJobId: string): void {
      const order = orders.get(providerJobId);
      if (order !== undefined) orders.set(providerJobId, { ...order, returned: true });
    },
    /** Keeps the submitted PDF bytes on the orders, for a test that inspects them; off by default. */
    setKeepDocuments(next: boolean): void {
      keepDocuments = next;
    },
    setCapabilities(next: Partial<LetterProviderCapabilities>): void {
      Object.assign(INMEMORY_CAPABILITIES, next);
    },
    setClock(next: () => Temporal.Instant): void {
      clock = next;
    },
    reset(): void {
      scenario = DEFAULT_SCENARIO;
      clock = () => Temporal.Now.instant();
      Object.assign(INMEMORY_CAPABILITIES, DEFAULT_CAPABILITIES);
      nextJobNumber = 1;
      orders.clear();
      jobIdByReference.clear();
      statusCallsByJob.clear();
      quotedSpecs.length = 0;
      cancelRefusal = undefined;
      keepDocuments = false;
      throttledAnswers = 0;
      Object.assign(calls, NO_CALLS);
    },
  };
}

export const letterSimulator = createLetterSimulator();
