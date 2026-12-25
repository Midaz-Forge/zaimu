package app.selfupdate

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.DigestInputStream
import java.security.MessageDigest
import kotlin.concurrent.thread

@InvokeArg
class CheckArgs {
    var endpoints: Array<String> = emptyArray()
}

@InvokeArg
class InstallArgs {
    var silent = false
}

private class Release(val version: String, val versionCode: Long, val url: String, val sha256: String)

/** Manifest platform of each Android ABI (written by .github/scripts/build-native.py). */
private val PLATFORMS = mapOf(
    "arm64-v8a" to "android-aarch64",
    "armeabi-v7a" to "android-armv7",
    "x86" to "android-i686",
    "x86_64" to "android-x86_64",
)

@TauriPlugin
class AndroidUpdatePlugin(private val host: Activity) : Plugin(host) {
    /** The release found by the last check. The web layer never supplies a URL to install. */
    @Volatile
    private var available: Release? = null

    @Command
    fun check(invoke: Invoke) {
        val endpoints = invoke.parseArgs(CheckArgs::class.java).endpoints
        background(invoke) {
            val release = if (canInstall()) latest(endpoints) else null
            // The version name says nothing about age across channels; only the build number does.
            available = release?.takeIf { it.versionCode > installedVersionCode() }
            JSObject().apply {
                available?.let {
                    put("version", it.version)
                    put("silent", SilentInstall.allowed(host, it.versionCode))
                }
            }
        }
    }

    /** `silent` stages the update for the next time the app stays in the background; otherwise the system asks now. */
    @Command
    fun install(invoke: Invoke) {
        val silent = invoke.parseArgs(InstallArgs::class.java).silent
        background(invoke) {
            val release = available ?: throw IOException("No update available")
            if (silent && SilentInstall.staged(host, release.versionCode)) return@background JSObject()
            val apk = download(release)
            verify(apk, release)
            if (silent && Build.VERSION.SDK_INT >= 31) {
                SilentInstall.stage(host, apk, release.versionCode)
                apk.delete()
                return@background JSObject()
            }
            val uri = FileProvider.getUriForFile(host, "${host.packageName}.selfupdate", apk)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            host.startActivity(intent)
            JSObject()
        }
    }

    override fun onResume(activity: AppCompatActivity) = SilentInstall.entered(host)

    override fun onStop(activity: AppCompatActivity) = SilentInstall.left(host)

    private fun background(invoke: Invoke, work: () -> JSObject) {
        thread {
            try {
                invoke.resolve(work())
            } catch (error: Exception) {
                invoke.reject(error.message ?: "Update failed")
            }
        }
    }

    /** The Google Play bundle does not declare the permission: Play updates that install. */
    private fun canInstall() =
        host.packageManager.getPackageInfo(host.packageName, PackageManager.GET_PERMISSIONS)
            .requestedPermissions?.contains(Manifest.permission.REQUEST_INSTALL_PACKAGES) == true

    private fun installedVersionCode() =
        PackageInfoCompat.getLongVersionCode(host.packageManager.getPackageInfo(host.packageName, 0))

    /** Endpoints are tried in order; the first readable manifest decides, like the desktop updater. */
    private fun latest(endpoints: Array<String>): Release? {
        var failure: Exception? = null
        for (endpoint in endpoints) {
            try {
                val connection = open(endpoint)
                try {
                    return parse(connection.inputStream.bufferedReader().use { it.readText() })
                } finally {
                    connection.disconnect()
                }
            } catch (error: Exception) {
                failure = error
            }
        }
        throw failure ?: IOException("No update endpoint configured")
    }

    private fun parse(text: String): Release? {
        val manifest = JSONObject(text)
        val platforms = manifest.getJSONObject("platforms")
        val entry = Build.SUPPORTED_ABIS.firstNotNullOfOrNull { abi ->
            PLATFORMS[abi]?.let { platforms.optJSONObject(it) }
        } ?: return null
        return Release(
            manifest.getString("version"),
            entry.getLong("versionCode"),
            entry.getString("url"),
            entry.getString("sha256"),
        )
    }

    private fun open(address: String): HttpURLConnection {
        val url = URL(address)
        if (url.protocol != "https") throw IOException("Updates require HTTPS")
        // Redirects (GitHub release assets use them) never leave HTTPS: HttpURLConnection refuses to change protocol.
        val connection = url.openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.useCaches = false
        if (connection.responseCode != HttpURLConnection.HTTP_OK) {
            val status = connection.responseCode
            connection.disconnect()
            throw IOException("Update server answered $status")
        }
        return connection
    }

    private fun download(release: Release): File {
        val folder = File(host.cacheDir, "updates")
        folder.deleteRecursively()
        if (!folder.mkdirs()) throw IOException("Cannot create the download folder")
        val apk = File(folder, "update.apk")
        val digest = MessageDigest.getInstance("SHA-256")
        val connection = open(release.url)
        try {
            DigestInputStream(connection.inputStream, digest).use { input ->
                apk.outputStream().use { input.copyTo(it) }
            }
        } finally {
            connection.disconnect()
        }
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        if (!actual.equals(release.sha256, ignoreCase = true)) {
            apk.delete()
            throw IOException("The downloaded update is corrupted")
        }
        return apk
    }

    /** Same package and the announced build: Android itself then refuses an APK signed with another key. */
    private fun verify(apk: File, release: Release) {
        val info = host.packageManager.getPackageArchiveInfo(apk.path, 0)
        val expected = info != null && info.packageName == host.packageName &&
            PackageInfoCompat.getLongVersionCode(info) == release.versionCode
        if (!expected) {
            apk.delete()
            throw IOException("The downloaded update is not a build of this app")
        }
    }
}
