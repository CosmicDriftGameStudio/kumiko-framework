import type { ReactNode } from "react";
import type { NavApi } from "./app/nav.tsx";
import {
  type BatchResult,
  type Command,
  createStore,
  type Dispatcher,
  type DispatcherStatus,
  type QueryOpts,
  type QueryResult,
  type StreamOpts,
  type WritableStore,
  type WriteOpts,
  type WriteResult,
} from "./headless/index.ts";
import type { CorePrimitives } from "./primitives.tsx";

export type MockWriteHandler = (
  type: string,
  payload: unknown,
  opts?: WriteOpts,
) => WriteResult<unknown> | Promise<WriteResult<unknown>>;

export type MockQueryHandler = (
  type: string,
  payload: unknown,
  opts?: QueryOpts,
) => QueryResult<unknown> | Promise<QueryResult<unknown>>;

export type MockBatchHandler = (
  commands: readonly Command[],
  opts?: WriteOpts,
) => BatchResult | Promise<BatchResult>;

export type MockQueryBatchHandler = (
  queries: readonly Command[],
  opts?: QueryOpts,
) => readonly QueryResult<unknown>[] | Promise<readonly QueryResult<unknown>[]>;

export type MockStreamHandler = (
  type: string,
  payload: unknown,
  opts?: StreamOpts,
) => AsyncGenerator<unknown, void, undefined>;

export type MockDispatcherOptions = {
  readonly initialStatus?: DispatcherStatus;
  readonly write?: MockWriteHandler;
  readonly query?: MockQueryHandler;
  // Absent = the dispatcher has no queryBatch, as an older one.
  readonly queryBatch?: MockQueryBatchHandler;
  readonly batch?: MockBatchHandler;
  readonly stream?: MockStreamHandler;
};

export type MockDispatcher = Dispatcher & {
  readonly statusStore: WritableStore<DispatcherStatus>;
  /** Everything the screen sent, in order: a single write, or each command of a batch. */
  readonly sent: { readonly type: string; readonly payload: unknown }[];
};

function mockQueryBatch(handler: MockQueryBatchHandler): NonNullable<Dispatcher["queryBatch"]> {
  return async (...args: Parameters<MockQueryBatchHandler>) => handler(...args);
}

export function createMockDispatcher(options: MockDispatcherOptions = {}): MockDispatcher {
  const writeHandler: MockWriteHandler = options.write ?? (() => ({ isSuccess: true, data: {} }));
  const queryHandler: MockQueryHandler = options.query ?? (() => ({ isSuccess: true, data: {} }));
  const streamHandler: MockStreamHandler = options.stream ?? async function* () {};

  // TData/TChunk exist only at the type level: the handler decides the payload, the
  // test asserts on it. The overload states the generic contract without a cast.
  // The implementations forward arguments unchanged so a spy handler records exactly the caller's arguments.
  const sent: { type: string; payload: unknown }[] = [];

  function write<TData = unknown>(
    type: string,
    payload: unknown,
    opts?: WriteOpts,
  ): Promise<WriteResult<TData>>;
  async function write(...args: Parameters<MockWriteHandler>): Promise<WriteResult<unknown>> {
    sent.push({ type: args[0], payload: args[1] });
    return writeHandler(...args);
  }

  function query<TData = unknown>(
    type: string,
    payload: unknown,
    opts?: QueryOpts,
  ): Promise<QueryResult<TData>>;
  async function query(...args: Parameters<MockQueryHandler>): Promise<QueryResult<unknown>> {
    return queryHandler(...args);
  }

  function stream<TChunk = unknown>(
    type: string,
    payload: unknown,
    opts?: StreamOpts,
  ): AsyncGenerator<TChunk, void, undefined>;
  function stream(
    ...args: Parameters<MockStreamHandler>
  ): AsyncGenerator<unknown, void, undefined> {
    return streamHandler(...args);
  }

  return {
    write,
    query,
    sent,
    batch: async (...args: Parameters<MockBatchHandler>) => {
      sent.push(...args[0]);
      return options.batch ? options.batch(...args) : { isSuccess: true, results: [] };
    },
    ...(options.queryBatch !== undefined && { queryBatch: mockQueryBatch(options.queryBatch) }),
    stream,
    statusStore: createStore<DispatcherStatus>(options.initialStatus ?? "online"),
    pendingWrites: () => [],
    pendingFiles: () => [],
  };
}

// Stubs render nothing and import no web code, so tests swap primitives without a DOM.
function renderNothing(): ReactNode {
  return null;
}

// Structural wrappers keep their children so content behind them stays testable.
function passChildren({ children }: { readonly children?: ReactNode }): ReactNode {
  return children;
}

const STUB_PRIMITIVES = {
  Button: renderNothing,
  Banner: renderNothing,
  Field: renderNothing,
  Input: renderNothing,
  DataTable: renderNothing,
  EmbeddedListInput: renderNothing,
  Form: renderNothing,
  Section: renderNothing,
  Card: renderNothing,
  Grid: renderNothing,
  GridCell: renderNothing,
  Text: renderNothing,
  Heading: renderNothing,
  Dialog: renderNothing,
  Modal: renderNothing,
  Drawer: renderNothing,
  Lightbox: renderNothing,
  ConfigSourceBadge: renderNothing,
  ConfigCascadeView: renderNothing,
  Link: renderNothing,
  Progress: renderNothing,
  StepBar: renderNothing,
  WizardStepGroup: passChildren,
  Tabs: renderNothing,
  StatusBadge: renderNothing,
  Metric: renderNothing,
  JsonView: renderNothing,
  FileValueList: renderNothing,
  KeyValueList: renderNothing,
  FillContainer: passChildren,
  PageHeader: renderNothing,
  MetricBand: passChildren,
  RecordBreadcrumb: renderNothing,
  RecordSummary: renderNothing,
  PhotoGrid: renderNothing,
  StepList: renderNothing,
  RecordSteps: renderNothing,
  ActionOverflowMenu: renderNothing,
  SecretReveal: renderNothing,
  StickyActionBar: renderNothing,
  CopyButton: renderNothing,
  ShareButton: renderNothing,
  PromoPanel: renderNothing,
  EmptyState: renderNothing,
} satisfies CorePrimitives;

/** A NavApi that stays on no route and ignores every call; pass what the test looks at. */
export function createStubNav(overrides: Partial<NavApi> = {}): NavApi {
  return {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
    ...overrides,
  };
}

export function createStubPrimitives(overrides: Partial<CorePrimitives> = {}): CorePrimitives {
  return { ...STUB_PRIMITIVES, ...overrides };
}
