# EU consumer subscription cancel example

Sells a subscription to consumers: consent texts per provider and the public
termination pages under `/legal/cancel`. Use it when your customers are private
persons and `billing-foundation` takes their money.

Mount `billingFeature` next to your provider feature and pass `billingRoutes` as
`extraRoutes`. The test uses the stub provider from `billing-foundation/testing`.
