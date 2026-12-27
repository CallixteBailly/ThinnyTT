// The core module: the types of the glance, the client of the daemon, the pairing and the
// store of the token. An Android library so the app and the wear modules share one
// compiled unit, but the sources of the reader and of the pairing keep to the JDK and the
// JVM unit tests run against them without a device or an emulator.
plugins {
  alias(libs.plugins.android.library)
}

android {
  namespace = "com.thinnytt.pocket.core"

  compileSdk = 37

  defaultConfig {
    minSdk = 26
  }
}

dependencies {
  // The client and the store suspend: the coroutines are declared here, not borrowed from
  // a dependency that happens to carry them.
  implementation(libs.datastore.preferences)
  implementation(libs.kotlinx.coroutines.core)
  // The model of the sessions keeps its state in mutableStateOf of Compose: the runtime
  // alone, no UI and no compiler plugin. The version comes from the BOM of the workspace.
  implementation(platform(libs.compose.bom))
  implementation(libs.compose.runtime)
  // The WebSocket of the link alone: the calls of the client stay on HttpURLConnection. The
  // public OkHttpLinkFactory carries an OkHttp type in its constructor, so the modules that
  // build on the core need OkHttp on their compile classpath: api, not implementation.
  api(libs.okhttp)

  testImplementation(libs.okhttp.mockwebserver)
  // The tests of the scripted link run the coroutines of the link on a test scheduler.
  testImplementation(libs.kotlinx.coroutines.test)
  testImplementation(libs.junit)
}
