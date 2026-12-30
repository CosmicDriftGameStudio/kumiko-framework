# AI pipeline step with settings example

One complete `defineAiStep`: a params schema, a prompt key, code defaults for
the provider, and a dry run. A tenant admin can then switch the step off or
change its params without a deploy. Use it for every LLM call that operators
should be able to tune.

The provider here is the mock from `@cosmicdrift/kumiko-ai-foundation/testing`.
`ai-triage` shows a ready-made AI task instead.
