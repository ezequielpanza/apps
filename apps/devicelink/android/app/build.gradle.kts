plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

import java.util.Properties

val signingProperties = Properties().apply {
    val propertiesFile = rootProject.file("signing.properties")
    if (propertiesFile.exists()) propertiesFile.inputStream().use(::load)
}

android { namespace = "com.chezteam.devicelink"; compileSdk = 35; buildToolsVersion = "35.0.0"
    // DeviceLink is now a standalone application, with its own identifier and
    // release key. Future DeviceLink updates must retain both values.
    defaultConfig { applicationId = "com.chezteam.devicelink"; minSdk = 26; targetSdk = 35; versionCode = 34; versionName = "0.3.34" }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    lint { checkReleaseBuilds = false }
    signingConfigs {
        create("release") {
            if (rootProject.file("signing.properties").exists()) {
                storeFile = rootProject.file("devicelink-release.jks")
                storeType = "JKS"
                storePassword = signingProperties.getProperty("storePassword")
                keyAlias = signingProperties.getProperty("keyAlias")
                keyPassword = signingProperties.getProperty("keyPassword")
            }
        }
    }
    buildTypes { getByName("release") { signingConfig = signingConfigs.getByName("release"); isMinifyEnabled = true
        proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt")) } }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}

android {
    testOptions { unitTests.isIncludeAndroidResources = true }
}
dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.14.1")
}

// Optional local SDK cache for offline Robolectric execution.
tasks.withType<org.gradle.api.tasks.testing.Test>().configureEach {
    System.getenv("DEVICE_LINK_ROBO_SDK_DIR")?.let {
        systemProperty("robolectric.dependency.dir", it)
        systemProperty("robolectric.offline", "true")
    }
}
dependencies { implementation("com.squareup.okhttp3:okhttp:4.12.0") }


