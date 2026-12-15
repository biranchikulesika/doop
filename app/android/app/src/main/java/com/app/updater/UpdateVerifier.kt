package com.app.updater

import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature as AndroidSignature
import android.os.Build
import android.util.Base64
import java.io.File
import java.io.FileInputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Cryptographic and package-level verification for self-updates.
 * Keeps manifest authenticity (ECDSA P-256) and APK signing-certificate
 * parity checks isolated from networking and React Native bridge code.
 */
object UpdateVerifier {

  fun verifyManifestSignature(
      manifestBytes: ByteArray,
      signatureBase64: String,
      publicKeyBase64: String,
  ): Boolean {
    if (publicKeyBase64.isBlank() || signatureBase64.isBlank()) return false
    return try {
      val keyBytes = Base64.decode(publicKeyBase64.trim(), Base64.DEFAULT)
      val sigBytes = Base64.decode(signatureBase64.trim(), Base64.DEFAULT)
      val keySpec = X509EncodedKeySpec(keyBytes)
      val publicKey = KeyFactory.getInstance("EC").generatePublic(keySpec)
      val verifier = Signature.getInstance("SHA256withECDSA")
      verifier.initVerify(publicKey)
      verifier.update(manifestBytes)
      verifier.verify(sigBytes)
    } catch (_: Throwable) {
      false
    }
  }

  fun sha256File(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buf = ByteArray(16 * 1024)
      while (true) {
        val read = input.read(buf)
        if (read <= 0) break
        digest.update(buf, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  fun sha256Hex(bytes: ByteArray): String =
      MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  @Suppress("DEPRECATION")
  fun getInstalledSigningCertSha256(pm: PackageManager, packageName: String): Set<String> {
    return try {
      val info =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
          } else {
            pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
          }
      extractCertDigests(info)
    } catch (_: Throwable) {
      emptySet()
    }
  }

  @Suppress("DEPRECATION")
  private fun extractCertDigests(info: PackageInfo): Set<String> {
    val sigs: Array<AndroidSignature>? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          info.signingInfo?.apkContentsSigners ?: info.signingInfo?.signingCertificateHistory
        } else {
          info.signatures
        }
    if (sigs.isNullOrEmpty()) return emptySet()
    return sigs.map { sha256Hex(it.toByteArray()).lowercase() }.toSet()
  }

  @Suppress("DEPRECATION")
  fun verifyDownloadedApk(
      pm: PackageManager,
      apkFile: File,
      expectedPackage: String,
      currentVersionCode: Long,
      expectedVersionCode: Long,
      expectedSignerSha256: String?,
  ): String? {
    val flags =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          PackageManager.GET_SIGNING_CERTIFICATES
        } else {
          PackageManager.GET_SIGNATURES
        }
    val archiveInfo = pm.getPackageArchiveInfo(apkFile.absolutePath, flags)
        ?: return "corrupted_apk"

    if (archiveInfo.packageName != expectedPackage) {
      return "package_mismatch"
    }

    val archiveVersion =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          archiveInfo.longVersionCode
        } else {
          archiveInfo.versionCode.toLong()
        }

    if (archiveVersion <= currentVersionCode) {
      return "downgrade_blocked"
    }
    if (expectedVersionCode > 0L && archiveVersion != expectedVersionCode) {
      return "version_mismatch"
    }

    val installedCerts = getInstalledSigningCertSha256(pm, expectedPackage)
    val archiveCerts = extractCertDigests(archiveInfo)
    if (archiveCerts.isEmpty()) {
      return "missing_apk_signature"
    }
    if (installedCerts.isNotEmpty() && installedCerts.intersect(archiveCerts).isEmpty()) {
      return "signing_cert_mismatch"
    }
    val pinnedSigner = expectedSignerSha256?.trim()?.lowercase()
    if (!pinnedSigner.isNullOrEmpty() && !archiveCerts.contains(pinnedSigner)) {
      return "manifest_signer_mismatch"
    }

    return null
  }
}
