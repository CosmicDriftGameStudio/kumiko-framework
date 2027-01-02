import { expect, test } from "bun:test";
import { defineFeature, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { deliverySuite } from "./delivery-stage.ts";

const INCIDENT = "steps-probe:notify:incident";
const STEPS =
  '<div data-steps="stage"><span data-step="reported">Reported</span>' +
  '<span data-step="investigating">Investigating</span><span data-step="resolved">Resolved</span></div>';
const probe = defineFeature("steps-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "incident",
    variables: { stage: templateVariable.steps({ required: true }) },
    template: { en: { body: STEPS } },
    meta: { en: { subject: "Incident" } },
  });
});

const { send, transport } = deliverySuite({ features: [probe] });

test("a mail shows only the steps the sender reports as reached", async () => {
  const { id, tenantId } = userOfNewTenant();
  const email = `${id}@test.local`;
  const data = { stage: ["reported", "resolved"] };
  await send(tenantId, INCIDENT, { route: { email }, data, immediate: true });
  const html = transport.sent.find(({ to }) => to === email)?.html;
  expect(html).toContain("Reported");
  expect(html).toContain("Resolved");
  expect(html).not.toContain("Investigating");
});
