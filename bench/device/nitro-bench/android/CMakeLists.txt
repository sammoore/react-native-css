cmake_minimum_required(VERSION 3.22.1)
project(BenchNative)

add_library(BenchNative SHARED
  "${CMAKE_CURRENT_LIST_DIR}/../cpp/HybridBenchNative.cpp"
  "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/BenchNativeAndroid.cpp"
)

target_compile_features(BenchNative PUBLIC cxx_std_20)
target_include_directories(BenchNative PRIVATE
  "${CMAKE_CURRENT_LIST_DIR}/../cpp"
)

find_package(fbjni REQUIRED CONFIG)
find_package(react-native-nitro-modules REQUIRED CONFIG)
find_package(ReactAndroid REQUIRED CONFIG)

target_link_libraries(BenchNative
  fbjni::fbjni
  react-native-nitro-modules::NitroModules
  ReactAndroid::jsi
  ReactAndroid::reactnative
)

# Match React Native's ReactAndroid/cmake-utils/folly-flags.cmake.
target_compile_definitions(BenchNative PRIVATE
  RN_SERIALIZABLE_STATE
  FOLLY_NO_CONFIG=1
  FOLLY_HAVE_CLOCK_GETTIME=1
  FOLLY_USE_LIBCPP=1
  FOLLY_CFG_NO_COROUTINES=1
  FOLLY_MOBILE=1
  FOLLY_HAVE_RECVMMSG=1
  FOLLY_HAVE_PTHREAD=1
  FOLLY_HAVE_XSI_STRERROR_R=1
)
