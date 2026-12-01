require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# React Native CLI 20 discovers iOS dependencies via podspec; native sources
# build through Package.swift (SwiftPM + Nitro V1).
Pod::Spec.new do |s|
  s.name = "BenchNative"
  s.version = package["version"]
  s.summary = package["description"]
  s.homepage = "https://github.com/nativewind/react-native-css"
  s.license = "MIT"
  s.authors = "NativeWind"
  s.source = { :path => "." }
  s.ios.deployment_target = "16.0"
end
