#pragma once

#include <string>

namespace rncss::bench {

/** Platform-implemented helpers (Apple in BenchNativeApple.mm, Android in BenchNativeAndroid.cpp). */
std::string getPlatformThermalState();
std::string getPlatformResultsDir();
void setProcessStartMs(double ms);
double getRecordedProcessStartMs();
double nowMonotonicMs();

} // namespace rncss::bench
