package com.chezteam.devicelink

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.time.Instant

/** Reads the installed package, including the package manager's update timestamp. */
object AppVersion {
    @Suppress("DEPRECATION")
    fun read(c:Context):JSONObject {
        val p=c.packageManager.getPackageInfo(c.packageName,0)
        val code=if(Build.VERSION.SDK_INT>=28) p.longVersionCode else p.versionCode.toLong()
        return JSONObject().put("known",true).put("packageName",c.packageName)
            .put("versionName",p.versionName ?: JSONObject.NULL).put("versionCode",code)
            .put("firstInstalledAt",Instant.ofEpochMilli(p.firstInstallTime).toString())
            .put("lastUpdatedAt",Instant.ofEpochMilli(p.lastUpdateTime).toString())
            .put("readAt",Instant.now().toString()).put("source","android_package_manager")
    }
}
