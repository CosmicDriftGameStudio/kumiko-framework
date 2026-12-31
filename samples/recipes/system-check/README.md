# Health check for outside services example

<!-- show: src/feature.ts#probe -->

Mounts the system check screen and adds one live probe with `r.probe`. Use it
when an admin needs to know whether an outside service works right now, not only
whether its settings are filled in.

`exchangeRatesFeature` takes the function that pings the service, so the test can
switch the service off. The test starts a run over HTTP and reads the results.
