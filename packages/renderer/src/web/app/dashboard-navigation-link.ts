import {
  type DashboardNavigationTarget,
  dashboardNavigationParts,
} from "../../app/dashboard-navigation-target.ts";
import type { NavApi } from "../../app/nav.tsx";

export type DashboardNavigationLink = {
  readonly href: string;
  readonly onPress: () => void;
};

export function optionalDashboardNavigationLink(
  nav: NavApi,
  navigate: DashboardNavigationTarget | undefined,
): DashboardNavigationLink | undefined {
  return navigate === undefined ? undefined : dashboardNavigationLink(nav, navigate);
}

export function dashboardNavigationLink(
  nav: NavApi,
  navigate: DashboardNavigationTarget,
): DashboardNavigationLink {
  const { target, options } = dashboardNavigationParts(navigate);
  return {
    href: nav.hrefFor(target, options),
    onPress: () => nav.navigate(target, options),
  };
}
