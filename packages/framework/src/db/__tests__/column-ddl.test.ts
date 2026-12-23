// The DDL of every column type and builder option.

import { expect, test } from "bun:test";
import {
  bigint,
  bigserial,
  boolean,
  integer,
  jsonb,
  plainDate,
  serial,
  table,
  text,
  timestamp,
  uuid,
} from "../dialect.ts";
import { renderTableDdl } from "../render-ddl.ts";
import { tableToMeta } from "../table-push.ts";

const created = timestamp("created", { withTimezone: true }).notNull().defaultNow();
const identity = bigint("id").primaryKey().generatedAlwaysAsIdentity();

test.each([
  ['"id" uuid PRIMARY KEY DEFAULT gen_random_uuid()', uuid("id").primaryKey().defaultRandom()],
  ['"body" text', text("body")],
  ['"name" text NOT NULL', text("name").notNull()],
  ['"count" integer DEFAULT 0', integer("count").default(0)],
  ['"id" serial PRIMARY KEY', serial("id").primaryKey()],
  ['"id" bigserial PRIMARY KEY', bigserial("id").primaryKey()],
  ['"amount" bigint NOT NULL', bigint("amount").notNull()],
  ['"active" boolean DEFAULT true', boolean("active").default(true)],
  ['"data" jsonb', jsonb("data")],
  ['"data" jsonb NOT NULL', jsonb("data").notNull()],
  ['"created" timestamp with time zone DEFAULT now() NOT NULL', created],
  ['"published_at" date NOT NULL', plainDate("published_at").notNull()],
  ['"id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY', identity],
])("%s", (line, column) => {
  expect(renderTableDdl(tableToMeta(table("single", { column })))).toEqual([
    `CREATE TABLE IF NOT EXISTS "single" (\n  ${line}\n);`,
  ]);
});

test("columns keep their order, a unique one adds an index", () => {
  const slug = text("slug").notNull().unique();
  const [create, ...indexes] = renderTableDdl(
    tableToMeta(table("mixed", { identity, slug, created })),
  );

  expect(create?.match(/"\w+"/g)).toEqual(['"mixed"', '"id"', '"slug"', '"created"']);
  expect(create).toContain('"slug" text NOT NULL');
  expect(indexes).toHaveLength(1);
  expect(indexes[0]).toMatch(/UNIQUE INDEX.*slug/);
});
