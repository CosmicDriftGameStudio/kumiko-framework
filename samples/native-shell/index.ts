import { registerRootComponent } from "expo";
import { LogBox } from "react-native";
import { App } from "./App.tsx";

// Dev-mode warning banners sit on top of list pagers and swallow the first tap; the renderer's import cycles are known.
LogBox.ignoreLogs(["Require cycle"]);

registerRootComponent(App);
