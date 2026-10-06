package com.app.gallery

import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.provider.MediaStore
import android.util.Base64
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import java.io.ByteArrayOutputStream

/**
 * Gallery access for the on-device face indexer.
 *
 * React Native has no image decoder, so this module does the two things JS
 * cannot: list the device gallery via MediaStore, and return raw RGBA pixels for
 * the ONNX models (plus base64 JPEG thumbnails for the UI).
 *
 * Crops are addressed in ORIGINAL image pixel coordinates, which is what SCRFD
 * returns, so the EXIF rotation is applied while decoding.
 */
class GalleryModule(private val ctx: ReactApplicationContext) :
    ReactContextBaseJavaModule(ctx) {

  override fun getName() = "Gallery"

  private val contentResolver get() = ctx.contentResolver

  private fun uriFor(id: Double) =
      ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toLong())

  /** Permission name for the current API level, so JS can request the right one. */
  @ReactMethod
  fun requiredPermission(promise: Promise) {
    promise.resolve(
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
          "android.permission.READ_MEDIA_IMAGES"
        } else {
          "android.permission.READ_EXTERNAL_STORAGE"
        })
  }

  /** Every image in the gallery, newest first. */
  @ReactMethod
  fun listImages(promise: Promise) {
    val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    try {
      val out: WritableArray = Arguments.createArray()
      val projection =
          arrayOf(
              MediaStore.Images.Media._ID,
              MediaStore.Images.Media.WIDTH,
              MediaStore.Images.Media.HEIGHT,
              MediaStore.Images.Media.DATE_TAKEN,
              MediaStore.Images.Media.DATE_MODIFIED,
              MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
      // DATE_TAKEN is null for images without EXIF, so DATE_MODIFIED breaks ties.
      val sort =
          "${MediaStore.Images.Media.DATE_TAKEN} DESC, ${MediaStore.Images.Media.DATE_MODIFIED} DESC"
      contentResolver
          .query(collection, projection, null, null, sort)
          ?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val wCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.WIDTH)
            val hCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.HEIGHT)
            val dCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)
            val mCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED)
            val bCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
            while (cursor.moveToNext()) {
              val id = cursor.getLong(idCol)
              val item: WritableMap = Arguments.createMap()
              item.putDouble("id", id.toDouble())
              item.putString("uri", uriFor(id.toDouble()).toString())
              item.putString("thumbUri", "content://com.app.gallery.thumb/$id")
              item.putInt("width", cursor.getInt(wCol))
              item.putInt("height", cursor.getInt(hCol))

              val rawDate = if (!cursor.isNull(dCol)) cursor.getLong(dCol) else 0L
              val modDate = if (!cursor.isNull(mCol)) cursor.getLong(mCol) else 0L
              val dateTaken = if (rawDate > 0L) rawDate else (modDate * 1000L)
              item.putDouble("dateTaken", dateTaken.toDouble())

              val bucket = if (!cursor.isNull(bCol)) cursor.getString(bCol) else null
              if (!bucket.isNullOrEmpty()) {
                item.putString("location", bucket)
              }
              out.pushMap(item)
            }
          }
      promise.resolve(out)
    } catch (e: Exception) {
      promise.reject("list_failed", e)
    }
  }

  /** Rotation in degrees implied by EXIF, so pixels match the displayed image. */
  private fun exifDegrees(id: Double): Int =
      try {
        contentResolver.openInputStream(uriFor(id))!!.use { stream ->
          when (
              ExifInterface(stream).getAttributeInt(
                  ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90
            ExifInterface.ORIENTATION_ROTATE_180 -> 180
            ExifInterface.ORIENTATION_ROTATE_270 -> 270
            else -> 0
          }
        }
      } catch (e: Exception) {
        0
      }

  /**
   * Decoded bitmap plus the factor mapping ORIGINAL coordinates onto it.
   * `scale` is uniform because inSampleSize and createScaledBitmap both scale
   * both axes by the same amount.
   */
  private class Loaded(
      val bitmap: Bitmap,
      val scale: Float,
      val orientedW: Int,
      val orientedH: Int
  )

  private fun load(id: Double, maxEdge: Int): Loaded {
    val uri = uriFor(id)

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    contentResolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, bounds) }

    val degrees = exifDegrees(id)
    // Oriented dimensions are what SCRFD will see, so pick a sample size against
    // those rather than the raw EXIF ones.
    val swap = degrees == 90 || degrees == 270
    val orientedW = if (swap) bounds.outHeight else bounds.outWidth
    val orientedH = if (swap) bounds.outWidth else bounds.outHeight

    var sample = 1
    while (maxOf(orientedW, orientedH) / sample > maxEdge * 2) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    val decoded =
        contentResolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it, null, opts) }!!

    val rotated =
        if (degrees == 0) decoded
        else
            Bitmap.createBitmap(
                decoded, 0, 0, decoded.width, decoded.height, Matrix().apply { postRotate(degrees.toFloat()) }, true)

    // Scale the oriented image down to maxEdge.
    val longEdge = maxOf(rotated.width, rotated.height)
    val scaled =
        if (longEdge <= maxEdge) rotated
        else
            Bitmap.createScaledBitmap(
                rotated,
                rotated.width * maxEdge / longEdge,
                rotated.height * maxEdge / longEdge,
                true)
    if (scaled !== rotated) rotated.recycle()
    if (scaled !== decoded) decoded.recycle()

    val scale = scaled.width.toFloat() / orientedW
    return Loaded(scaled, scale, orientedW, orientedH)
  }

  /** Raw RGBA bytes, base64 encoded, for feeding the ONNX models. */
  @ReactMethod
  fun decodeImage(id: Double, maxEdge: Int, promise: Promise) {
    try {
      val loaded = load(id, maxEdge)
      val bitmap = loaded.bitmap
      val w = bitmap.width
      val h = bitmap.height
      val pixels = IntArray(w * h)
      bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
      val buf = ByteArray(w * h * 4)
      var o = 0
      for (p in pixels) {
        buf[o++] = (p shr 16 and 0xFF).toByte() // R
        buf[o++] = (p shr 8 and 0xFF).toByte() // G
        buf[o++] = (p and 0xFF).toByte() // B
        buf[o++] = 0xFF.toByte() // A
      }
      bitmap.recycle()
      val result: WritableMap = Arguments.createMap()
      result.putInt("width", w)
      result.putInt("height", h)
      result.putString("rgba", Base64.encodeToString(buf, Base64.NO_WRAP))
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("decode_failed", e)
    }
  }

  /**
   * Small JSON blob persistence in the app's private files dir. Kept here so the
   * app needs no AsyncStorage dependency just to remember people's names.
   */
  @ReactMethod
  fun readText(name: String, promise: Promise) {
    try {
      val f = java.io.File(ctx.filesDir, name)
      promise.resolve(if (f.exists()) f.readText() else null)
    } catch (e: Exception) {
      promise.reject("read_failed", e)
    }
  }

  @ReactMethod
  fun writeText(name: String, text: String, promise: Promise) {
    try {
      val f = java.io.File(ctx.filesDir, name)
      val tmp = java.io.File(ctx.filesDir, "$name.${System.currentTimeMillis()}.${System.nanoTime()}.tmp")
      tmp.writeText(text)
      if (!tmp.renameTo(f)) {
        tmp.copyTo(f, overwrite = true)
        tmp.delete()
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("write_failed", e)
    }
  }

  /**
   * Resolves model path by ensuring APK asset is extracted to filesDir so
   * ONNX Runtime C++ can open it via POSIX path.
   */
  @ReactMethod
  fun getModelPath(assetName: String, promise: Promise) {
    try {
      val modelsDir = java.io.File(ctx.filesDir, "models")
      if (!modelsDir.exists()) modelsDir.mkdirs()
      val outFile = java.io.File(modelsDir, assetName)
      if (!outFile.exists() || outFile.length() == 0L) {
        ctx.assets.open("models/$assetName").use { input ->
          java.io.FileOutputStream(outFile).use { output ->
            input.copyTo(output)
          }
        }
      }
      promise.resolve(outFile.absolutePath)
    } catch (e: Exception) {
      promise.reject("model_extract_failed", e)
    }
  }

  /** Disk-cached JPEG thumbnail of a box given in detection or original coordinates. */
  @ReactMethod
  fun cropThumbnail(
      id: Double,
      left: Int,
      top: Int,
      right: Int,
      bottom: Int,
      maxEdge: Int,
      promise: Promise
  ) {
    try {
      val thumbsDir = java.io.File(ctx.cacheDir, "face_thumbs").apply { mkdirs() }
      val targetMaxEdge = if (maxEdge <= 0) 256 else minOf(maxEdge, 1024)
      val fileName = "face_${id.toLong()}_${left}_${top}_${right}_${bottom}_$targetMaxEdge.jpg"
      val cachedFile = java.io.File(thumbsDir, fileName)

      if (cachedFile.exists() && cachedFile.length() > 0) {
        val result: WritableMap = Arguments.createMap()
        result.putString("uri", "file://${cachedFile.absolutePath}")
        promise.resolve(result)
        return
      }

      val loaded = load(id, targetMaxEdge)
      val bitmap = loaded.bitmap
      val origMax = maxOf(loaded.orientedW, loaded.orientedH).toFloat()
      val detScale = minOf(640f, origMax) / origMax
      val detDimension = minOf(640f, origMax)

      val isOriginalCoords = maxOf(right.toFloat(), bottom.toFloat()) > detDimension * 1.6f && origMax > 640f
      val toBitmapScale = if (isOriginalCoords) loaded.scale else (loaded.scale / detScale)

      var l = (left * toBitmapScale).toInt()
      var t = (top * toBitmapScale).toInt()
      var r = (right * toBitmapScale).toInt()
      var b = (bottom * toBitmapScale).toInt()

      if (l < 0) {
        val shift = -l
        l = 0
        r = minOf(bitmap.width, r + shift)
      }
      if (t < 0) {
        val shift = -t
        t = 0
        b = minOf(bitmap.height, b + shift)
      }
      if (r > bitmap.width) {
        val shift = r - bitmap.width
        r = bitmap.width
        l = maxOf(0, l - shift)
      }
      if (b > bitmap.height) {
        val shift = b - bitmap.height
        b = bitmap.height
        t = maxOf(0, t - shift)
      }

      l = l.coerceIn(0, bitmap.width - 1)
      t = t.coerceIn(0, bitmap.height - 1)
      r = r.coerceIn(l + 1, bitmap.width)
      b = b.coerceIn(t + 1, bitmap.height)

      val cropped = Bitmap.createBitmap(bitmap, l, t, r - l, b - t)
      val longEdge = maxOf(cropped.width, cropped.height)
      val scaled =
          if (longEdge <= targetMaxEdge) cropped
          else
              Bitmap.createScaledBitmap(
                  cropped, cropped.width * targetMaxEdge / longEdge, cropped.height * targetMaxEdge / longEdge, true)

      val tmpFile = java.io.File(thumbsDir, "$fileName.${System.currentTimeMillis()}.${System.nanoTime()}.tmp")
      java.io.FileOutputStream(tmpFile).use { out ->
        scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
      }
      if (!tmpFile.renameTo(cachedFile)) {
        if (!cachedFile.exists()) {
          tmpFile.copyTo(cachedFile, overwrite = true)
        }
        tmpFile.delete()
      }

      if (scaled !== cropped) scaled.recycle()
      cropped.recycle()
      bitmap.recycle()

      val result: WritableMap = Arguments.createMap()
      result.putString("uri", "file://${cachedFile.absolutePath}")
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("crop_failed", e)
    }
  }
}