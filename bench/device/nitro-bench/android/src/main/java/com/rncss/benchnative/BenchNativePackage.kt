package com.rncss.benchnative

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class BenchNativePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    initialize(reactContext)
    return emptyList()
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList()
  }

  companion object {
    @Volatile
    private var loaded = false

    @JvmStatic
    private external fun nativeInit(resultsDir: String)

    @Synchronized
    private fun initialize(context: ReactApplicationContext) {
      if (!loaded) {
        System.loadLibrary("BenchNative")
        loaded = true
      }
      val dir = context.getExternalFilesDir(null)?.absolutePath
        ?: context.filesDir.absolutePath
      nativeInit(dir)
    }
  }
}
