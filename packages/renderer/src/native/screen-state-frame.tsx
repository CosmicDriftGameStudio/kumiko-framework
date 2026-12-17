import type { ReactNode } from "react";
import { ScrollView } from "react-native";

export function NativeScreenStateFrame({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <ScrollView testID="screen-state-frame" contentInsetAdjustmentBehavior="automatic">
      {children}
    </ScrollView>
  );
}
