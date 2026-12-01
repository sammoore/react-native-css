#import <Foundation/Foundation.h>
#include <NitroModules/HybridClassRegistry.hpp>

#include "BenchNativePlatform.hpp"
#include "HybridBenchNative.hpp"

namespace rncss::bench {

std::string getPlatformThermalState() {
  switch (NSProcessInfo.processInfo.thermalState) {
    case NSProcessInfoThermalStateNominal:
      return "nominal";
    case NSProcessInfoThermalStateFair:
      return "fair";
    case NSProcessInfoThermalStateSerious:
      return "serious";
    case NSProcessInfoThermalStateCritical:
      return "critical";
  }
  return "unknown";
}

std::string getPlatformResultsDir() {
  NSArray<NSString*>* paths =
      NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);
  NSString* docs = paths.firstObject;
  if (!docs) return "";
  return std::string([docs UTF8String]);
}

} // namespace rncss::bench

@interface BenchNativeAutolinking : NSObject
@end

@implementation BenchNativeAutolinking

+ (void)load {
  rncss::bench::setProcessStartMs(rncss::bench::nowMonotonicMs());
  margelo::nitro::HybridClassRegistry::registerHybridClass(
      "BenchNative", rncss::bench::HybridBenchNative::Class::get());
}

@end
