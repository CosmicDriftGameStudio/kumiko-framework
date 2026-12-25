import { ChevronLeft } from "lucide-react";
import { Fragment, type ReactNode, useMemo } from "react";
import {
  activeNavLabel,
  type BreadcrumbCrumb,
  resolveDetailBreadcrumb,
  screenTitleKey,
} from "../../app/shell-breadcrumb.ts";
import { resolveNavigation } from "../../headless/index.ts";
import type { AppSchema } from "../../index.ts";
import { lastSegment, useNav, usePageHeaderCompact, useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../ui/breadcrumb.tsx";
import { buildNavRegistrySliceForApp } from "./nav-tree.tsx";
import { usePageHeaderSlot } from "./page-header-slot.tsx";

export function useHeaderRoute({
  appSchema,
  user,
  allowedNavQns,
  navInBar,
}: {
  readonly appSchema: AppSchema;
  readonly user: { readonly id: string; readonly roles: readonly string[] } | undefined;
  readonly allowedNavQns: ReadonlySet<string> | undefined;
  readonly navInBar: boolean;
}) {
  const nav = useNav();
  const t = useTranslation();
  const slot = usePageHeaderSlot();
  const compact = usePageHeaderCompact();
  const tree = useMemo(() => {
    const source = buildNavRegistrySliceForApp(appSchema);
    return resolveNavigation({ source, ...(user !== undefined && { user }) });
  }, [appSchema, user]);
  const allowedTree = useMemo(() => {
    if (allowedNavQns === undefined) return undefined;
    const source = buildNavRegistrySliceForApp(appSchema, allowedNavQns);
    return resolveNavigation({ source, ...(user !== undefined && { user }) });
  }, [appSchema, user, allowedNavQns]);

  const allScreens = useMemo(
    () => appSchema.features.flatMap((f) => f.screens),
    [appSchema.features],
  );
  const standInScreenId = slot?.breadcrumbScreenId;
  const screenId = standInScreenId ?? nav.route?.screenId;
  // The qualified id wins: two features can share a short screen id.
  const screenType = (
    allScreens.find((s) => s.id === screenId) ??
    allScreens.find((s) => lastSegment(s.id) === screenId)
  )?.type;
  const entityId = standInScreenId !== undefined ? undefined : nav.route?.entityId;
  const crumbs = useMemo((): readonly BreadcrumbCrumb[] | undefined => {
    if (screenId === undefined) return undefined;
    // A nav entry on an edit screen means "create"; an existing record (entityId in
    // the route) is reached from the list, so the list crumb wins over the nav label.
    if (entityId !== undefined) {
      const detailCrumbs = resolveDetailBreadcrumb(allScreens, screenId, t);
      if (detailCrumbs !== undefined && detailCrumbs.length > 1) return detailCrumbs;
    }
    const navLabel =
      (allowedTree !== undefined ? activeNavLabel(allowedTree, screenId, t) : undefined) ??
      activeNavLabel(tree, screenId, t);
    if (navLabel !== undefined) return [{ label: navLabel }];
    return resolveDetailBreadcrumb(allScreens, screenId, t, {
      creating: standInScreenId === undefined && entityId === undefined,
    });
  }, [allScreens, screenId, standInScreenId, entityId, t, tree, allowedTree]);

  // A stand-in without a translated title must not surface the raw i18n key.
  const standInUntitled =
    standInScreenId !== undefined && crumbs?.at(-1)?.label === screenTitleKey(standInScreenId);
  const bodyTitle = slot?.bodyTitle === true;
  const recordTitle = slot?.recordTitle;
  const hiddenBySlot = slot?.breadcrumbHidden === true && standInScreenId === undefined;
  const baseCrumbs = hiddenBySlot || standInUntitled ? undefined : crumbs;
  const visibleCrumbs =
    baseCrumbs !== undefined && recordTitle !== undefined && baseCrumbs.length > 0
      ? [...baseCrumbs.slice(0, -1), { label: recordTitle }, ...baseCrumbs.slice(-1)]
      : baseCrumbs;
  // The screen's own title block is the h1, so the bar names the list the record belongs to. It is
  // picked from the nav crumbs, not from visibleCrumbs: a record title inserted there must not
  // take the parent's place.
  // Phone: "‹ parent" or the record's short title. Desktop: only "parent ›", the body shows the title.
  // A screen that draws its own breadcrumb hides the bar's crumbs, but its parent link stays.
  const titleCrumbs = standInUntitled ? undefined : crumbs;
  const parentCrumb = titleCrumbs?.at(-2);
  // A record's short title replaces the "‹ parent" link on the phone; going back is the gesture or menu.
  const phoneRecordTitle = slot?.narrowRecordTitle ?? recordTitle;
  const phoneShowsRecordTitle = bodyTitle && compact && phoneRecordTitle !== undefined;
  const parentOnly = bodyTitle && compact && parentCrumb !== undefined && !phoneShowsRecordTitle;
  // The bottom bar leaves no drawer to go back through, so the record title gets an arrow.
  const backCrumb = phoneShowsRecordTitle && navInBar ? parentCrumb : undefined;
  const bodyTitleCrumbs = (): readonly BreadcrumbCrumb[] => {
    if (phoneShowsRecordTitle) return [{ label: phoneRecordTitle }];
    return parentCrumb === undefined ? [] : [parentCrumb];
  };
  return {
    screenType,
    crumbs: bodyTitle ? bodyTitleCrumbs() : visibleCrumbs,
    parentOnly,
    backCrumb,
    bodyTitle,
    leadsToBodyTitle: bodyTitle && !compact,
  };
}

export function ShellBackArrow({ crumb }: { readonly crumb: BreadcrumbCrumb }): ReactNode {
  const nav = useNav();
  const screenId = crumb.screenId;
  if (screenId === undefined) return null;
  return (
    <BreadcrumbLink
      href="#"
      aria-label={crumb.label}
      className="-me-3 flex size-11 shrink-0 items-center justify-center rounded-md text-foreground"
      onClick={(e) => {
        e.preventDefault();
        nav.navigate({ screenId });
      }}
    >
      <ChevronLeft className="size-5" aria-hidden="true" />
    </BreadcrumbLink>
  );
}

// The bar's breadcrumb: only the page title truncates, parents stay whole and leave when the space is too narrow.
export function ShellBreadcrumb({
  crumbs,
  parentOnly,
  bodyTitle,
  leadsToBodyTitle,
  titleOverride,
}: {
  readonly crumbs: readonly BreadcrumbCrumb[] | undefined;
  readonly parentOnly: boolean;
  readonly bodyTitle: boolean;
  /** The one crumb is the parent, followed by a separator that points at the body's heading. */
  readonly leadsToBodyTitle: boolean;
  readonly titleOverride: string | undefined;
}): ReactNode {
  const nav = useNav();
  const t = useTranslation();
  if (crumbs === undefined || crumbs.length === 0) return null;
  const crumbContent = (crumb: BreadcrumbCrumb, isLast: boolean): ReactNode => {
    const screenId = crumb.screenId;
    if (screenId !== undefined && (!isLast || parentOnly || leadsToBodyTitle)) {
      return (
        <BreadcrumbLink
          href="#"
          className={cn(
            "whitespace-nowrap text-foreground-secondary",
            parentOnly && "text-[17px] font-semibold text-foreground",
          )}
          onClick={(e) => {
            e.preventDefault();
            nav.navigate({ screenId });
          }}
        >
          {parentOnly && (
            <ChevronLeft className="me-0.5 inline size-4 align-text-bottom" aria-hidden="true" />
          )}
          {crumb.label}
        </BreadcrumbLink>
      );
    }
    if (isLast && bodyTitle && !leadsToBodyTitle) {
      return <span className="truncate text-lg font-semibold text-foreground">{crumb.label}</span>;
    }
    if (isLast && !leadsToBodyTitle) {
      return (
        <h1
          aria-current="page"
          title={titleOverride ?? crumb.label}
          className="truncate text-lg font-semibold text-foreground"
        >
          {titleOverride ?? crumb.label}
        </h1>
      );
    }
    return (
      <BreadcrumbPage className="whitespace-nowrap text-foreground-secondary">
        {crumb.label}
      </BreadcrumbPage>
    );
  };
  return (
    <Breadcrumb className="min-w-0" aria-label={t("kumiko.breadcrumb.label")}>
      <BreadcrumbList className="flex-nowrap gap-1.5 sm:gap-1.5">
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <Fragment key={crumb.screenId ?? crumb.label}>
              {index > 0 && (
                <BreadcrumbSeparator className="hidden text-muted-foreground @xs:inline-flex [&>svg]:size-3.5" />
              )}
              {/* Only the page title truncates; a shrinking parent crumb would slide under it,
                  so it stays whole and leaves when the space gets too narrow for both. */}
              <BreadcrumbItem
                className={cn(isLast ? "min-w-0" : "hidden shrink-0 @xs:inline-flex")}
              >
                {crumbContent(crumb, isLast)}
              </BreadcrumbItem>
              {leadsToBodyTitle && (
                <BreadcrumbSeparator className="text-muted-foreground [&>svg]:size-3.5" />
              )}
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
