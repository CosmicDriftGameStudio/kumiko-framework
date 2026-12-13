import { NavigationContext, type ParamListBase, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { type ReactNode, useContext, useEffect } from "react";

// Ends left of where a track starts, and is wide enough for a fast swipe that has already left the edge when it counts.
const EDGE_WIDTH = 80;

function LimitToEdge(): ReactNode {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  useEffect(() => {
    navigation.setOptions({ gestureResponseDistance: { end: EDGE_WIDTH } });
    return () => navigation.setOptions({ gestureResponseDistance: undefined });
  }, [navigation]);
  return null;
}

/**
 * Since iOS 26 a sideways drag anywhere on a page goes back, which takes the finger away from a handle that is dragged
 * sideways. While this is mounted, only a swipe from the edge goes back. Outside a navigation it does nothing.
 */
export function EdgeBackSwipe(): ReactNode {
  return useContext(NavigationContext) === undefined ? null : <LimitToEdge />;
}
