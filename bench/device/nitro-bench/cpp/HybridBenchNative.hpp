#pragma once

#include <NitroModules/HybridObject.hpp>
#include <jsi/jsi.h>
#include <memory>
#include <string>

namespace rncss::bench {

using namespace margelo::nitro;

class HybridBenchNative : public HybridObject {
public:
  struct Class {
    using Base = HybridObject::Class;
    static constexpr const char* NON_NULL name = "BenchNative";
    static const std::shared_ptr<const HybridClass>& get();
  };

public:
  HybridBenchNative() = default;
  ~HybridBenchNative() override = default;

  facebook::jsi::Value collectGarbage(facebook::jsi::Runtime& runtime,
                                      const facebook::jsi::Value& thisValue,
                                      const facebook::jsi::Value* args,
                                      size_t count);
  double getMonotonicMs();
  double getProcessStartMs();
  double getOsFootprintBytes();
  double getOsPeakFootprintBytes();
  std::string getThermalState();
  std::string getResultsDir();
  std::string writeResultsFile(const std::string& filename, const std::string& content);

public:
  const std::shared_ptr<const HybridClass>& getHybridClass() override {
    return Class::get();
  }
};

} // namespace rncss::bench
