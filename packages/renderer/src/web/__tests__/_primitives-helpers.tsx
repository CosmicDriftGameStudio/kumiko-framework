import { defaultPrimitives } from "../primitives/index.tsx";
import { screen } from "./test-utils.tsx";

export const {
  Button,
  Banner,
  Field,
  Input,
  DataTable,
  Form,
  Text,
  Heading,
  Dialog,
  Card,
  Section,
} = defaultPrimitives;

const byTestId = (target: string | Element) =>
  typeof target === "string" ? screen.getByTestId(target) : target;

export const classesOf = (target: string | Element): string[] => [...byTestId(target).classList];

// Padding utilities of one element, sorted — every screen container must
// resolve to the same set.
export const paddingClasses = (el: Element | null | undefined): string[] =>
  (el?.className ?? "")
    .split(" ")
    .filter((c) => /^p[xytblr]?-/.test(c))
    .sort();

export const paddingOf = (testId: string): string[] => paddingClasses(screen.getByTestId(testId));
