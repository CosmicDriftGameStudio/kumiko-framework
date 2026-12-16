// Keeps the file store of device-controls.ts out of iCloud and computer backups; expo-file-system has no call for it.
const STORE_DIRECTORY = "kumiko-store";
const LAUNCH_RETURN =
  "    return super.application(application, didFinishLaunchingWithOptions: launchOptions)";
const MARKER = "// kumiko: store outside backups";

const EXCLUDE_STORE = `    ${MARKER}
    if let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
      var store = documents.appendingPathComponent("${STORE_DIRECTORY}", isDirectory: true)
      try? FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? store.setResourceValues(values)
    }
`;

function excludeStoreFromBackup(source) {
  if (source.includes(MARKER)) return source;
  if (!source.includes(LAUNCH_RETURN)) {
    throw new Error(
      "with-store-outside-backup: AppDelegate.swift has no launch return to insert before",
    );
  }
  return source.replace(LAUNCH_RETURN, `${EXCLUDE_STORE}${LAUNCH_RETURN}`);
}

module.exports = function withStoreOutsideBackup(config) {
  // Required here so the test can load the file without Expo installed.
  const { withAppDelegate } = require("expo/config-plugins");
  return withAppDelegate(config, (delegateConfig) => {
    delegateConfig.modResults.contents = excludeStoreFromBackup(delegateConfig.modResults.contents);
    return delegateConfig;
  });
};
module.exports.excludeStoreFromBackup = excludeStoreFromBackup;
