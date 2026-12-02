const path = require("path");

// Point autolinking directly at the real ../nitro-bench directory so package
// managers that materialize `file:` deps as per-file symlinks (e.g. Bun) still
// expose regular files for Expo / RN SwiftPM & Gradle autolinking.
module.exports = {
  dependencies: {
    "react-native-css-bench-native": {
      root: path.resolve(__dirname, "../nitro-bench"),
    },
  },
};
