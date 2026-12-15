package com.app.updater

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import com.app.BuildConfig
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native self-updater module for Doop.
 * Handles HTTPS-only manifest fetch, ECDSA P-256 signature verification,
 * resumable APK download with SHA-256 & signing-cert verification, and
 * Android FileProvider package installation.
 */
class AppUpdaterModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

  companion object {
    const val NAME = "AppUpdater"
    private const val PREFS_NAME = "doop_updater_prefs"
    private const val KEY_PENDING_VERSION = "pending_install_version"
    private const val INSTALL_REQUEST_CODE = 9412
    private const val MAX_MANIFEST_BYTES = 256 * 1024
    private const val MAX_REDIRECTS = 5
    private const val MIN_FREE_BUFFER_BYTES = 32L * 1024L * 1024L
  }

  private val executor = Executors.newSingleThreadExecutor { r ->
    Thread(r, "doop-updater").apply { isDaemon = true }
  }
  private val downloadCancelled = AtomicBoolean(false)
  private var pendingInstallPromise: Promise? = null
  private var pendingInstallVersionCode: Long = 0L

  private val activityListener: ActivityEventListener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity,
            requestCode: Int,
            resultCode: Int,
            data: Intent?,
        ) {
          if (requestCode != INSTALL_REQUEST_CODE) return
          val p = pendingInstallPromise ?: return
          pendingInstallPromise = null
          val prefs = reactCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
          val result =
              when (resultCode) {
                Activity.RESULT_OK -> {
                  prefs.edit().putLong(KEY_PENDING_VERSION, pendingInstallVersionCode).apply()
                  "installed"
                }
                Activity.RESULT_CANCELED -> "cancelled"
                else -> "failed"
              }
          p.resolve(result)
        }
      }

  init {
    reactCtx.addActivityEventListener(activityListener)
  }

  override fun getName(): String = NAME

  override fun invalidate() {
    downloadCancelled.set(true)
    reactCtx.removeActivityEventListener(activityListener)
    executor.shutdownNow()
    super.invalidate()
  }

  private fun updatesDir(): File = File(reactCtx.cacheDir, "updates").apply { mkdirs() }

  private fun currentVersionCode(): Long {
    return try {
      val info = reactCtx.packageManager.getPackageInfo(reactCtx.packageName, 0)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
      else @Suppress("DEPRECATION") info.versionCode.toLong()
    } catch (_: Throwable) {
      BuildConfig.VERSION_CODE.toLong()
    }
  }

  private fun emitProgress(downloaded: Long, total: Long) {
    val map = Arguments.createMap().apply {
      putDouble("downloadedBytes", downloaded.toDouble())
      putDouble("totalBytes", total.toDouble())
      putDouble("progress", if (total > 0L) downloaded.toDouble() / total.toDouble() else 0.0)
    }
    reactCtx
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("AppUpdateProgress", map)
  }

  @ReactMethod
  fun getCurrentAppInfo(promise: Promise) {
    try {
      val prefs = reactCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val pendingVer = prefs.getLong(KEY_PENDING_VERSION, 0L)
      val installedVer = currentVersionCode()
      if (pendingVer > 0L && installedVer >= pendingVer) {
        prefs.edit().remove(KEY_PENDING_VERSION).apply()
      }
      val map = Arguments.createMap().apply {
        putString("packageName", reactCtx.packageName)
        putString("versionName", BuildConfig.VERSION_NAME)
        putDouble("versionCode", installedVer.toDouble())
        putInt("sdkInt", Build.VERSION.SDK_INT)
        putString("updateManifestUrl", BuildConfig.UPDATE_MANIFEST_URL)
        putBoolean("hasPinnedPublicKey", BuildConfig.UPDATE_PUBLIC_KEY.isNotBlank())
        putBoolean("justUpdated", pendingVer in 1L..installedVer)
        putBoolean("isDebug", BuildConfig.DEBUG)
      }
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("E_APP_INFO", e.message, e)
    }
  }

  @ReactMethod
  fun checkForUpdate(manifestUrlOverride: String?, promise: Promise) {
    executor.execute {
      try {
        val url = (manifestUrlOverride?.takeIf { it.isNotBlank() } ?: BuildConfig.UPDATE_MANIFEST_URL).trim()
        requireHttps(url)

        val manifestBytes = fetchHttpsBytes(url, MAX_MANIFEST_BYTES)
        val manifestText = String(manifestBytes, Charsets.UTF_8)
        val json = JSONObject(manifestText)

        val pinnedKey = BuildConfig.UPDATE_PUBLIC_KEY
        var signatureVerified = false
        if (pinnedKey.isNotBlank()) {
          val sigUrl = "$url.sig"
          val sigBytes = fetchHttpsBytes(sigUrl, 16 * 1024)
          val sigText = String(sigBytes, Charsets.UTF_8).trim()
          signatureVerified = UpdateVerifier.verifyManifestSignature(manifestBytes, sigText, pinnedKey)
          if (!signatureVerified) {
            promise.reject("E_MANIFEST_SIGNATURE", "Update metadata signature verification failed.")
            return@execute
          }
        } else if (!BuildConfig.DEBUG) {
          promise.reject("E_NO_PINNED_KEY", "Release build has no pinned update verification key.")
          return@execute
        }

        val pkg = json.optString("packageName", "")
        val versionCode = json.optLong("versionCode", 0L)
        val versionName = json.optString("versionName", "")
        val minSdk = json.optInt("minSdkVersion", 24)
        val mandatory = json.optBoolean("mandatory", false)
        val releaseNotes = json.optString("releaseNotes", "")
        val apkUrl = json.optString("apkUrl", "")
        val apkSha256 = json.optString("apkSha256", "").lowercase()
        val apkSizeBytes = json.optLong("apkSizeBytes", 0L)
        val signerCertSha256 = json.optString("signerCertSha256", "")
        val publishedAt = json.optString("publishedAt", "")

        if (pkg != reactCtx.packageName || versionCode <= 0L || versionName.isBlank()) {
          promise.reject("E_INVALID_MANIFEST", "Update metadata is invalid or targets another app.")
          return@execute
        }
        requireHttps(apkUrl)
        if (!Regex("^[a-f0-9]{64}$").matches(apkSha256)) {
          promise.reject("E_INVALID_MANIFEST", "Update metadata has an invalid SHA-256 digest.")
          return@execute
        }

        val currentCode = currentVersionCode()
        val compatible = minSdk <= Build.VERSION.SDK_INT
        val available = versionCode > currentCode

        val res = Arguments.createMap().apply {
          putBoolean("updateAvailable", available)
          putBoolean("compatible", compatible)
          putBoolean("signatureVerified", signatureVerified)
          putDouble("currentVersionCode", currentCode.toDouble())
          putString("currentVersionName", BuildConfig.VERSION_NAME)
          putDouble("latestVersionCode", versionCode.toDouble())
          putString("latestVersionName", versionName)
          putInt("minSdkVersion", minSdk)
          putBoolean("mandatory", mandatory)
          putString("releaseNotes", releaseNotes)
          putString("apkUrl", apkUrl)
          putString("apkSha256", apkSha256)
          putDouble("apkSizeBytes", apkSizeBytes.toDouble())
          putString("signerCertSha256", signerCertSha256)
          putString("publishedAt", publishedAt)
        }
        promise.resolve(res)
      } catch (e: Throwable) {
        promise.reject("E_UPDATE_CHECK", e.message ?: "Failed to check for updates.", e)
      }
    }
  }

  @ReactMethod
  fun downloadUpdate(
      apkUrl: String,
      expectedSha256: String,
      expectedSizeBytes: Double,
      expectedVersionCode: Double,
      expectedSignerSha256: String?,
      promise: Promise,
  ) {
    downloadCancelled.set(false)
    executor.execute {
      try {
        requireHttps(apkUrl)
        val targetVersion = expectedVersionCode.toLong()
        val expectedSize = expectedSizeBytes.toLong()
        val dir = updatesDir()

        // Clean stale files for other versions before checking free space.
        dir.listFiles()?.forEach { f ->
          if (!f.name.contains("_$targetVersion.")) {
            f.delete()
          }
        }

        val finalApk = File(dir, "doop_${targetVersion}.apk")
        if (finalApk.exists() && finalApk.length() > 0L) {
          val existingHash = UpdateVerifier.sha256File(finalApk)
          if (existingHash.equals(expectedSha256.trim(), ignoreCase = true)) {
            val apkErr =
                UpdateVerifier.verifyDownloadedApk(
                    reactCtx.packageManager,
                    finalApk,
                    reactCtx.packageName,
                    currentVersionCode(),
                    targetVersion,
                    expectedSignerSha256,
                )
            if (apkErr == null) {
              emitProgress(finalApk.length(), finalApk.length())
              promise.resolve(finalApk.absolutePath)
              return@execute
            }
          }
          finalApk.delete()
        }

        val requiredBytes =
            (if (expectedSize > 0L) expectedSize else 80L * 1024L * 1024L) + MIN_FREE_BUFFER_BYTES
        val stat = StatFs(dir.absolutePath)
        if (stat.availableBytes < requiredBytes) {
          promise.reject("E_LOW_STORAGE", "Not enough free storage space to download the update.")
          return@execute
        }

        val partFile = File(dir, "doop_${targetVersion}.apk.part")
        downloadWithResumeAndRetry(apkUrl, partFile, expectedSize)

        if (downloadCancelled.get()) {
          promise.reject("E_CANCELLED", "Download cancelled.")
          return@execute
        }

        if (expectedSize > 0L && partFile.length() != expectedSize) {
          partFile.delete()
          promise.reject("E_SIZE_MISMATCH", "Downloaded file size does not match release metadata.")
          return@execute
        }

        val actualSha = UpdateVerifier.sha256File(partFile)
        if (!actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
          partFile.delete()
          promise.reject("E_SHA256_MISMATCH", "Downloaded APK checksum verification failed.")
          return@execute
        }

        val verifyErr =
            UpdateVerifier.verifyDownloadedApk(
                reactCtx.packageManager,
                partFile,
                reactCtx.packageName,
                currentVersionCode(),
                targetVersion,
                expectedSignerSha256,
            )
        if (verifyErr != null) {
          partFile.delete()
          promise.reject("E_APK_VERIFY", "APK verification failed: $verifyErr")
          return@execute
        }

        if (finalApk.exists()) finalApk.delete()
        if (!partFile.renameTo(finalApk)) {
          partFile.copyTo(finalApk, overwrite = true)
          partFile.delete()
        }
        promise.resolve(finalApk.absolutePath)
      } catch (e: Throwable) {
        if (downloadCancelled.get()) {
          promise.reject("E_CANCELLED", "Download cancelled.")
        } else {
          promise.reject("E_DOWNLOAD", e.message ?: "Failed to download update.", e)
        }
      }
    }
  }

  @ReactMethod
  fun cancelDownload() {
    downloadCancelled.set(true)
  }

  @ReactMethod
  fun canInstallPackages(promise: Promise) {
    try {
      val allowed =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactCtx.packageManager.canRequestPackageInstalls()
          } else {
            true
          }
      promise.resolve(allowed)
    } catch (e: Throwable) {
      promise.reject("E_INSTALL_PERM", e.message, e)
    }
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent =
            Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${reactCtx.packageName}"),
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        reactCtx.startActivity(intent)
      }
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("E_OPEN_SETTINGS", e.message, e)
    }
  }

  @ReactMethod
  fun installApk(apkPath: String, versionCode: Double, promise: Promise) {
    val activity = reactCtx.currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "No active screen available to launch installer.")
      return
    }
    if (pendingInstallPromise != null) {
      promise.reject("E_INSTALL_IN_PROGRESS", "An installation prompt is already active.")
      return
    }
    try {
      val apkFile = File(apkPath)
      if (!apkFile.exists() || apkFile.length() == 0L) {
        promise.reject("E_MISSING_APK", "Update file was not found.")
        return
      }
      val authority = "${reactCtx.packageName}.fileprovider"
      val contentUri = FileProvider.getUriForFile(reactCtx, authority, apkFile)
      @Suppress("DEPRECATION")
      val intent =
          Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
            setDataAndType(contentUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
            putExtra(Intent.EXTRA_RETURN_RESULT, true)
          }
      pendingInstallPromise = promise
      pendingInstallVersionCode = versionCode.toLong()
      activity.startActivityForResult(intent, INSTALL_REQUEST_CODE)
    } catch (e: Throwable) {
      pendingInstallPromise = null
      promise.reject("E_INSTALL_LAUNCH", e.message ?: "Could not start package installer.", e)
    }
  }

  @ReactMethod
  fun cleanupUpdateCache(promise: Promise) {
    executor.execute {
      try {
        updatesDir().listFiles()?.forEach { it.delete() }
        promise.resolve(true)
      } catch (e: Throwable) {
        promise.reject("E_CLEANUP", e.message, e)
      }
    }
  }

  private fun requireHttps(url: String) {
    val parsed = Uri.parse(url)
    if (!"https".equals(parsed.scheme, ignoreCase = true) || parsed.host.isNullOrBlank()) {
      throw SecurityException("Only HTTPS URLs are allowed for updates.")
    }
  }

  private fun openHttpsConnection(startUrl: String, rangeStart: Long = 0L): HttpURLConnection {
    var currentUrl = startUrl
    for (hop in 0..MAX_REDIRECTS) {
      requireHttps(currentUrl)
      val conn =
          (URL(currentUrl).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 15_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", "Doop/${BuildConfig.VERSION_NAME} (Android)")
            if (rangeStart > 0L) {
              setRequestProperty("Range", "bytes=$rangeStart-")
            }
          }
      val code = conn.responseCode
      if (code in 300..399) {
        val next = conn.getHeaderField("Location")
        conn.disconnect()
        if (next.isNullOrBlank()) throw IOException("Redirect without Location header.")
        currentUrl = URL(URL(currentUrl), next).toString()
        continue
      }
      return conn
    }
    throw IOException("Too many redirects while fetching update.")
  }

  private fun fetchHttpsBytes(url: String, maxBytes: Int): ByteArray {
    val conn = openHttpsConnection(url)
    try {
      val code = conn.responseCode
      if (code !in 200..299) {
        throw IOException("HTTP $code while fetching $url")
      }
      conn.inputStream.use { input ->
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        while (true) {
          val r = input.read(buf)
          if (r <= 0) break
          total += r
          if (total > maxBytes) throw IOException("Response exceeded size limit.")
          out.write(buf, 0, r)
        }
        return out.toByteArray()
      }
    } finally {
      conn.disconnect()
    }
  }

  private fun downloadWithResumeAndRetry(url: String, partFile: File, expectedSize: Long) {
    var lastError: Throwable? = null
    for (attempt in 0..2) {
      if (downloadCancelled.get()) return
      var conn: HttpURLConnection? = null
      try {
        val existing = if (partFile.exists()) partFile.length() else 0L
        conn = openHttpsConnection(url, rangeStart = existing)
        val code = conn.responseCode
        if (code == 416) {
          partFile.delete()
          conn.disconnect()
          continue
        }
        if (code != HttpURLConnection.HTTP_OK && code != HttpURLConnection.HTTP_PARTIAL) {
          throw IOException("HTTP $code while downloading update")
        }

        val append = code == HttpURLConnection.HTTP_PARTIAL && existing > 0L
        if (!append && partFile.exists()) partFile.delete()
        var downloaded = if (append) existing else 0L
        val contentLen = conn.contentLengthLong
        val total =
            when {
              expectedSize > 0L -> expectedSize
              contentLen > 0L -> downloaded + contentLen
              else -> -1L
            }

        conn.inputStream.use { input ->
          FileOutputStream(partFile, append).use { out ->
            val buf = ByteArray(32 * 1024)
            var lastEmitAt = 0L
            while (true) {
              if (downloadCancelled.get()) return
              val r = input.read(buf)
              if (r <= 0) break
              out.write(buf, 0, r)
              downloaded += r
              val now = System.currentTimeMillis()
              if (now - lastEmitAt >= 120L || (total > 0L && downloaded >= total)) {
                lastEmitAt = now
                emitProgress(downloaded, total)
              }
            }
          }
        }
        return
      } catch (e: Throwable) {
        lastError = e
        if (downloadCancelled.get()) return
        if (attempt < 2) Thread.sleep(800L * (attempt + 1))
      } finally {
        conn?.disconnect()
      }
    }
    throw lastError ?: IOException("Download failed.")
  }
}
