// The iPad sidebar is UISplitViewController through react-native-screens' SplitHost, whose native
// code is only compiled when RNS_GAMMA_ENABLED is set while the pods install.
const { withPodfile } = require("expo/config-plugins");

const GAMMA_LINE = "ENV['RNS_GAMMA_ENABLED'] ||= '1'";

module.exports = function withSplitView(config) {
  return withPodfile(config, (podfileConfig) => {
    const contents = podfileConfig.modResults.contents;
    if (!contents.includes(GAMMA_LINE)) {
      podfileConfig.modResults.contents = `${GAMMA_LINE}\n${contents}`;
    }
    return podfileConfig;
  });
};
