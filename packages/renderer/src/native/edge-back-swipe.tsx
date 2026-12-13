import { NavigationContext, type ParamListBase, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { type ReactNode, useContext, useEffect } from "react";

// Ends left of where a track starts, and is wide enough for a fast swipe that has already left the edge when it counts.
const EDGE_WIDTH = 80;

function LimitToEdge(): ReactNode {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  useEffect(() => {
    // Never lifted: a second handle may still be on the page, and the limit ends with the page anyway.
    navigation.setOptions({ gestureResponseDistance: { end: EDGE_WIDTH } });
  }, [navigation]);
  return null;
}

/**
 * Since iOS 26 a sideways drag anywhere on a page goes back, which takes the finger away from a handle that is dragged
 * sideways. A page that has shown this goes back only by a swipe from the edge. Outside a navigation it does nothing.
 */
export function EdgeBackSwipe(): ReactNode {
  return useContext(NavigationContext) === undefined ? null : <LimitToEdge />;
}
