module.exports = {
  dependency: {
    platforms: {
      ios: {},
      android: {
        packageImportPath: "import com.rncss.benchnative.BenchNativePackage;",
        packageInstance: "new BenchNativePackage()",
      },
    },
  },
};
