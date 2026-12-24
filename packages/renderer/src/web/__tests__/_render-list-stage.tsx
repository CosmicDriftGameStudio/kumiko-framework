// RenderList on the real web primitives for the render-list*.test.tsx files: a task list with plain
// defaults, a test names only the columns, the rows and the props it changes.

import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps, ReactNode } from "react";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  ExtensionSectionsProvider,
  kumikoDefaultTranslations,
  LocaleProvider,
  RenderList,
  type TranslationsByLocale,
} from "../../index.ts";
import { createMockDispatcher, render, screen } from "./test-utils.tsx";

export type ListOptions = Partial<ComponentProps<typeof RenderList>> & {
  readonly fields?: Readonly<Record<string, unknown>>;
  /** Default: every field. */
  readonly columns?: EntityListScreenDefinition["columns"];
  readonly headerSlot?: string;
  readonly extensions?: ComponentProps<typeof ExtensionSectionsProvider>["value"];
  readonly locale?: string;
  readonly texts?: TranslationsByLocale;
  /** Providers and siblings around the list, inside all others. */
  readonly around?: (list: ReactNode) => ReactNode;
  readonly into?: typeof render;
};

const taskFields = { title: { type: "text", sortable: true }, status: { type: "text" } };

function listTree(options: ListOptions) {
  const {
    fields = taskFields,
    columns = Object.keys(fields),
    headerSlot,
    extensions = {},
    locale = "en",
    texts = {},
    around = (list) => list,
    into: _into,
    ...props
  } = options;
  const definition: EntityListScreenDefinition = {
    id: "tasks:screen:task-list",
    type: "entityList",
    entity: "task",
    columns,
    ...(headerSlot !== undefined && {
      slots: { header: { react: { __component: headerSlot } } },
    }),
  };
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale })}
      fallbackBundles={[texts, kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <ExtensionSectionsProvider value={extensions}>
          {around(
            <RenderList
              screen={definition}
              entity={{ fields } as unknown as EntityDefinition}
              rows={[]}
              featureName="tasks"
              {...props}
            />,
          )}
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

export function mountList(options: ListOptions = {}) {
  const view = (options.into ?? render)(listTree(options));
  return {
    ...view,
    update: (changes: ListOptions) => view.rerender(listTree({ ...options, ...changes })),
  };
}

export const cellOf = (row: string, field: string) => screen.getByTestId(`cell-${row}-${field}`);
