import { describe, expect, test } from "bun:test";
import { DEFAULT_METRICS, metricQueryName } from "../../metrics/index.ts";
import { tenantKpiGroup } from "../index.ts";
import { tenantOverviewPanels } from "../overview-panels.ts";

describe("tenantKpiGroup", () => {
  test("is one stat group of the tenant figures, under the id and label the app gives", () => {
    const [group, ...rest] = tenantKpiGroup(DEFAULT_METRICS, {
      id: "operations",
      label: "Betrieb",
    });
    expect(rest).toEqual([]);
    if (group?.kind !== "stat-group") throw new Error("expected a stat group");
    expect(group.id).toBe("operations");
    expect(group.label).toBe("Betrieb");
    expect(group.stats.map((stat) => stat.query)).toEqual([
      metricQueryName("tenant", "active-users"),
      metricQueryName("tenant", "tenant-job-failures"),
      metricQueryName("tenant", "failed-deliveries"),
    ]);
  });

  test("a metric list without these figures yields no group", () => {
    expect(tenantKpiGroup([])).toEqual([]);
  });

  test("the bundled tenant overview opens with the same group", () => {
    const [first] = tenantOverviewPanels(DEFAULT_METRICS, { includeCapOverview: false });
    expect(first).toEqual(tenantKpiGroup(DEFAULT_METRICS)[0]);
  });
});
