// Reads the subscription offers of an OpenIAP product without knowing the library's types.

export type OfferUnit = "day" | "week" | "month" | "year";

/** The first phase of a subscription when it differs from the regular one: free or reduced. */
export type IntroOffer = {
  /** Formatted price of the phase; empty for a free phase. */
  readonly price: string;
  readonly free: boolean;
  readonly unit: OfferUnit;
  readonly count: number;
};

export type AndroidOffer = {
  readonly token: string;
  readonly isBasePlan: boolean;
  readonly hasFreePhase: boolean;
  readonly recurringPrice: string | null;
  readonly introOffer: IntroOffer | null;
};

const DAYS_PER_WEEK = 7;
const IOS_PAID_MODES: readonly unknown[] = ["pay-up-front", "pay-as-you-go"];
const ISO_UNIT: Readonly<Record<string, OfferUnit>> = {
  D: "day",
  W: "week",
  M: "month",
  Y: "year",
};

export function fieldOf(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Reflect.get(value, key)
    : undefined;
}

const isOfferUnit = (value: unknown): value is OfferUnit =>
  Object.values(ISO_UNIT).some((unit) => unit === value);

function introOf(price: string, unit: OfferUnit, count: number): IntroOffer {
  const isWeeks = unit === "day" && count % DAYS_PER_WEEK === 0;
  return {
    price,
    free: price === "",
    unit: isWeeks ? "week" : unit,
    count: isWeeks ? count / DAYS_PER_WEEK : count,
  };
}

// a base plan has one pricing phase, an offer with an intro has the intro phase first
function androidIntroOf(phases: readonly unknown[]): IntroOffer | null {
  if (phases.length < 2) return null;
  const [phase] = phases;
  const period = fieldOf(phase, "billingPeriod");
  const match = typeof period === "string" ? /^P(\d+)([DWMY])$/.exec(period) : null;
  const unit = ISO_UNIT[match?.[2] ?? ""];
  if (!match || unit === undefined) return null;
  const free = Number(fieldOf(phase, "priceAmountMicros")) === 0;
  const cyclesField = Number(fieldOf(phase, "billingCycleCount"));
  const cycles = Number.isInteger(cyclesField) && cyclesField >= 1 ? cyclesField : 1;
  // a reduced price over several cycles is not one "price for this long"
  if (!free && cycles > 1) return null;
  const price = free ? "" : fieldOf(phase, "formattedPrice");
  if (typeof price !== "string" || (!free && price === "")) return null;
  return introOf(price, unit, Number(match[1]) * cycles);
}

function androidOfferOf(offer: unknown): AndroidOffer | null {
  const token = fieldOf(offer, "offerTokenAndroid");
  if (typeof token !== "string" || token === "") return null;
  const id = fieldOf(offer, "id");
  const list = fieldOf(fieldOf(offer, "pricingPhasesAndroid"), "pricingPhaseList");
  const phases: readonly unknown[] = Array.isArray(list) ? list : [];
  const recurring = fieldOf(phases.at(-1), "formattedPrice");
  return {
    token,
    isBasePlan:
      id === undefined || id === null || id === "" || id === fieldOf(offer, "basePlanIdAndroid"),
    hasFreePhase: phases.some((phase) => Number(fieldOf(phase, "priceAmountMicros")) === 0),
    recurringPrice: typeof recurring === "string" && recurring !== "" ? recurring : null,
    introOffer: androidIntroOf(phases),
  };
}

/** Play lists offers in no fixed order: a free phase wins over a reduced one, then the base plan. */
export function chosenAndroidOffer(product: unknown): AndroidOffer | null {
  const listed = fieldOf(product, "subscriptionOffers");
  if (!Array.isArray(listed)) return null;
  const offers = listed.flatMap((offer: unknown) => androidOfferOf(offer) ?? []);
  return (
    offers.find((offer) => !offer.isBasePlan && offer.hasFreePhase) ??
    offers.find((offer) => !offer.isBasePlan && offer.introOffer !== null) ??
    offers.find((offer) => offer.isBasePlan) ??
    offers[0] ??
    null
  );
}

/** The App Store keeps the offer on the product; whether this user may have it is a separate question. */
export function iosIntroOffer(product: unknown): IntroOffer | null {
  const mode = fieldOf(product, "introductoryPricePaymentModeIOS");
  const free = mode === "free-trial";
  if (!free && !IOS_PAID_MODES.includes(mode)) return null;
  const unit = fieldOf(product, "introductoryPriceSubscriptionPeriodIOS");
  const periods = Number(fieldOf(product, "introductoryPriceNumberOfPeriodsIOS"));
  if (!isOfferUnit(unit) || !Number.isInteger(periods) || periods < 1) return null;
  if (mode === "pay-as-you-go" && periods > 1) return null;
  const price = free ? "" : fieldOf(product, "introductoryPriceIOS");
  if (typeof price !== "string" || (!free && price === "")) return null;
  return introOf(price, unit, periods);
}
