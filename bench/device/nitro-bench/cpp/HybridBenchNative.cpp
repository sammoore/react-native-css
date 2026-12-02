#include "HybridBenchNative.hpp"
#include "BenchNativePlatform.hpp"

#include <NitroModules/HybridClass.hpp>
#include <jsi/instrumentation.h>
#include <atomic>
#include <chrono>
#include <fstream>
#include <sstream>
#include <stdexcept>

#ifdef __APPLE__
#include <mach/mach.h>
#include <mach/task_info.h>
#endif

namespace rncss::bench {

namespace {

std::atomic<double> gProcessStartMs{0.0};

#ifdef __ANDROID__
double parseProcStatusKb(const char* key) {
  std::ifstream in("/proc/self/status");
  if (!in.is_open()) return 0.0;
  std::string line;
  const std::string prefix(key);
  while (std::getline(in, line)) {
    if (line.rfind(prefix, 0) == 0) {
      std::istringstream iss(line.substr(prefix.size()));
      double kb = 0.0;
      if (iss >> kb) return kb * 1024.0;
    }
  }
  return 0.0;
}
#endif

#ifdef __APPLE__
bool readAppleVmInfo(task_vm_info_data_t& info) {
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  kern_return_t kr = task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count);
  return kr == KERN_SUCCESS;
}
#endif

} // namespace

double nowMonotonicMs() {
  using namespace std::chrono;
  auto now = steady_clock::now().time_since_epoch();
  return duration_cast<duration<double, std::milli>>(now).count();
}

void setProcessStartMs(double ms) {
  double expected = 0.0;
  gProcessStartMs.compare_exchange_strong(expected, ms);
}

double getRecordedProcessStartMs() {
  double val = gProcessStartMs.load();
  if (val == 0.0) {
    val = nowMonotonicMs();
    setProcessStartMs(val);
  }
  return val;
}

const std::shared_ptr<const HybridClass>& HybridBenchNative::Class::get() {
  static const auto clazz = HybridClass::create<Class>([](HybridClass& clazz) {
    clazz.registerHybridConstructor(+[]() {
      return std::make_shared<HybridBenchNative>();
    });
    clazz.registerRawHybridMethod("collectGarbage", 0, &HybridBenchNative::collectGarbage);
    clazz.registerHybridMethod("getMonotonicMs", &HybridBenchNative::getMonotonicMs);
    clazz.registerHybridMethod("getProcessStartMs", &HybridBenchNative::getProcessStartMs);
    clazz.registerHybridMethod("getOsFootprintBytes", &HybridBenchNative::getOsFootprintBytes);
    clazz.registerHybridMethod("getOsPeakFootprintBytes", &HybridBenchNative::getOsPeakFootprintBytes);
    clazz.registerHybridMethod("getThermalState", &HybridBenchNative::getThermalState);
    clazz.registerHybridMethod("getResultsDir", &HybridBenchNative::getResultsDir);
    clazz.registerHybridMethod("writeResultsFile", &HybridBenchNative::writeResultsFile);
  });
  return clazz;
}

facebook::jsi::Value HybridBenchNative::collectGarbage(facebook::jsi::Runtime& runtime,
                                                       const facebook::jsi::Value&,
                                                       const facebook::jsi::Value*,
                                                       size_t) {
  runtime.instrumentation().collectGarbage("bench");
  return facebook::jsi::Value::undefined();
}

double HybridBenchNative::getMonotonicMs() {
  return nowMonotonicMs();
}

double HybridBenchNative::getProcessStartMs() {
  return getRecordedProcessStartMs();
}

double HybridBenchNative::getOsFootprintBytes() {
#ifdef __APPLE__
  task_vm_info_data_t info{};
  if (readAppleVmInfo(info)) {
    return static_cast<double>(info.phys_footprint);
  }
  return 0.0;
#elif defined(__ANDROID__)
  return parseProcStatusKb("VmRSS:");
#else
  return 0.0;
#endif
}

double HybridBenchNative::getOsPeakFootprintBytes() {
#ifdef __APPLE__
  task_vm_info_data_t info{};
  if (readAppleVmInfo(info)) {
    return static_cast<double>(info.ledger_phys_footprint_peak);
  }
  return 0.0;
#elif defined(__ANDROID__)
  return parseProcStatusKb("VmHWM:");
#else
  return 0.0;
#endif
}

std::string HybridBenchNative::getThermalState() {
  return getPlatformThermalState();
}

std::string HybridBenchNative::getResultsDir() {
  return getPlatformResultsDir();
}

std::string HybridBenchNative::writeResultsFile(const std::string& filename, const std::string& content) {
  const std::string dir = getPlatformResultsDir();
  if (dir.empty()) {
    throw std::runtime_error("BenchNative: results directory is not initialized");
  }
  const std::string path = dir + "/" + filename;
  const std::string tmpPath = path + ".tmp";
  {
    std::ofstream out(tmpPath, std::ios::binary | std::ios::trunc);
    if (!out.is_open()) {
      throw std::runtime_error("BenchNative: failed to open " + tmpPath + " for writing");
    }
    out.write(content.data(), static_cast<std::streamsize>(content.size()));
    out.flush();
    if (!out.good()) {
      throw std::runtime_error("BenchNative: failed writing " + tmpPath);
    }
  }
  if (std::rename(tmpPath.c_str(), path.c_str()) != 0) {
    throw std::runtime_error("BenchNative: failed renaming " + tmpPath + " to " + path);
  }
  return path;
}

} // namespace rncss::bench
