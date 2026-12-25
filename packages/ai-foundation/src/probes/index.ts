import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import type { FEATURE_NAME } from "../foundation-options.ts";
import { registerConnectionProbes } from "./connection-probes.ts";
import { registerExtractTestInvoiceProbe } from "./extract-test-invoice-probe.ts";
import { registerStandardModelProbe } from "./standard-model-probe.ts";

export { aiProbeTranslations } from "./i18n.ts";

export function registerAiProbes(r: FeatureRegistrar<typeof FEATURE_NAME>): void {
  registerConnectionProbes(r);
  registerStandardModelProbe(r);
  registerExtractTestInvoiceProbe(r);
}
