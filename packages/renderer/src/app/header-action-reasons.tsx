import type { ReactNode } from "react";
import { usePrimitives } from "../primitives.tsx";

// One muted line per distinct reason under the page header, so locked header buttons keep the
// height and baseline of normal buttons and the shell header is not stretched by text.
export function HeaderActionReasons({
  reasons,
  testId,
}: {
  readonly reasons: readonly string[];
  readonly testId: string;
}): ReactNode {
  const { Grid, Text } = usePrimitives();
  if (reasons.length === 0) return null;
  return (
    <Grid columns={1} testId={testId}>
      {reasons.map((reason) => (
        <Text key={reason} variant="muted">
          {reason}
        </Text>
      ))}
    </Grid>
  );
}
