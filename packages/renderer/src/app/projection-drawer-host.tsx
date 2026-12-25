import type { ReactNode } from "react";
import type { Translate } from "../headless/index.ts";
import { type DrawerDetailRenderer, DrawerHost } from "./action-form-body.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import type { useDrawerAction } from "./use-drawer-action.ts";

export type ProjectionDrawerModel = {
  readonly schema: FeatureSchema;
  readonly translate: Translate | undefined;
  readonly userRoles: Parameters<typeof DrawerHost>[0]["userRoles"];
  readonly drawer: ReturnType<typeof useDrawerAction>;
  readonly refreshRows: () => Promise<void>;
  readonly renderDetail?: DrawerDetailRenderer;
};

export function renderProjectionDrawerHost(model: ProjectionDrawerModel): ReactNode {
  const { schema, translate, userRoles, drawer, refreshRows, renderDetail } = model;
  return (
    <DrawerHost
      schema={schema}
      drawer={drawer}
      {...(renderDetail !== undefined && { renderDetail })}
      userRoles={userRoles}
      {...(translate !== undefined && { translate })}
      onSuccess={() => {
        drawer.closeDrawer();
        void refreshRows();
      }}
    />
  );
}
