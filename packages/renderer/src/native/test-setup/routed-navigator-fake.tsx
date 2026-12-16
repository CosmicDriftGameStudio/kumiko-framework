import type { NavigationHelpers, ParamListBase } from "@react-navigation/native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";

await import("./react-native-web-alias.ts");
const { createNavigatorFactory, StackRouter, useNavigationBuilder } = await import(
  "@react-navigation/native"
);

type ScreenElementProps = { readonly name: string } & Record<string, unknown>;

const screenOptions: NativeStackNavigationOptions = {};
let activeNavigation: NavigationHelpers<ParamListBase> | undefined;
let observeTopOptions: ((options: NativeStackNavigationOptions) => void) | undefined;

const { Screen: RoutedScreen } = createNavigatorFactory(RoutedNavigator)();

/** A real stack router (so initial state, keys and back work) that shows only the top page, like the native stack's visible page. */
export function RoutedNavigator({ children }: { readonly children: ReactNode }): ReactNode {
  const screens = Children.toArray(children)
    .filter((child): child is ReactElement<ScreenElementProps> => isValidElement(child))
    .map((child) => createElement(RoutedScreen, { ...child.props, key: child.props.name }));
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder(StackRouter, {
    children: screens,
    screenOptions,
  });
  activeNavigation = navigation;
  const top = state.routes[state.index];
  observeTopOptions?.(top === undefined ? {} : (descriptors[top.key]?.options ?? {}));
  return (
    <NavigationContent>
      {top === undefined ? null : descriptors[top.key]?.render()}
    </NavigationContent>
  );
}

export function routedNavigation(): NavigationHelpers<ParamListBase> {
  if (activeNavigation === undefined) throw new Error("no navigation mounted");
  return activeNavigation;
}

export function forgetRoutedNavigation(): void {
  activeNavigation = undefined;
}

/** Sees the options of the top page on every navigator render; call from `beforeAll`, and with `undefined` from `afterAll`. */
export function observeRoutedTopOptions(
  observer: ((options: NativeStackNavigationOptions) => void) | undefined,
): void {
  observeTopOptions = observer;
}
