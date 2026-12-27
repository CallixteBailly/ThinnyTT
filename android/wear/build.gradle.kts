// The application of the watch: it pairs on its own, shows the glance as a list in Compose
// for Wear OS, one tile on the Material 3 renderer and one complication of short text.
// AGP 9 compiles the Kotlin itself; the Compose compiler plugin of Kotlin is applied here.
plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
}

android {
  namespace = "com.thinnytt.pocket.wear"

  compileSdk = 37

  defaultConfig {
    applicationId = "com.thinnytt.pocket.wear"
    minSdk = 26
    // Declared, and under 35: from 35 on, Android enforces edge to edge and these screens
    // do not pad the insets of the window yet. The level of the image of a watch will
    // decide in the end: this application never ran on a watch.
    targetSdk = 34
  }

  buildFeatures {
    compose = true
  }

  testOptions {
    // Robolectric reads the resources of the application from the JVM, no device needed.
    unitTests.isIncludeAndroidResources = true
  }

  // The tests of the watch read the specimens of the daemon the core keeps.
  sourceSets.getByName("test").resources.srcDir("../core/src/test/resources")
}

dependencies {
  implementation(project(":core"))
  implementation(libs.kotlinx.coroutines.core)

  // Compose for Wear OS: foundation and material3, no compose-material.
  implementation(libs.wear.compose.foundation)
  implementation(libs.wear.compose.material3)
  implementation(libs.activity.compose)

  // The tile on the Material 3 renderer. protolayout-material3 must be declared: the POM of
  // tiles carries it at runtime scope only, out of the classpath of compilation.
  implementation(libs.wear.tiles)
  implementation(libs.wear.protolayout)
  implementation(libs.wear.protolayout.material3)

  // The complication data source, with the suspending service of the ktx artifact.
  implementation(libs.wear.complications.data.source.ktx)

  // The tests of the state run on the JVM under Robolectric, no device or emulator.
  testImplementation(libs.junit)
  testImplementation(libs.robolectric)
  testImplementation(libs.androidx.test.core)
  testImplementation(libs.androidx.test.ext.junit)
  testImplementation(libs.kotlinx.coroutines.test)
  testImplementation(platform(libs.compose.bom))
  testImplementation(libs.compose.ui.test.junit4)
  debugImplementation(libs.compose.ui.test.manifest)

  // The instrumented tests of the rehearsal, on the emulator of the rehearsal only.
  androidTestImplementation(libs.junit)
  androidTestImplementation(libs.androidx.test.runner)
  androidTestImplementation(libs.androidx.test.rules)
  androidTestImplementation(libs.androidx.test.ext.junit)
  androidTestImplementation(libs.androidx.test.espresso.core)
  androidTestImplementation(libs.androidx.test.uiautomator)
  androidTestImplementation(platform(libs.compose.bom))
  androidTestImplementation(libs.compose.ui.test.junit4)
}
