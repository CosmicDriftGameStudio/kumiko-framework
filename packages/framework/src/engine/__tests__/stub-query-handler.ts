import type { defineFeature } from "../define-feature.ts";
import { stubQuery } from "./boot-fixtures.ts";

type FeatureRegistrar = Parameters<Parameters<typeof defineFeature>[1]>[0];

// Makes `<feature>:query:<name>` resolve so a fixture can reference a query without
// declaring its shape; boot validation rejects references to unregistered query handlers.
export function registerStubQueryHandler(r: FeatureRegistrar, name: string): void {
  r.queryHandler(stubQuery(name, { result: {} }));
}
