plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

android {
    namespace = "com.weftoncopper.subatonik.wear"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.weftoncopper.subatonik"   // same id as the phone app (Wear OS pairing)
        minSdk = 30
        targetSdk = 34
        versionCode = 1001
        versionName = "1.0.0"
    }
    buildTypes { release { isMinifyEnabled = false; signingConfig = signingConfigs.getByName("debug") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.wear:wear:1.3.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
