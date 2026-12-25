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
  }

  buildFeatures {
    compose = true
  }
}

dependencies {
  implementation(project(":core"))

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
}
