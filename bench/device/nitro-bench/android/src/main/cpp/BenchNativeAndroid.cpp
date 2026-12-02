#include <NitroModules/HybridClassRegistry.hpp>
#include <fbjni/fbjni.h>
#include <jni.h>
#include <mutex>
#include <string>

#include "BenchNativePlatform.hpp"
#include "HybridBenchNative.hpp"

namespace rncss::bench {

namespace {
std::mutex gDirMutex;
std::string gResultsDir;
} // namespace

std::string getPlatformThermalState() {
  // On Android, the host driver reads exact skin/battery temperatures via
  // `adb shell dumpsys thermalservice` and `dumpsys battery`.
  return "unknown";
}

std::string getPlatformResultsDir() {
  std::lock_guard<std::mutex> lock(gDirMutex);
  return gResultsDir;
}

void setPlatformResultsDir(const std::string& dir) {
  std::lock_guard<std::mutex> lock(gDirMutex);
  gResultsDir = dir;
}

} // namespace rncss::bench

extern "C" JNIEXPORT void JNICALL
Java_com_rncss_benchnative_BenchNativePackage_nativeInit(
    JNIEnv* env,
    jclass,
    jstring jResultsDir) {
  if (!jResultsDir) return;
  const char* chars = env->GetStringUTFChars(jResultsDir, nullptr);
  if (chars) {
    rncss::bench::setPlatformResultsDir(chars);
    env->ReleaseStringUTFChars(jResultsDir, chars);
  }
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  rncss::bench::setProcessStartMs(rncss::bench::nowMonotonicMs());
  return facebook::jni::initialize(vm, [] {
    margelo::nitro::HybridClassRegistry::registerHybridClass(
        "BenchNative", rncss::bench::HybridBenchNative::Class::get());
  });
}
