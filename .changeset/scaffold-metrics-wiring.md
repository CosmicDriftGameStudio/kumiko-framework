---
"@cosmicdrift/kumiko-dev-server": patch
---

The create-kumiko-app scaffold wires /metrics to PROMETHEUS_METRICS_TOKEN.

<!-- kumiko-changes
feature: dev-server
type: fix
title: Scaffolded apps enable /metrics when PROMETHEUS_METRICS_TOKEN is set
detail: bin/main.ts of both starters now passes resolveObservabilityWiring(PROMETHEUS_METRICS_TOKEN) to runProdApp and bin/env-schema.ts declares the variable. Before, setting the token had no effect and prod boots only logged the missing-token warning. .env.example documents the variable. Apps scaffolded earlier add two things by hand: in bin/env-schema.ts extend the env schema with prometheusMetricsEnvSchema (blank starter: `extend: prometheusMetricsEnvSchema`, demo starter: `...prometheusMetricsEnvSchema.shape`), and in bin/main.ts spread ...resolveObservabilityWiring(process.env["PROMETHEUS_METRICS_TOKEN"]) into the runProdApp options after ...kmsWiring (both imported from @cosmicdrift/kumiko-framework/observability).
-->
