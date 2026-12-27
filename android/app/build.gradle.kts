// The phone application: two screens in Compose Material 3 and the widget of the home
// screen. The Compose compiler plugin of Kotlin is applied here; AGP 9 compiles the Kotlin
// itself (built-in Kotlin), so no org.jetbrains.kotlin.android plugin appears.
plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
}

android {
  namespace = "com.thinnytt.pocket.app"

  compileSdk = 37

  defaultConfig {
    applicationId = "com.thinnytt.pocket.app"
    minSdk = 26
    // The level the emulator ran. From 35 on, Android enforces edge to edge and these
    // screens do not pad the insets of the window yet.
    targetSdk = 34
    // The runner of the instrumented tests. Declared now so the unit tests on the JVM and
    // the instrumented tests of the plan to come read the same one.
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
  }

  buildFeatures {
    compose = true
  }

  testOptions {
    // Robolectric reads the resources of the application from the JVM, no device needed.
    unitTests.isIncludeAndroidResources = true
  }

  // The tests of the application read the specimens of the daemon the core keeps.
  sourceSets.getByName("test").resources.srcDir("../core/src/test/resources")
}

dependencies {
  implementation(project(":core"))
  implementation(libs.kotlinx.coroutines.core)

  implementation(platform(libs.compose.bom))
  implementation(libs.compose.material3)
  implementation(libs.activity.compose)
  implementation(libs.glance.appwidget)

  // The tests of the screens run on the JVM under Robolectric, no device or emulator.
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
  androidTestImplementation(libs.glance.appwidget.testing)
}
