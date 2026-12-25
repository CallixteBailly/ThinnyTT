// Root build script: the plugins are declared here apply false, the three modules apply
// them with the versions of the catalog. AGP 9 compiles Kotlin on its own (built-in
// Kotlin), so no org.jetbrains.kotlin.android plugin is applied anywhere.
plugins {
  alias(libs.plugins.android.application) apply false
  alias(libs.plugins.android.library) apply false
  alias(libs.plugins.kotlin.compose) apply false
}
