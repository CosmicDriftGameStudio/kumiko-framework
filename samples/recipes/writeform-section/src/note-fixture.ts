// Server-free on purpose: the e2e mock dispatcher (browser bundle) imports
// this, so it must not pull in the feature's server-side code.
export const NOTE_DETAIL_FIELDS = {
  title: "Sample note",
  category: "question",
  priority: 2,
  body: "...",
};

// The same rows feed the plan options query, the write guard and the e2e mock, so the renderer's
// disabled radio and the server's refusal cannot drift apart.
export const PLAN_OPTIONS = [
  { value: "free", label: "Free", aside: "0 €/month" },
  { value: "pro", label: "Pro", aside: "12 €/month" },
  {
    value: "enterprise",
    label: "Enterprise",
    aside: "Price on request",
    disabled: true,
    hint: "Needs a signed contract first",
  },
] as const;
