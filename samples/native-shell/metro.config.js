const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

// The workspace root carries a newer react than react-native accepts. Resolving these from the shell's own
// node_modules keeps a single copy, even for imports made from files under packages/.
const pinnedToShell =
  /^(react|react-native|react-native-[a-z-]+|@react-native-[a-z-]+\/[^/]+|@react-navigation\/[^/]+|expo-symbols)(\/.*)?$/;
const shellOrigin = path.join(projectRoot, "index.ts");

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // The PDF viewer of the web renderer never runs on a phone, and Hermes cannot compile pdfjs-dist.
  if (moduleName.startsWith("pdfjs-dist")) return { type: "empty" };
  const pinned = pinnedToShell.test(moduleName);
  return context.resolveRequest(
    pinned ? { ...context, originModulePath: shellOrigin } : context,
    moduleName,
    platform,
  );
};

module.exports = config;
