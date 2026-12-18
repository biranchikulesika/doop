package com.app.gallery

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.MediaMetadataRetriever
import android.location.Geocoder
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.MediaStore
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import android.webkit.MimeTypeMap
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.sqrt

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

  /**
   * Heavy, STATELESS work (decodeImage, listImages, getMetadata, cropThumbnail)
   * hops onto this pool so it never blocks — or is blocked by — UI-triggered
   * calls on the default native-modules queue. While background indexing streams
   * decodeImage back-to-back, sharePhoto/deletePhoto/readText/model extraction
   * still answer from the default queue within milliseconds. RN promises are
   * thread-safe, so resolve/reject happen from the worker thread.
   *
   * Deliberately NOT used for writeText: file writes must stay serialized on
   * the default queue so two writers can never interleave on the same file.
   */
  private val executor: ExecutorService = Executors.newFixedThreadPool(3) { r ->
    Thread(r, "gallery-bg").apply { isDaemon = true }
  }

  /**
   * Separate pool for Geocoder network lookups. Keeping it distinct from
   * [executor] means waiting out a geocode timeout can never occupy a decode
   * slot, and a wedged geocoder can never stall decoding.
   */
  private val geocodeExecutor: ExecutorService = Executors.newCachedThreadPool { r ->
    Thread(r, "gallery-geocode").apply { isDaemon = true }
  }

  override fun invalidate() {
    executor.shutdownNow()
    geocodeExecutor.shutdownNow()
    super.invalidate()
  }

  private fun uriFor(id: Double) =
      ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id.toLong())

  private fun videoUriFor(id: Double) =
      ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id.toLong())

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

  /**
   * Every image in the gallery, newest first.
   *
   * Runs on [executor]: walking 6635 MediaStore rows and building one WritableMap
   * per row takes long enough that doing it on the default queue would stall
   * every UI-triggered native call behind it.
   */
  /**
   * Fast MediaStore fingerprint (`imgCount:imgMaxMod:vidCount:vidMaxMod`) so
   * JS can skip full MediaStore scans on resume / periodic ticks when unchanged.
   */
  @ReactMethod
  fun getMediaFingerprint(promise: Promise) {
    executor.execute {
      try {
        fun stats(uri: Uri): Pair<Long, Long> {
          var cnt = 0L
          var maxMod = 0L
          try {
            contentResolver.query(
                uri,
                arrayOf(MediaStore.MediaColumns.DATE_MODIFIED),
                null,
                null,
                "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")?.use { c ->
              cnt = c.count.toLong()
              if (c.moveToFirst() && !c.isNull(0)) {
                maxMod = c.getLong(0)
              }
            }
          } catch (_: SecurityException) {
          }
          return cnt to maxMod
        }
        val (ic, im) = stats(MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
        val (vc, vm) = stats(MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
        promise.resolve("$ic:$im:$vc:$vm")
      } catch (e: Exception) {
        promise.reject("fingerprint_failed", e)
      }
    }
  }

  /**
   * Paginated media listing (`{ items, hasMore }`) so the first screenful
   * reaches JS in tens of milliseconds without waiting for 10,000+ rows.
   */
  @ReactMethod
  fun listImagesPage(limit: Int, offset: Int, promise: Promise) {
    executor.execute {
      try {
        val safeLimit = limit.coerceIn(1, 1000)
        val safeOffset = offset.coerceAtLeast(0)
        val fetchCap = safeOffset + safeLimit + 1
        val allRows = readImageRows(maxPerCollection = fetchCap)
        val end = minOf(allRows.size, safeOffset + safeLimit)
        val hasMore = allRows.size > safeOffset + safeLimit
        val out: WritableArray = Arguments.createArray()
        if (safeOffset < end) {
          for (i in safeOffset until end) {
            out.pushMap(rowToMap(allRows[i]))
          }
        }
        val res = Arguments.createMap()
        res.putArray("items", out)
        res.putBoolean("hasMore", hasMore)
        promise.resolve(res)
      } catch (e: Exception) {
        promise.reject("list_page_failed", e)
      }
    }
  }

  @ReactMethod
  fun listImages(promise: Promise) {
    executor.execute {
      try {
        promise.resolve(readImageList())
      } catch (e: Exception) {
        promise.reject("list_failed", e)
      }
    }
  }

  private data class MediaRow(
      val id: Long,
      val uri: String,
      val thumbUri: String,
      val width: Int,
      val height: Int,
      val dateTaken: Long,
      val location: String?,
      val mediaType: String,
      val durationMs: Long
  )

  private fun rowToMap(r: MediaRow): WritableMap {
    val item: WritableMap = Arguments.createMap()
    item.putDouble("id", r.id.toDouble())
    item.putString("uri", r.uri)
    item.putString("thumbUri", r.thumbUri)
    item.putInt("width", r.width)
    item.putInt("height", r.height)
    item.putDouble("dateTaken", r.dateTaken.toDouble())
    item.putString("mediaType", r.mediaType)
    if (r.durationMs > 0L) {
      item.putDouble("durationMs", r.durationMs.toDouble())
    }
    if (!r.location.isNullOrEmpty()) {
      item.putString("location", r.location)
    }
    return item
  }

  private fun readImageRows(maxPerCollection: Int = Int.MAX_VALUE): List<MediaRow> {
    val rows = ArrayList<MediaRow>(if (maxPerCollection < 2000) maxPerCollection else 256)

    val imgCollection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    val imgProjection =
        arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.WIDTH,
            MediaStore.Images.Media.HEIGHT,
            MediaStore.Images.Media.DATE_TAKEN,
            MediaStore.Images.Media.DATE_MODIFIED,
            MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
    val sort =
        "${MediaStore.MediaColumns.DATE_TAKEN} DESC, ${MediaStore.MediaColumns.DATE_MODIFIED} DESC"
    contentResolver
        .query(imgCollection, imgProjection, null, null, sort)
        ?.use { cursor ->
          val idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
          val wCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.WIDTH)
          val hCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.HEIGHT)
          val dCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_TAKEN)
          val mCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_MODIFIED)
          val bCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
          var taken = 0
          while (cursor.moveToNext() && taken < maxPerCollection) {
            taken++
            val id = cursor.getLong(idCol)
            val rawDate = if (!cursor.isNull(dCol)) cursor.getLong(dCol) else 0L
            val modDate = if (!cursor.isNull(mCol)) cursor.getLong(mCol) else 0L
            val dateTaken = if (rawDate > 0L) rawDate else (modDate * 1000L)
            val bucket = if (!cursor.isNull(bCol)) cursor.getString(bCol) else null
            rows.add(
                MediaRow(
                    id = id,
                    uri = uriFor(id.toDouble()).toString(),
                    thumbUri = "content://${GalleryThumbnailProvider.AUTHORITY}/$id",
                    width = cursor.getInt(wCol),
                    height = cursor.getInt(hCol),
                    dateTaken = dateTaken,
                    location = bucket,
                    mediaType = "image",
                    durationMs = 0L))
          }
        }

    val vidCollection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI
    val vidProjection =
        arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.WIDTH,
            MediaStore.Video.Media.HEIGHT,
            MediaStore.Video.Media.DATE_TAKEN,
            MediaStore.Video.Media.DATE_MODIFIED,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DURATION)
    try {
      contentResolver
          .query(vidCollection, vidProjection, null, null, sort)
          ?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
            val wCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.WIDTH)
            val hCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.HEIGHT)
            val dCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_TAKEN)
            val mCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DATE_MODIFIED)
            val bCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.BUCKET_DISPLAY_NAME)
            val durCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
            var taken = 0
            while (cursor.moveToNext() && taken < maxPerCollection) {
              taken++
              val id = cursor.getLong(idCol)
              val rawDate = if (!cursor.isNull(dCol)) cursor.getLong(dCol) else 0L
              val modDate = if (!cursor.isNull(mCol)) cursor.getLong(mCol) else 0L
              val dateTaken = if (rawDate > 0L) rawDate else (modDate * 1000L)
              val bucket = if (!cursor.isNull(bCol)) cursor.getString(bCol) else null
              val dur = if (!cursor.isNull(durCol)) cursor.getLong(durCol) else 0L
              rows.add(
                  MediaRow(
                      id = id,
                      uri = videoUriFor(id.toDouble()).toString(),
                      thumbUri = "content://${GalleryThumbnailProvider.AUTHORITY}/$id?t=v",
                      width = cursor.getInt(wCol),
                      height = cursor.getInt(hCol),
                      dateTaken = dateTaken,
                      location = bucket,
                      mediaType = "video",
                      durationMs = dur))
            }
          }
    } catch (_: SecurityException) {
      // User may have granted only READ_MEDIA_IMAGES; still return photos cleanly.
    }

    rows.sortByDescending { it.dateTaken }
    return rows
  }

  private fun readImageList(): WritableArray {
    try {
      val rows = readImageRows()
      val out: WritableArray = Arguments.createArray()
      for (r in rows) {
        out.pushMap(rowToMap(r))
      }
      return out
    } catch (e: Exception) {
      // Re-thrown; the listImages wrapper rejects with "list_failed".
      throw e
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

  /**
   * Raw RGBA bytes, base64 encoded, for feeding the ONNX models.
   *
   * INVARIANT (letterbox parity): the output pixels must match the pre-Kotlin
   * JS letterbox (src/ml/scrfd.ts `preprocess`) closely — same top-left aspect
   * math, same bilinear resampling intent, and a pad colour that normalizes to
   * the value the JS letterbox used to leave in its unwritten pad rows/cols.
   * Changing either side invalidates the embeddings already persisted in
   * face_index.json: newly computed ones would no longer cosine-match the
   * stored ones at THRESHOLD 0.65.
   *
   * Resampling stays `Bitmap.createScaledBitmap`/Canvas bilinear (not
   * nearest-neighbor): it reproduces the old cv2-style JS bilinear to within
   * ±1/255 per channel, far below embedding drift tolerable at 0.65, while
   * nearest-neighbor would visibly alias small faces and shift detector scores.
   *
   * The whole decode runs on [executor] so a background indexing pass never
   * blocks the default native-modules queue.
   */
  @ReactMethod
  fun decodeImage(id: Double, maxEdge: Int, promise: Promise) {
    executor.execute {
      try {
        val loaded = load(id, maxEdge)
        val src = loaded.bitmap
        val w = src.width
        val h = src.height

        // Letterbox into maxEdge x maxEdge, mirroring scrfd.ts preprocess():
        // imRatio = h / w against modelRatio = 1, content drawn TOP-LEFT. The
        // top-left placement is what the old JS letterbox did, so detection
        // boxes and keypoints stored in face_index.json keep pointing at the
        // same pixel of the same photo.
        val imRatio = h.toDouble() / w.toDouble()
        var nw: Int
        var nh: Int
        if (imRatio > 1.0) {
          nh = maxEdge
          nw = (maxEdge.toDouble() / imRatio).toInt() // Math.trunc on doubles
        } else {
          nw = maxEdge
          nh = (maxEdge.toDouble() * imRatio).toInt()
        }
        nw = nw.coerceIn(1, maxEdge)
        nh = nh.coerceIn(1, maxEdge)

        // Pad = opaque 127,127,127. The JS normalizer maps it to
        // (127 - 127.5) / 128 = -0.0039, i.e. essentially the 0.0 the old
        // Float32Array pad held (a raw 127.5 is unrepresentable in uint8).
        val canvas = Bitmap.createBitmap(maxEdge, maxEdge, Bitmap.Config.ARGB_8888)
        canvas.eraseColor(0xFF7F7F7F.toInt())
        if (nw == w && nh == h) {
          // Identity case (the common one): a 1:1 blit, bit-exact — the same
          // pixels the JS letterbox passed through with step = 1.
          Canvas(canvas).drawBitmap(src, 0f, 0f, null)
        } else {
          Canvas(canvas).drawBitmap(src, null, Rect(0, 0, nw, nh), Paint(Paint.FILTER_BITMAP_FLAG))
        }
        src.recycle()

        val pixels = IntArray(maxEdge * maxEdge)
        canvas.getPixels(pixels, 0, maxEdge, 0, 0, maxEdge, maxEdge)
        canvas.recycle()
        val buf = ByteArray(maxEdge * maxEdge * 4)
        var o = 0
        for (p in pixels) {
          buf[o++] = (p shr 16 and 0xFF).toByte() // R
          buf[o++] = (p shr 8 and 0xFF).toByte() // G
          buf[o++] = (p and 0xFF).toByte() // B
          buf[o++] = 0xFF.toByte() // A
        }
        val result: WritableMap = Arguments.createMap()
        result.putInt("width", maxEdge)
        result.putInt("height", maxEdge)
        result.putString("rgba", Base64.encodeToString(buf, Base64.NO_WRAP))
        promise.resolve(result)
      } catch (e: Exception) {
        promise.reject("decode_failed", e)
      }
    }
  }

  /**
   * Launch the Android native share sheet for a photo.
   *
   * @param mimeType the MIME type of the image (image/jpeg, image/png, etc.)
   * @param uri      a content:// URI readable by the sharing app
   */
  @ReactMethod
  fun sharePhoto(mimeType: String, uri: String, promise: Promise) {
    try {
      val streamUri = Uri.parse(uri)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mimeType.ifBlank { "image/*" }
        putExtra(Intent.EXTRA_STREAM, streamUri)
        putExtra(Intent.EXTRA_LOCAL_ONLY, true)
        // ClipData + grant flag so the receiving app can actually read the URI.
        clipData = ClipData.newRawUri("image", streamUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val chooser = Intent.createChooser(send, "Share photo").apply {
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // The chooser is started from the application/react context, not an
        // Activity, so Android requires NEW_TASK on the chooser itself —
        // createChooser does not inherit flags from the wrapped intent.
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(chooser)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("share_failed", e)
    }
  }

  @ReactMethod
  fun copyToClipboard(uri: String, promise: Promise) {
    try {
      val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      val clip = ClipData.newUri(ctx.contentResolver, "Image", Uri.parse(uri))
      cm.setPrimaryClip(clip)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("copy_failed", e)
    }
  }

  /**
   * Detects Samsung MotionPhoto_Data or Google XMP embedded MP4 tail in a JPEG
   * and extracts it to cacheDir/motion_photos/<id>.mp4 for inline playback.
   */
  @ReactMethod
  fun extractMotionPhotoVideo(id: Double, promise: Promise) {
    executor.execute {
      try {
        val msId = id.toLong()
        val cacheDir = java.io.File(ctx.cacheDir, "motion_photos").apply { mkdirs() }
        val outFile = java.io.File(cacheDir, "$msId.mp4")
        if (outFile.exists() && outFile.length() > 1024L) {
          val map = Arguments.createMap()
          map.putBoolean("isMotionPhoto", true)
          map.putString("uri", "file://${outFile.absolutePath}")
          promise.resolve(map)
          return@execute
        }

        val mediaUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, msId)
        val bytes = contentResolver.openInputStream(mediaUri)?.use { it.readBytes() }
        if (bytes == null || bytes.size < 4096) {
          val map = Arguments.createMap()
          map.putBoolean("isMotionPhoto", false)
          promise.resolve(map)
          return@execute
        }

        // Look for Samsung MotionPhoto_Data marker or MP4 'ftyp' box after JPEG EOI.
        var videoStart = -1
        val marker = "MotionPhoto_Data".toByteArray(Charsets.US_ASCII)
        for (i in 0 until bytes.size - marker.size) {
          var match = true
          for (j in marker.indices) {
            if (bytes[i + j] != marker[j]) { match = false; break }
          }
          if (match) {
            videoStart = i + marker.size
            break
          }
        }
        if (videoStart < 0) {
          // Fallback: scan for MP4 'ftyp' box header (size bytes + "ftyp") in the second half.
          val startScan = bytes.size / 4
          for (i in startScan until bytes.size - 8) {
            if (bytes[i] == 'f'.code.toByte() && bytes[i + 1] == 't'.code.toByte() &&
                bytes[i + 2] == 'y'.code.toByte() && bytes[i + 3] == 'p'.code.toByte() && i >= 4) {
              videoStart = i - 4
              break
            }
          }
        }

        if (videoStart > 0 && bytes.size - videoStart > 8192) {
          java.io.FileOutputStream(outFile).use { out ->
            out.write(bytes, videoStart, bytes.size - videoStart)
          }
          val map = Arguments.createMap()
          map.putBoolean("isMotionPhoto", true)
          map.putString("uri", "file://${outFile.absolutePath}")
          promise.resolve(map)
        } else {
          val map = Arguments.createMap()
          map.putBoolean("isMotionPhoto", false)
          promise.resolve(map)
        }
      } catch (e: Exception) {
        val map = Arguments.createMap()
        map.putBoolean("isMotionPhoto", false)
        promise.resolve(map)
      }
    }
  }

  /**
   * Permanently delete a photo from the gallery.
   *
   * This removes the image from MediaStore so it no longer appears in any
   * album or index. Use the existing confirm-dialog flow in JS before calling.
   */
  @ReactMethod
  fun deletePhoto(id: Double, promise: Promise) {
    try {
      val deleted = contentResolver.delete(uriFor(id), null, null)
      if (deleted == 0) {
        contentResolver.delete(videoUriFor(id), null, null)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("delete_failed", e)
    }
  }

  /**
   * Small JSON blob persistence in the app's private files dir. Kept here so the
   * app needs no AsyncStorage dependency just to remember people's names.
   */
  private fun safeAppFile(name: String): java.io.File {
    val base = ctx.filesDir.canonicalFile
    val target = java.io.File(base, name).canonicalFile
    require(target.path.startsWith(base.path + java.io.File.separator)) { "Invalid file path" }
    return target
  }

  @ReactMethod
  fun readText(name: String, promise: Promise) {
    try {
      val f = safeAppFile(name)
      promise.resolve(if (f.exists()) f.readText() else null)
    } catch (e: Exception) {
      promise.reject("read_failed", e)
    }
  }

  @ReactMethod
  fun writeText(name: String, text: String, promise: Promise) {
    try {
      val f = safeAppFile(name)
      val tmp = java.io.File(f.parentFile, "${f.name}.${System.currentTimeMillis()}.${System.nanoTime()}.tmp")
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
   * Real file/EXIF metadata for the photo viewer's details panel.
   *
   * Runs on [executor]: the Geocoder alone can take seconds over a cold
   * network, and the MediaStore + EXIF reads must never park UI-triggered
   * calls on the default queue.
   *
   * @see readMetadata for the key-by-key contract (parsed by PhotoViewer.tsx).
   */
  @ReactMethod
  fun getMetadata(id: Double, promise: Promise) {
    executor.execute {
      try {
        promise.resolve(readMetadata(id))
      } catch (e: Exception) {
        promise.reject("metadata_failed", e)
      }
    }
  }

  /**
   * Body of [getMetadata]; always invoked on [executor].
   *
   * Only values that actually exist in the file are written to the map; JS
   * omits a whole section when its keys are missing. Never invents defaults.
   * KEY NAMES ARE A BRIDGE CONTRACT — PhotoViewer.tsx parses them; do not
   * rename or drop them.
   *
   * EXIF is read from a stream because a photo id resolves to a content://
   * URI, which has no filesystem path.
   */
  private fun readMetadata(id: Double): WritableMap {
    try {
      var uri = uriFor(id)
      val map = Arguments.createMap()

      // --- MediaStore: real filename, mime, dimensions, dates -------------
      var displayName: String? = null
      var storeTaken: Long? = null
      var storeModified: Long? = null
      var storeWidth = 0
      var storeHeight = 0
      var storeSize = 0L
      val queryStore = { targetUri: Uri ->
        var found = false
        try {
          contentResolver
              .query(
                  targetUri,
                  arrayOf(
                      MediaStore.MediaColumns.DISPLAY_NAME,
                      MediaStore.MediaColumns.SIZE,
                      MediaStore.MediaColumns.DATE_TAKEN,
                      MediaStore.MediaColumns.DATE_MODIFIED,
                      MediaStore.MediaColumns.WIDTH,
                      MediaStore.MediaColumns.HEIGHT),
                  null, null, null)
              ?.use { c ->
                if (c.moveToFirst()) {
                  found = true
                  val ni = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                  if (ni >= 0 && !c.isNull(ni)) displayName = c.getString(ni)
                  val si = c.getColumnIndex(MediaStore.MediaColumns.SIZE)
                  if (si >= 0 && !c.isNull(si)) storeSize = c.getLong(si)
                  val ti = c.getColumnIndex(MediaStore.MediaColumns.DATE_TAKEN)
                  if (ti >= 0 && !c.isNull(ti)) storeTaken = c.getLong(ti)
                  val mi = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
                  if (mi >= 0 && !c.isNull(mi)) storeModified = c.getLong(mi)
                  val wi = c.getColumnIndex(MediaStore.MediaColumns.WIDTH)
                  if (wi >= 0 && !c.isNull(wi)) storeWidth = c.getInt(wi)
                  val hi = c.getColumnIndex(MediaStore.MediaColumns.HEIGHT)
                  if (hi >= 0 && !c.isNull(hi)) storeHeight = c.getInt(hi)
                }
              }
        } catch (_: Exception) {
        }
        found
      }
      if (!queryStore(uri)) {
        val vidUri = videoUriFor(id)
        if (queryStore(vidUri)) {
          uri = vidUri
        }
      }

      val name = displayName ?: uri.lastPathSegment ?: "unknown"
      map.putString("name", name)
      val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
      if (ext.isNotEmpty()) {
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)?.let { map.putString("mimeType", it) }
      }

      // --- File size ------------------------------------------------------
      // MediaStore's SIZE column first, then the file's stat size. The old
      // implementation streamed the WHOLE photo (multi-MB) just to count its
      // bytes, which cost hundreds of ms per open on a budget device.
      var sizeBytes = storeSize
      if (sizeBytes <= 0L) {
        sizeBytes =
            try {
              contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: 0L
            } catch (_: Exception) {
              0L
            }
      }
      if (sizeBytes > 0) map.putDouble("fileSize", sizeBytes.toDouble())

      // --- EXIF ------------------------------------------------------------
      var exif: ExifInterface? = null
      try {
        val exifUri =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              try {
                MediaStore.setRequireOriginal(uri)
              } catch (_: Exception) {
                uri
              }
            } else {
              uri
            }
        contentResolver.openInputStream(exifUri)?.use { s -> exif = ExifInterface(s) }
      } catch (_: Exception) {
        try {
          contentResolver.openInputStream(uri)?.use { s -> exif = ExifInterface(s) }
        } catch (_: Exception) {
          exif = null
        }
      }

      var exifDateMs: Long? = null
      val exifObj = exif
      if (exifObj != null) {
        val rawDate =
            exifObj.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)
                ?: exifObj.getAttribute(ExifInterface.TAG_DATETIME_DIGITIZED)
                ?: exifObj.getAttribute(ExifInterface.TAG_DATETIME)
        if (!rawDate.isNullOrEmpty()) {
          map.putString("dateTime", rawDate)
          exifDateMs = parseExifDate(rawDate)
        }

        val make = exifObj.getAttribute(ExifInterface.TAG_MAKE)
        if (!make.isNullOrEmpty()) map.putString("cameraMake", make)
        val model = exifObj.getAttribute(ExifInterface.TAG_MODEL)
        if (!model.isNullOrEmpty()) map.putString("cameraModel", model)

        val lens = exifObj.getAttribute(ExifInterface.TAG_LENS_MODEL)
            ?: exifObj.getAttribute(ExifInterface.TAG_LENS_MAKE)
        if (!lens.isNullOrEmpty()) map.putString("lens", lens)

        val iso = exifObj.getAttributeInt(ExifInterface.TAG_ISO_SPEED_RATINGS, 0)
        if (iso > 0) map.putDouble("iso", iso.toDouble())

        val fNumber = exifToDouble(exifObj.getAttribute(ExifInterface.TAG_F_NUMBER))
            ?: exifToDouble(exifObj.getAttribute("ApertureValue"))?.let { apex ->
              // APEX aperture: F = 2^(APEX / 2).
              Math.pow(2.0, apex / 2.0)
            }
        if (fNumber != null && fNumber > 0) map.putDouble("aperture", fNumber)

        exifToDouble(exifObj.getAttribute(ExifInterface.TAG_EXPOSURE_BIAS_VALUE))
            ?.let { map.putDouble("exposure", it) }

        exifToDouble(exifObj.getAttribute(ExifInterface.TAG_FOCAL_LENGTH))
            ?.let { map.putDouble("focalLength", it) }

        exifToDouble(exifObj.getAttribute(ExifInterface.TAG_EXPOSURE_TIME))
            ?.let { t -> if (t > 0) map.putDouble("exposureTime", t) }

        // GPS: degrees/minutes/seconds rationals + N/S/E/W refs.
        val lat =
            gpsToDecimal(
                exifObj.getAttribute(ExifInterface.TAG_GPS_LATITUDE),
                exifObj.getAttribute(ExifInterface.TAG_GPS_LATITUDE_REF))
        val lon =
            gpsToDecimal(
                exifObj.getAttribute(ExifInterface.TAG_GPS_LONGITUDE),
                exifObj.getAttribute(ExifInterface.TAG_GPS_LONGITUDE_REF))
        if (lat != null && lon != null && (lat != 0.0 || lon != 0.0)) {
          map.putDouble("gpsLat", lat)
          map.putDouble("gpsLon", lon)
          // Geocoder does a network round trip; run it on the geocode pool
          // with a hard 2s cap so a dead backend cannot stall the details
          // panel. gpsAddress is optional in JS — resolving without it is fine.
          val geo = geocodeExecutor.submit<String?> { reverseGeocode(lat, lon) }
          try {
            geo.get(2, TimeUnit.SECONDS)?.let { addr ->
              map.putString("gpsAddress", addr)
              ioPool.execute {
                try {
                  val db = GalleryDb.get(reactApplicationContext).writableDatabase
                  var mid = -1L
                  db.rawQuery("SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1", arrayOf(id.toLong().toString())).use { mc ->
                    if (mc.moveToFirst()) mid = mc.getLong(0)
                  }
                  if (mid >= 0L) {
                    db.execSQL(
                        """
                        INSERT INTO media_metadata(media_id, latitude, longitude, location_label, updated_at_ms)
                        VALUES(?, ?, ?, ?, ?)
                        ON CONFLICT(media_id) DO UPDATE SET
                          latitude = excluded.latitude,
                          longitude = excluded.longitude,
                          location_label = excluded.location_label,
                          updated_at_ms = excluded.updated_at_ms
                        """.trimIndent(),
                        arrayOf<Any>(mid, lat, lon, addr, System.currentTimeMillis())
                    )
                  }
                } catch (_: Exception) {}
              }
            }
          } catch (_: TimeoutException) {
            geo.cancel(false)
          } catch (_: Exception) {
          }
        }
      }

      // --- Dimensions ------------------------------------------------------
      if (storeWidth > 0 && storeHeight > 0) {
        map.putInt("width", storeWidth)
        map.putInt("height", storeHeight)
      } else {
        try {
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
          if (bounds.outWidth > 0) {
            map.putInt("width", bounds.outWidth)
            map.putInt("height", bounds.outHeight)
          }
        } catch (_: Exception) {
        }
      }

      // --- Capture date: EXIF first, MediaStore fallback -------------------
      val dateMs = exifDateMs ?: storeTaken ?: storeModified?.times(1000L)
      if (dateMs != null && dateMs > 0) map.putDouble("dateTimeMs", dateMs.toDouble())

      return map
    } catch (e: Exception) {
      // Re-thrown; the getMetadata wrapper rejects with "metadata_failed".
      throw e
    }
  }

  /** "2026:10:03 17:17:01" (and ISO-ish variants) -> epoch ms, local timezone. */
  private fun parseExifDate(raw: String): Long? {
    val normalized = raw.trim().replace(Regex("^(\\d{4}):(\\d{2}):(\\d{2})"), "$1-$2-$3")
    return try {
      val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
      fmt.isLenient = false
      fmt.parse(normalized)?.time
    } catch (_: Exception) {
      null
    }
  }

  /** "18/10", "1.8", "-10/10" -> Double, or null when unparseable. */
  private fun exifToDouble(raw: String?): Double? {
    if (raw.isNullOrBlank()) return null
    val t = raw.trim()
    val slash = t.indexOf('/')
    if (slash > 0) {
      val n = t.substring(0, slash).trim().toDoubleOrNull()
      val d = t.substring(slash + 1).trim().toDoubleOrNull()
      if (n != null && d != null && d != 0.0) return n / d
    }
    return t.toDoubleOrNull()
  }

  /** GPS "20/1,17/1,30/1" (or a plain decimal) + "S"/"W" ref -> signed decimal degrees. */
  private fun gpsToDecimal(raw: String?, ref: String?): Double? {
    if (raw.isNullOrBlank()) return null
    val comps = raw.split(',').mapNotNull { exifToDouble(it) }
    val dec =
        when {
          comps.size >= 3 -> comps[0] + comps[1] / 60.0 + comps[2] / 3600.0
          comps.size == 2 -> comps[0] + comps[1] / 60.0
          comps.isNotEmpty() -> comps[0]
          else -> return null
        }
    val r = ref?.trim()?.uppercase(Locale.US)
    return if (r?.startsWith("S") == true || r?.startsWith("W") == true) -dec else dec
  }

  /** Best-effort place name; uses 100% offline GeoNames lookup first, with system Geocoder fallback. */
  private fun reverseGeocode(lat: Double, lon: Double): String? {
    OfflineGeocoder.lookup(ctx, lat, lon)?.let { return it }
    return try {
      if (!Geocoder.isPresent()) return null
      val geocoder = Geocoder(ctx, Locale.getDefault())
      @Suppress("DEPRECATION")
      val addresses = geocoder.getFromLocation(lat, lon, 1)
      if (addresses.isNullOrEmpty()) return null
      val a = addresses[0]
      val area = listOfNotNull(a.adminArea, a.postalCode).joinToString(" ").trim()
      val parts =
          listOfNotNull(
                  a.subLocality?.takeIf { it.isNotBlank() },
                  a.locality?.takeIf { it.isNotBlank() },
                  area.takeIf { it.isNotBlank() },
                  a.countryName?.takeIf { it.isNotBlank() })
              .distinct()
      if (parts.isEmpty()) null else parts.joinToString(", ")
    } catch (_: Exception) {
      null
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

  /**
   * Disk-cached JPEG thumbnail of a box given in detection or original coordinates.
   *
   * Heavy (decode + crop + JPEG encode) but stateless — runs on [executor] so
   * opening a person's detail view doesn't queue behind an indexing decode,
   * and vice versa.
   */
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
    executor.execute {
      try {
        promise.resolve(readCropThumbnail(id, left, top, right, bottom, maxEdge))
      } catch (e: Exception) {
        promise.reject("crop_failed", e)
      }
    }
  }

  private fun readCropThumbnail(
      id: Double,
      left: Int,
      top: Int,
      right: Int,
      bottom: Int,
      maxEdge: Int
  ): WritableMap {
    try {
      val thumbsDir = java.io.File(ctx.filesDir, "face_thumbs").apply { mkdirs() }
      val targetMaxEdge = if (maxEdge <= 0) 256 else minOf(maxEdge, 1024)
      val fileName = "face_${id.toLong()}_${left}_${top}_${right}_${bottom}_$targetMaxEdge.jpg"
      val cachedFile = java.io.File(thumbsDir, fileName)

      if (cachedFile.exists() && cachedFile.length() > 0) {
        val result: WritableMap = Arguments.createMap()
        result.putString("uri", "file://${cachedFile.absolutePath}")
        return result
      }

      val loadMaxEdge = minOf(maxOf(targetMaxEdge * 4, 1280), 2048)
      val loaded = load(id, loadMaxEdge)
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
        scaled.compress(Bitmap.CompressFormat.JPEG, 90, out)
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
      return result
    } catch (e: Exception) {
      // Re-thrown; the cropThumbnail wrapper rejects with "crop_failed".
      throw e
    }
  }

  /**
   * Cosine-distance average-linkage clustering on [executor] so large libraries
   * complete in ~1s natively without blocking the Hermes JS thread.
   */
  @ReactMethod
  fun clusterEmbeddings(
      b64Float32: String,
      n: Int,
      dim: Int,
      threshold: Double,
      promise: Promise,
  ) {
    executor.execute {
      try {
        if (n <= 0) {
          promise.resolve(Arguments.createArray())
          return@execute
        }
        if (n == 1) {
          val out = Arguments.createArray()
          val single = Arguments.createArray()
          single.pushInt(0)
          out.pushArray(single)
          promise.resolve(out)
          return@execute
        }

        val bytes = Base64.decode(b64Float32, Base64.DEFAULT)
        val floats = FloatArray(n * dim)
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(floats)

        val invNorm = FloatArray(n)
        for (i in 0 until n) {
          val off = i * dim
          var sumSq = 0f
          for (k in 0 until dim) {
            val v = floats[off + k]
            sumSq += v * v
          }
          invNorm[i] = if (sumSq > 0f) (1.0 / sqrt(sumSq.toDouble())).toFloat() else 0f
        }

        val halfSizeLong = n.toLong() * (n - 1) / 2
        if (halfSizeLong > Int.MAX_VALUE) {
          promise.reject("cluster_too_large", "Face count $n exceeds matrix capacity")
          return@execute
        }
        val rowStart = IntArray(n)
        var acc = 0
        for (i in 0 until n) {
          rowStart[i] = acc
          acc += n - 1 - i
        }
        val dist = FloatArray(halfSizeLong.toInt())

        for (i in 0 until n) {
          val base = rowStart[i]
          val offI = i * dim
          val invI = invNorm[i]
          for (j in i + 1 until n) {
            val offJ = j * dim
            var dot = 0f
            for (k in 0 until dim) {
              dot += floats[offI + k] * floats[offJ + k]
            }
            val cosDist = if (invI == 0f || invNorm[j] == 0f) 1f else 1f - dot * invI * invNorm[j]
            dist[base + (j - i - 1)] = cosDist
          }
        }

        fun getDist(i: Int, j: Int): Float =
            if (i < j) dist[rowStart[i] + (j - i - 1)] else dist[rowStart[j] + (i - j - 1)]

        fun setDist(i: Int, j: Int, v: Float) {
          if (i < j) dist[rowStart[i] + (j - i - 1)] = v
          else dist[rowStart[j] + (i - j - 1)] = v
        }

        val alive = IntArray(n) { it }
        var aliveCount = n
        val members = Array(n) { i -> ArrayList<Int>(1).apply { add(i) } }
        val size = IntArray(n) { 1 }
        val nearest = IntArray(n)
        val nearestDist = FloatArray(n)

        for (i in 0 until n) {
          var bestD = Float.POSITIVE_INFINITY
          var bestJ = -1
          for (j in 0 until n) {
            if (i == j) continue
            val d = getDist(i, j)
            if (d < bestD) {
              bestD = d
              bestJ = j
            }
          }
          nearest[i] = bestJ
          nearestDist[i] = bestD
        }

        val threshF = threshold.toFloat()
        while (aliveCount > 1) {
          var best = Float.POSITIVE_INFINITY
          var bi = -1
          var bj = -1
          for (k in 0 until aliveCount) {
            val u = alive[k]
            if (nearestDist[u] < best) {
              best = nearestDist[u]
              bi = u
              bj = nearest[u]
            }
          }
          if (best > threshF || bi == -1) break

          val a = if (bi < bj) bi else bj
          val b = if (bi < bj) bj else bi
          val sa = size[a].toFloat()
          val sb = size[b].toFloat()
          val totalSize = size[a] + size[b]
          val totalF = totalSize.toFloat()

          for (k in 0 until aliveCount) {
            val other = alive[k]
            if (other == a || other == b) continue
            val d = (sa * getDist(a, other) + sb * getDist(b, other)) / totalF
            setDist(a, other, d)
          }

          members[a].addAll(members[b])
          size[a] = totalSize

          var bIdx = -1
          for (k in 0 until aliveCount) {
            if (alive[k] == b) {
              bIdx = k
              break
            }
          }
          alive[bIdx] = alive[aliveCount - 1]
          aliveCount--

          var bestAD = Float.POSITIVE_INFINITY
          var bestAJ = -1
          for (k in 0 until aliveCount) {
            val other = alive[k]
            if (other == a) continue
            val d = getDist(a, other)
            if (d < bestAD) {
              bestAD = d
              bestAJ = other
            }
          }
          nearest[a] = bestAJ
          nearestDist[a] = bestAD

          for (k in 0 until aliveCount) {
            val other = alive[k]
            if (other == a) continue
            if (nearest[other] == a || nearest[other] == b) {
              var bestOD = Float.POSITIVE_INFINITY
              var bestOJ = -1
              for (l in 0 until aliveCount) {
                val cand = alive[l]
                if (cand == other) continue
                val d = getDist(other, cand)
                if (d < bestOD) {
                  bestOD = d
                  bestOJ = cand
                }
              }
              nearest[other] = bestOJ
              nearestDist[other] = bestOD
            } else {
              val d = getDist(other, a)
              if (d < nearestDist[other]) {
                nearestDist[other] = d
                nearest[other] = a
              }
            }
          }
        }

        val clusters = ArrayList<IntArray>(aliveCount)
        for (k in 0 until aliveCount) {
          val arr = members[alive[k]].toIntArray()
          arr.sort()
          clusters.add(arr)
        }
        clusters.sortWith { p, q ->
          val sizeCmp = q.size.compareTo(p.size)
          if (sizeCmp != 0) sizeCmp else p[0].compareTo(q[0])
        }

        val out = Arguments.createArray()
        for (c in clusters) {
          val sub = Arguments.createArray()
          for (idx in c) sub.pushInt(idx)
          out.pushArray(sub)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("cluster_failed", e.message, e)
      }
    }
  }

  /* -------------------------------------------------------------------------- */
  /* SQLite Intelligence Foundation Methods                                     */
  /* -------------------------------------------------------------------------- */

  @ReactMethod
  fun syncMedia(promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx)
        db.resetStuckRunningJobs()
        val sync = db.syncMediaStore(contentResolver)

        val res = Arguments.createMap()
        res.putInt("totalActive", sync.totalActive)
        res.putInt("inserted", sync.inserted)
        res.putInt("updated", sync.updated)
        res.putInt("deleted", sync.deleted)
        promise.resolve(res)
      } catch (e: Exception) {
        promise.reject("sync_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun listMediaFromDb(limit: Int, offset: Int, promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx).readableDatabase
        val safeLimit = limit.coerceIn(1, 20000)
        val safeOffset = offset.coerceAtLeast(0)
        val arr = Arguments.createArray()
        db.rawQuery(
            """
            SELECT mediastore_id, content_uri, bucket_name, width, height, duration_ms,
                   date_taken_ms, date_modified_s, media_type
            FROM media
            WHERE is_deleted = 0
            ORDER BY date_taken_ms DESC, id DESC
            LIMIT ? OFFSET ?
            """.trimIndent(),
            arrayOf((safeLimit + 1).toString(), safeOffset.toString())).use { c ->
          var count = 0
          var hasMore = false
          while (c.moveToNext()) {
            if (count >= safeLimit) {
              hasMore = true
              break
            }
            count++
            val msId = c.getLong(0)
            val modS = c.getLong(7)
            val m = Arguments.createMap()
            m.putDouble("id", msId.toDouble())
            m.putString("uri", c.getString(1))
            val mediaType = c.getString(8)
            val suffix = if (mediaType == "video") "&t=v" else ""
            m.putString("thumbUri", "content://${GalleryThumbnailProvider.AUTHORITY}/$msId?mod=$modS$suffix")
            if (!c.isNull(2)) m.putString("location", c.getString(2))
            m.putInt("width", c.getInt(3))
            m.putInt("height", c.getInt(4))
            val dur = c.getLong(5)
            if (dur > 0L) m.putDouble("durationMs", dur.toDouble())
            m.putDouble("dateTaken", c.getLong(6).toDouble())
            m.putString("mediaType", mediaType)
            arr.pushMap(m)
          }
          val out = Arguments.createMap()
          out.putArray("items", arr)
          out.putBoolean("hasMore", hasMore)
          promise.resolve(out)
        }
      } catch (e: Exception) {
        promise.reject("db_list_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getPendingFaceJobsDb(limit: Int, promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx).readableDatabase
        val now = System.currentTimeMillis()
        val arr = Arguments.createArray()
        db.rawQuery(
            """
            SELECT m.mediastore_id, m.content_uri, m.date_taken_ms, m.bucket_name, m.media_type
            FROM analysis_jobs j
            JOIN media m ON m.id = j.media_id
            WHERE j.task = 'face_detect'
              AND j.status = 'pending'
              AND j.next_retry_ms <= ?
              AND m.is_deleted = 0
              AND m.media_type IN ('image', 'video')
            ORDER BY CASE WHEN m.media_type = 'image' THEN 0 ELSE 1 END, j.priority ASC, m.date_taken_ms DESC, j.id ASC
            LIMIT ?
            """.trimIndent(),
            arrayOf(now.toString(), limit.coerceIn(1, 1000).toString())).use { c ->
          while (c.moveToNext()) {
            val m = Arguments.createMap()
            m.putDouble("id", c.getLong(0).toDouble())
            m.putString("uri", c.getString(1))
            m.putDouble("dateTaken", c.getLong(2).toDouble())
            if (!c.isNull(3)) m.putString("location", c.getString(3))
            m.putString("mediaType", c.getString(4) ?: "image")
            arr.pushMap(m)
          }
        }
        promise.resolve(arr)
      } catch (e: Exception) {
        promise.reject("db_jobs_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun saveFaceObservationsDb(
      mediaMsId: Double,
      facesJson: String,
      b64Embeddings: String,
      promise: Promise,
  ) {
    executor.execute {
      try {
        val gdb = GalleryDb.get(ctx)
        val db = gdb.writableDatabase
        val msId = mediaMsId.toLong()
        val now = System.currentTimeMillis()

        var mediaId = -1L
        db.rawQuery(
            "SELECT id FROM media WHERE mediastore_id = ? AND media_type IN ('image', 'video') AND is_deleted = 0 LIMIT 1",
            arrayOf(msId.toString())).use { c ->
          if (c.moveToFirst()) mediaId = c.getLong(0)
        }
        if (mediaId < 0L) {
          promise.resolve(false)
          return@execute
        }

        val arr = JSONArray(facesJson)
        val count = arr.length()
        val embFloats =
            if (count > 0 && b64Embeddings.isNotEmpty()) {
              val bytes = Base64.decode(b64Embeddings, Base64.DEFAULT)
              val f = FloatArray(bytes.size / 4)
              ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(f)
              f
            } else FloatArray(0)
        val dim = GalleryDb.EMBEDDING_DIM

        db.beginTransaction()
        try {
          for (i in 0 until count) {
            val obj = arr.getJSONObject(i)
            val bbox = obj.getJSONArray("bbox")
            val x1 = bbox.getDouble(0).toFloat()
            val y1 = bbox.getDouble(1).toFloat()
            val x2 = bbox.getDouble(2).toFloat()
            val y2 = bbox.getDouble(3).toFloat()
            val score = obj.optDouble("score", 0.9).toFloat()
            val kps = obj.optJSONArray("kps")?.toString() ?: "[]"
            val q = gdb.computeFaceQuality(x1, y1, x2, y2, score)

            db.execSQL(
                """
                INSERT OR REPLACE INTO faces(media_id, face_index, bbox_x1, bbox_y1, bbox_x2, bbox_y2,
                                             landmarks_json, det_score, quality_score, det_model_id,
                                             det_version, created_at_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """.trimIndent(),
                arrayOf(mediaId, i, x1, y1, x2, y2, kps, score, q, GalleryDb.DET_MODEL_ID, GalleryDb.DET_MODEL_VER, now))

            var faceId = -1L
            db.rawQuery(
                "SELECT id FROM faces WHERE media_id=? AND face_index=? AND det_model_id=? AND det_version=?",
                arrayOf(mediaId.toString(), i.toString(), GalleryDb.DET_MODEL_ID, GalleryDb.DET_MODEL_VER)).use { c ->
              if (c.moveToFirst()) faceId = c.getLong(0)
            }
            if (faceId > 0L && (i + 1) * dim <= embFloats.size) {
              val emb = embFloats.copyOfRange(i * dim, (i + 1) * dim)
              db.execSQL(
                  "INSERT OR REPLACE INTO face_embeddings(face_id, model_id, model_version, dim, dtype, is_normalized, vector_blob) VALUES (?, ?, ?, ?, 'float32', 1, ?)",
                  arrayOf(faceId, GalleryDb.REC_MODEL_ID, GalleryDb.REC_MODEL_VER, dim, gdb.floatArrayToBlob(emb)))
            }
          }

          db.execSQL(
              "UPDATE analysis_jobs SET status='done', updated_at_ms=? WHERE media_id=? AND task='face_detect'",
              arrayOf(now, mediaId))
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("db_save_faces_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun failFaceJobDb(mediaMsId: Double, errorMsg: String, promise: Promise) {
    executor.execute {
      try {
        GalleryDb.get(ctx).failJobWithBackoff(mediaMsId.toLong(), "face_detect", errorMsg)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("db_fail_job_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun clusterFromDb(threshold: Double, promise: Promise) {
    executor.execute {
      try {
        val count = GalleryDb.get(ctx).clusterFromDb(threshold)
        promise.resolve(count)
      } catch (e: Exception) {
        promise.reject("db_cluster_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getPeopleFromDb(promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx).readableDatabase
        val peopleMap = LinkedHashMap<Long, WritableMap>()
        val photosMap = HashMap<Long, WritableArray>()

        db.rawQuery(
            """
            SELECT p.id, p.stable_uid, p.name, p.is_favorite,
                   m.mediastore_id, f.face_index, f.bbox_x1, f.bbox_y1, f.bbox_x2, f.bbox_y2,
                   p.entity_type
            FROM persons p
            JOIN person_faces pf ON pf.person_id = p.id
            JOIN faces f ON f.id = pf.face_id
            JOIN media m ON m.id = f.media_id
            WHERE p.is_hidden = 0 AND m.is_deleted = 0
            ORDER BY p.id ASC, m.date_taken_ms DESC
            """.trimIndent(),
            null).use { c ->
          while (c.moveToNext()) {
            val pid = c.getLong(0)
            var pObj = peopleMap[pid]
            if (pObj == null) {
              pObj = Arguments.createMap()
              pObj.putString("id", c.getString(1))
              if (!c.isNull(2)) pObj.putString("name", c.getString(2)) else pObj.putNull("name")
              pObj.putBoolean("isFavorite", c.getInt(3) == 1)
              pObj.putString("entityType", if (!c.isNull(10)) c.getString(10) else "person")
              peopleMap[pid] = pObj
              photosMap[pid] = Arguments.createArray()
            }
            val ph = Arguments.createMap()
            ph.putDouble("imageId", c.getLong(4).toDouble())
            ph.putInt("faceIndex", c.getInt(5))
            val bbox = Arguments.createArray()
            bbox.pushDouble(c.getDouble(6))
            bbox.pushDouble(c.getDouble(7))
            bbox.pushDouble(c.getDouble(8))
            bbox.pushDouble(c.getDouble(9))
            ph.putArray("bbox", bbox)
            photosMap[pid]!!.pushMap(ph)
          }
        }

        val list = ArrayList<Pair<Int, WritableMap>>(peopleMap.size)
        for ((pid, pObj) in peopleMap) {
          val photos = photosMap[pid]!!
          pObj.putArray("photos", photos)
          list.add(photos.size() to pObj)
        }
        list.sortByDescending { it.first }
        val out = Arguments.createArray()
        for ((_, pObj) in list) out.pushMap(pObj)
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("db_people_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun setPersonNameDb(stableUid: String, name: String, promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx).writableDatabase
        val now = System.currentTimeMillis()
        val trimmed = name.trim()
        if (trimmed.isEmpty()) {
          db.execSQL("UPDATE persons SET name = NULL, updated_at_ms = ? WHERE stable_uid = ?", arrayOf(now, stableUid))
        } else {
          db.execSQL("UPDATE persons SET name = ?, updated_at_ms = ? WHERE stable_uid = ?", arrayOf(trimmed, now, stableUid))
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("db_rename_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun resolvePersonMatchDb(uidA: String, uidB: String, verdict: String, promise: Promise) {
    executor.execute {
      try {
        val db = GalleryDb.get(ctx).writableDatabase
        val now = System.currentTimeMillis()
        val a = if (uidA < uidB) uidA else uidB
        val b = if (uidA < uidB) uidB else uidA
        db.beginTransaction()
        try {
          db.execSQL(
              "INSERT OR REPLACE INTO person_verdicts(person_a_uid, person_b_uid, verdict, updated_at_ms) VALUES (?, ?, ?, ?)",
              arrayOf(a, b, verdict, now))
          if (verdict == "same") {
            var idA = -1L
            var idB = -1L
            db.rawQuery("SELECT id FROM persons WHERE stable_uid = ?", arrayOf(uidA)).use { c ->
              if (c.moveToFirst()) idA = c.getLong(0)
            }
            db.rawQuery("SELECT id FROM persons WHERE stable_uid = ?", arrayOf(uidB)).use { c ->
              if (c.moveToFirst()) idB = c.getLong(0)
            }
            if (idA > 0L && idB > 0L && idA != idB) {
              var sourceName: String? = null
              db.rawQuery("SELECT name FROM persons WHERE id = ? LIMIT 1", arrayOf(idB.toString())).use { c ->
                if (c.moveToFirst() && !c.isNull(0)) sourceName = c.getString(0)
              }
              val faceIdsArr = JSONArray()
              db.rawQuery("SELECT face_id FROM person_faces WHERE person_id = ?", arrayOf(idB.toString())).use { c ->
                while (c.moveToNext()) faceIdsArr.put(c.getLong(0))
              }
              if (faceIdsArr.length() > 0) {
                val histStmt = db.compileStatement(
                    "INSERT INTO person_merge_history(target_uid, source_uid, source_name, face_ids_json, merged_at_ms) VALUES (?, ?, ?, ?, ?)"
                )
                histStmt.bindString(1, uidA)
                histStmt.bindString(2, uidB)
                if (sourceName != null) histStmt.bindString(3, sourceName) else histStmt.bindNull(3)
                histStmt.bindString(4, faceIdsArr.toString())
                histStmt.bindLong(5, now)
                histStmt.executeInsert()
                // Also re-point any nested merge history that targeted uidB to uidA.
                db.execSQL("UPDATE person_merge_history SET target_uid = ? WHERE target_uid = ?", arrayOf(uidA, uidB))
              }
              db.execSQL(
                  "UPDATE person_faces SET person_id = ?, assignment_src = 'manual_merge', is_locked = 1, updated_at_ms = ? WHERE person_id = ?",
                  arrayOf(idA, now, idB))
              db.execSQL(
                  "UPDATE person_faces SET is_locked = 1, updated_at_ms = ? WHERE person_id = ?",
                  arrayOf(now, idA))
              // Transfer prototypes from merged person B into A so incremental clustering learns from both.
              db.execSQL(
                  """
                  INSERT OR IGNORE INTO person_prototypes(person_id, face_id, model_id, model_version, vector_blob, weight)
                  SELECT ?, face_id, model_id, model_version, vector_blob, weight
                  FROM person_prototypes
                  WHERE person_id = ?
                  LIMIT 5
                  """.trimIndent(),
                  arrayOf(idA, idB))
              db.execSQL("DELETE FROM person_prototypes WHERE person_id = ?", arrayOf(idB))
              db.execSQL("DELETE FROM persons WHERE id = ?", arrayOf(idB))
            }
          }
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("db_verdict_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getPersonMergeHistoryDb(personUid: String, promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).readableDatabase
        val out = Arguments.createArray()
        db.rawQuery(
            """
            SELECT id, source_uid, source_name, face_ids_json, merged_at_ms
            FROM person_merge_history
            WHERE target_uid = ?
            ORDER BY merged_at_ms DESC
            """.trimIndent(),
            arrayOf(personUid)
        ).use { c ->
          while (c.moveToNext()) {
            val m = Arguments.createMap()
            m.putDouble("id", c.getLong(0).toDouble())
            m.putString("sourceUid", c.getString(1))
            if (!c.isNull(2)) m.putString("sourceName", c.getString(2))
            val arr = try { JSONArray(c.getString(3)) } catch (_: Exception) { JSONArray() }
            m.putInt("faceCount", arr.length())
            m.putDouble("mergedAtMs", c.getLong(4).toDouble())
            out.pushMap(m)
          }
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("get_merge_history_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun unmergePersonDb(mergeId: Double, promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var targetUid = ""
        var sourceUid = ""
        var sourceName: String? = null
        var faceIdsJson = "[]"
        db.rawQuery(
            "SELECT target_uid, source_uid, source_name, face_ids_json FROM person_merge_history WHERE id = ? LIMIT 1",
            arrayOf(mergeId.toLong().toString())
        ).use { c ->
          if (c.moveToFirst()) {
            targetUid = c.getString(0)
            sourceUid = c.getString(1)
            if (!c.isNull(2)) sourceName = c.getString(2)
            faceIdsJson = c.getString(3)
          }
        }
        if (targetUid.isEmpty() || sourceUid.isEmpty()) {
          promise.resolve(false)
          return@execute
        }
        val arr = try { JSONArray(faceIdsJson) } catch (_: Exception) { JSONArray() }
        val faceIds = ArrayList<Long>(arr.length())
        for (i in 0 until arr.length()) faceIds.add(arr.getLong(i))
        if (faceIds.isEmpty()) {
          db.execSQL("DELETE FROM person_merge_history WHERE id = ?", arrayOf(mergeId.toLong()))
          promise.resolve(false)
          return@execute
        }

        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
          var targetPersonId = -1L
          db.rawQuery("SELECT id FROM persons WHERE stable_uid = ? LIMIT 1", arrayOf(targetUid)).use { c ->
            if (c.moveToFirst()) targetPersonId = c.getLong(0)
          }
          var sourcePersonId = -1L
          db.rawQuery("SELECT id FROM persons WHERE stable_uid = ? LIMIT 1", arrayOf(sourceUid)).use { c ->
            if (c.moveToFirst()) sourcePersonId = c.getLong(0)
          }
          if (sourcePersonId < 0L) {
            val stmt = db.compileStatement(
                "INSERT INTO persons(stable_uid, name, cover_face_id, is_favorite, is_hidden, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 0, 0, ?, ?)"
            )
            stmt.bindString(1, sourceUid)
            if (sourceName != null) stmt.bindString(2, sourceName) else stmt.bindNull(2)
            stmt.bindLong(3, faceIds[0])
            stmt.bindLong(4, now)
            stmt.bindLong(5, now)
            sourcePersonId = stmt.executeInsert()
          }
          for (fid in faceIds) {
            db.execSQL(
                "UPDATE person_faces SET person_id = ?, assignment_src = 'manual_assign', is_locked = 1, updated_at_ms = ? WHERE face_id = ?",
                arrayOf(sourcePersonId, now, fid)
            )
            if (targetPersonId > 0L) {
              db.execSQL("DELETE FROM person_prototypes WHERE person_id = ? AND face_id = ?", arrayOf(targetPersonId, fid))
            }
            db.execSQL(
                """
                INSERT OR IGNORE INTO person_prototypes(person_id, face_id, model_id, model_version, vector_blob, weight)
                SELECT ?, e.face_id, e.model_id, e.model_version, e.vector_blob, 1.0
                FROM face_embeddings e
                WHERE e.face_id = ? AND e.model_id = ? AND e.model_version = ?
                """.trimIndent(),
                arrayOf(sourcePersonId, fid, GalleryDb.REC_MODEL_ID, GalleryDb.REC_MODEL_VER)
            )
          }
          if (targetPersonId > 0L) {
            var remCover = -1L
            db.rawQuery("SELECT face_id FROM person_faces WHERE person_id = ? LIMIT 1", arrayOf(targetPersonId.toString())).use { c ->
              if (c.moveToFirst()) remCover = c.getLong(0)
            }
            if (remCover < 0L) {
              db.execSQL("DELETE FROM persons WHERE id = ?", arrayOf(targetPersonId))
            } else {
              db.execSQL("UPDATE persons SET cover_face_id = ?, updated_at_ms = ? WHERE id = ?", arrayOf(remCover, now, targetPersonId))
            }
          }
          // Record 'different' verdict so re-clustering won't merge them back automatically.
          val a = if (targetUid < sourceUid) targetUid else sourceUid
          val b = if (targetUid < sourceUid) sourceUid else targetUid
          db.execSQL(
              "INSERT OR REPLACE INTO person_verdicts(person_a_uid, person_b_uid, verdict, updated_at_ms) VALUES (?, ?, 'different', ?)",
              arrayOf(a, b, now)
          )
          db.execSQL("DELETE FROM person_merge_history WHERE id = ?", arrayOf(mergeId.toLong()))
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("unmerge_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getAmbiguousPairDb(promise: Promise) {
    ioPool.execute {
      try {
        val gdb = GalleryDb.get(reactApplicationContext)
        val db = gdb.readableDatabase
        data class PersonProto(
            val uid: String,
            val name: String?,
            val faceCount: Int,
            val emb: FloatArray,
        )
        val people = ArrayList<PersonProto>(40)
        db.rawQuery(
            """
            SELECT p.stable_uid, p.name, COUNT(DISTINCT pf.face_id) AS fc,
                   (SELECT pp.vector_blob FROM person_prototypes pp
                    WHERE pp.person_id = p.id AND pp.model_id = ? AND pp.model_version = ?
                    ORDER BY pp.weight DESC, pp.id ASC LIMIT 1) AS proto_blob
            FROM persons p
            JOIN person_faces pf ON pf.person_id = p.id
            JOIN faces f ON f.id = pf.face_id
            JOIN media m ON m.id = f.media_id
            WHERE m.is_deleted = 0 AND p.is_hidden = 0
            GROUP BY p.id
            HAVING proto_blob IS NOT NULL
            ORDER BY fc DESC
            LIMIT 40
            """.trimIndent(),
            arrayOf(GalleryDb.REC_MODEL_ID, GalleryDb.REC_MODEL_VER)
        ).use { c ->
          while (c.moveToNext()) {
            val uid = c.getString(0)
            val name = if (!c.isNull(1)) c.getString(1) else null
            val fc = c.getInt(2)
            val blob = c.getBlob(3)
            if (blob != null && blob.isNotEmpty()) {
              people.add(PersonProto(uid, name, fc, gdb.blobToFloatArray(blob)))
            }
          }
        }
        if (people.size < 2) {
          promise.resolve(null)
          return@execute
        }
        val decided = HashSet<String>()
        db.rawQuery("SELECT person_a_uid, person_b_uid FROM person_verdicts", null).use { c ->
          while (c.moveToNext()) {
            val a = c.getString(0)
            val b = c.getString(1)
            decided.add(if (a < b) "$a|$b" else "$b|$a")
          }
        }

        var bestA: PersonProto? = null
        var bestB: PersonProto? = null
        var bestDist = 0.0
        var bestScore = Double.POSITIVE_INFINITY
        val threshold = 0.65

        for (i in people.indices) {
          val pi = people[i]
          for (j in i + 1 until people.size) {
            val pj = people[j]
            val pk = if (pi.uid < pj.uid) "${pi.uid}|${pj.uid}" else "${pj.uid}|${pi.uid}"
            if (decided.contains(pk)) continue
            var dot = 0.0
            val len = minOf(pi.emb.size, pj.emb.size)
            for (k in 0 until len) dot += pi.emb[k].toDouble() * pj.emb[k].toDouble()
            val d = 1.0 - dot
            if (d < 0.45 || d > 0.85) continue
            val hasNamed = !pi.name.isNullOrBlank() || !pj.name.isNullOrBlank()
            val score = kotlin.math.abs(d - threshold) + (if (hasNamed) 0.0 else 0.15)
            if (score < bestScore) {
              bestScore = score
              val swap = pi.name.isNullOrBlank() && !pj.name.isNullOrBlank()
              bestA = if (swap) pj else pi
              bestB = if (swap) pi else pj
              bestDist = d
            }
          }
        }

        if (bestA == null || bestB == null) {
          promise.resolve(null)
          return@execute
        }
        val res = Arguments.createMap()
        res.putString("aUid", bestA.uid)
        res.putString("bUid", bestB.uid)
        res.putDouble("distance", bestDist)
        promise.resolve(res)
      } catch (e: Exception) {
        promise.reject("ambiguous_pair_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun detachFacesFromPersonDb(personUid: String, mediastoreIds: ReadableArray, promise: Promise) {
    ioPool.execute {
      try {
        val msIds = ArrayList<Long>(mediastoreIds.size())
        for (i in 0 until mediastoreIds.size()) {
          msIds.add(mediastoreIds.getDouble(i).toLong())
        }
        if (msIds.isEmpty()) {
          promise.resolve(null)
          return@execute
        }
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var oldPersonId = -1L
        var oldCoverFaceId = -1L
        db.rawQuery(
            "SELECT id, COALESCE(cover_face_id, -1) FROM persons WHERE stable_uid = ? LIMIT 1",
            arrayOf(personUid)
        ).use { c ->
          if (c.moveToFirst()) {
            oldPersonId = c.getLong(0)
            oldCoverFaceId = c.getLong(1)
          }
        }
        if (oldPersonId < 0L) {
          promise.resolve(null)
          return@execute
        }

        val placeholders = msIds.joinToString(",") { "?" }
        val args = arrayOf(oldPersonId.toString()) + msIds.map { it.toString() }.toTypedArray()
        data class DetachFace(val faceId: Long, val msId: Long, val faceIndex: Int)
        val toDetach = ArrayList<DetachFace>()
        db.rawQuery(
            """
            SELECT f.id, m.mediastore_id, f.face_index
            FROM person_faces pf
            JOIN faces f ON f.id = pf.face_id
            JOIN media m ON m.id = f.media_id
            WHERE pf.person_id = ? AND m.mediastore_id IN ($placeholders)
            ORDER BY m.date_taken_ms DESC, f.face_index ASC
            """.trimIndent(),
            args
        ).use { c ->
          while (c.moveToNext()) {
            toDetach.add(DetachFace(c.getLong(0), c.getLong(1), c.getInt(2)))
          }
        }
        if (toDetach.isEmpty()) {
          promise.resolve(null)
          return@execute
        }

        val now = System.currentTimeMillis()
        val anchor = toDetach[0]
        val newUid = "${anchor.msId}:${anchor.faceIndex}"

        db.beginTransaction()
        try {
          var newPersonId = -1L
          db.rawQuery("SELECT id FROM persons WHERE stable_uid = ? LIMIT 1", arrayOf(newUid)).use { c ->
            if (c.moveToFirst()) newPersonId = c.getLong(0)
          }
          if (newPersonId < 0L) {
            val stmt = db.compileStatement(
                "INSERT INTO persons(stable_uid, name, cover_face_id, is_favorite, is_hidden, created_at_ms, updated_at_ms) VALUES (?, NULL, ?, 0, 0, ?, ?)"
            )
            stmt.bindString(1, newUid)
            stmt.bindLong(2, anchor.faceId)
            stmt.bindLong(3, now)
            stmt.bindLong(4, now)
            newPersonId = stmt.executeInsert()
          }

          for (df in toDetach) {
            db.execSQL(
                "UPDATE person_faces SET person_id = ?, assignment_src = 'manual_assign', is_locked = 1, updated_at_ms = ? WHERE face_id = ?",
                arrayOf(newPersonId, now, df.faceId)
            )
            db.execSQL("DELETE FROM person_prototypes WHERE person_id = ? AND face_id = ?", arrayOf(oldPersonId, df.faceId))
            db.execSQL(
                """
                INSERT OR IGNORE INTO person_prototypes(person_id, face_id, model_id, model_version, vector_blob, weight)
                SELECT ?, e.face_id, e.model_id, e.model_version, e.vector_blob, 1.0
                FROM face_embeddings e
                WHERE e.face_id = ? AND e.model_id = ? AND e.model_version = ?
                """.trimIndent(),
                arrayOf(newPersonId, df.faceId, GalleryDb.REC_MODEL_ID, GalleryDb.REC_MODEL_VER)
            )
          }

          // Record a 'different' verdict so clustering never merges the detached faces back.
          val a = if (personUid < newUid) personUid else newUid
          val b = if (personUid < newUid) newUid else personUid
          db.execSQL(
              "INSERT OR REPLACE INTO person_verdicts(person_a_uid, person_b_uid, verdict, updated_at_ms) VALUES (?, ?, 'different', ?)",
              arrayOf(a, b, now)
          )

          var remainingCount = 0
          var fallbackCoverId = -1L
          db.rawQuery("SELECT face_id FROM person_faces WHERE person_id = ? LIMIT 1", arrayOf(oldPersonId.toString())).use { c ->
            if (c.moveToFirst()) {
              remainingCount = 1
              fallbackCoverId = c.getLong(0)
            }
          }
          if (remainingCount == 0) {
            db.execSQL("DELETE FROM persons WHERE id = ?", arrayOf(oldPersonId))
          } else if (toDetach.any { it.faceId == oldCoverFaceId } && fallbackCoverId > 0L) {
            db.execSQL("UPDATE persons SET cover_face_id = ?, updated_at_ms = ? WHERE id = ?", arrayOf(fallbackCoverId, now, oldPersonId))
          }

          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(newUid)
      } catch (e: Exception) {
        promise.reject("detach_faces_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getDeviceHealth(promise: Promise) {
    try {
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
      val thermal =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && pm != null) pm.currentThermalStatus
          else 0
      val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
      val pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: 100
      val statusIntent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      val status = statusIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
      val isCharging =
          status == BatteryManager.BATTERY_STATUS_CHARGING ||
              status == BatteryManager.BATTERY_STATUS_FULL
      val res = Arguments.createMap()
      res.putInt("thermalStatus", thermal)
      res.putInt("batteryPct", pct)
      res.putBoolean("isCharging", isCharging)
      promise.resolve(res)
    } catch (e: Exception) {
      promise.reject("health_failed", e.message, e)
    }
  }

  private var pendingTrashPromise: Promise? = null
  private val trashReqCode = 9401

  private val trashActivityListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode == trashReqCode) {
        val p = pendingTrashPromise
        pendingTrashPromise = null
        p?.resolve(resultCode == Activity.RESULT_OK)
      }
    }
  }

  private val ioPool: ExecutorService = Executors.newFixedThreadPool(2)

  init {
    reactApplicationContext.addActivityEventListener(trashActivityListener)
  }

  @ReactMethod
  fun saveObservationDb(
      mediastoreId: Double,
      obsType: String,
      modelId: String,
      label: String,
      confidence: Double,
      promise: Promise
  ) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var mediaId: Long = -1L
        db.rawQuery(
            "SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1",
            arrayOf(mediastoreId.toLong().toString())
        ).use { c ->
          if (c.moveToFirst()) mediaId = c.getLong(0)
        }
        if (mediaId < 0L) {
          promise.resolve(false)
          return@execute
        }
        db.beginTransaction()
        try {
          db.delete(
              "observations",
              "media_id = ? AND obs_type = ? AND label = ?",
              arrayOf(mediaId.toString(), obsType, label)
          )
          db.execSQL(
              """
              INSERT INTO observations(media_id, obs_type, model_id, model_version, label, confidence, payload_json, created_at_ms)
              VALUES(?, ?, ?, 'v1', ?, ?, NULL, ?)
              """.trimIndent(),
              arrayOf<Any>(mediaId, obsType, modelId, label, confidence, System.currentTimeMillis())
          )
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("save_obs_failed", e.message, e)
      }
    }
  }

  private fun buildFtsPrefixQuery(raw: String): String? {
    val tokens = raw.trim().lowercase(Locale.ROOT)
        .split(Regex("\\s+"))
        .map { it.replace(Regex("[^\\p{L}\\p{N}_]"), "") }
        .filter { it.isNotEmpty() }
    if (tokens.isEmpty()) return null
    return tokens.joinToString(" ") { "$it*" }
  }

  @ReactMethod
  fun searchObservationsDb(query: String, promise: Promise) {
    try {
      val q = query.trim().lowercase(Locale.ROOT)
      if (q.isEmpty()) {
        promise.resolve(Arguments.createArray())
        return
      }
      val escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
      val like = "%$escaped%"
      val ftsExpr = buildFtsPrefixQuery(q)
      val db = GalleryDb.get(reactApplicationContext).readableDatabase
      val arr = Arguments.createArray()
      val obsClause = if (ftsExpr != null) {
        """
        SELECT DISTINCT m.mediastore_id
        FROM observations_fts fts
        JOIN observations o ON o.id = fts.docid
        JOIN media m ON m.id = o.media_id
        WHERE fts.label MATCH ?
          AND o.obs_type IN ('ocr_block', 'scene', 'doc_type', 'expression', 'outfit', 'pet', 'object')
          AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
        """.trimIndent()
      } else {
        """
        SELECT DISTINCT m.mediastore_id
        FROM observations o
        JOIN media m ON m.id = o.media_id
        WHERE o.obs_type IN ('ocr_block', 'scene', 'doc_type', 'expression', 'outfit', 'pet', 'object')
          AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
          AND LOWER(o.label) LIKE ? ESCAPE '\'
        """.trimIndent()
      }
      val obsArg = ftsExpr ?: like
      db.rawQuery(
          """
          $obsClause
          UNION
          SELECT DISTINCT m.mediastore_id
          FROM media_metadata mm
          JOIN media m ON m.id = mm.media_id
          WHERE m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
            AND LOWER(COALESCE(mm.location_label, '') || ' ' || COALESCE(mm.device_model, '') || ' ' || COALESCE(mm.lens_info, '') || ' ' || COALESCE(mm.relative_path, '')) LIKE ? ESCAPE '\'
          UNION
          SELECT DISTINCT m.mediastore_id
          FROM media m
          WHERE m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
            AND LOWER(COALESCE(m.bucket_name, '') || ' ' || COALESCE(m.content_uri, '')) LIKE ? ESCAPE '\'
          LIMIT 250
          """.trimIndent(),
          arrayOf(obsArg, like, like)
      ).use { c ->
        while (c.moveToNext()) {
          arr.pushDouble(c.getLong(0).toDouble())
        }
      }
      promise.resolve(arr)
    } catch (e: Exception) {
      promise.reject("search_obs_failed", e.message, e)
    }
  }

  @ReactMethod
  fun computeDHashDb(mediastoreId: Double, promise: Promise) {
    ioPool.execute {
      var raw: Bitmap? = null
      var scaled: Bitmap? = null
      try {
        val msId = mediastoreId.toLong()
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, msId)
        reactApplicationContext.contentResolver.openInputStream(uri)?.use { stream ->
          val opts = BitmapFactory.Options().apply { inSampleSize = 8 }
          raw = BitmapFactory.decodeStream(stream, null, opts)
        }
        val r = raw ?: run {
          promise.resolve("")
          return@execute
        }
        scaled = Bitmap.createScaledBitmap(r, 9, 8, true)
        var hash = 0L
        var bit = 0
        for (y in 0 until 8) {
          for (x in 0 until 8) {
            val p1 = scaled!!.getPixel(x, y)
            val p2 = scaled!!.getPixel(x + 1, y)
            val l1 = (((p1 shr 16) and 0xff) * 299 + ((p1 shr 8) and 0xff) * 587 + (p1 and 0xff) * 114)
            val l2 = (((p2 shr 16) and 0xff) * 299 + ((p2 shr 8) and 0xff) * 587 + (p2 and 0xff) * 114)
            if (l1 > l2) hash = hash or (1L shl bit)
            bit++
          }
        }
        val hex = hash.toULong().toString(16).padStart(16, '0')
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var mediaId: Long = -1L
        db.rawQuery(
            "SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1",
            arrayOf(msId.toString())
        ).use { c ->
          if (c.moveToFirst()) mediaId = c.getLong(0)
        }
        if (mediaId >= 0L) {
          db.beginTransaction()
          try {
            db.delete("observations", "media_id = ? AND obs_type = 'dhash'", arrayOf(mediaId.toString()))
            db.execSQL(
                """
                INSERT INTO observations(media_id, obs_type, model_id, model_version, label, confidence, payload_json, created_at_ms)
                VALUES(?, 'dhash', 'dhash_v1', 'v1', ?, 1.0, NULL, ?)
                """.trimIndent(),
                arrayOf<Any>(mediaId, hex, System.currentTimeMillis())
            )
            db.setTransactionSuccessful()
          } finally {
            db.endTransaction()
          }
        }
        promise.resolve(hex)
      } catch (e: Exception) {
        promise.reject("dhash_failed", e.message, e)
      } finally {
        if (scaled != null && scaled !== raw && !scaled!!.isRecycled) scaled!!.recycle()
        if (raw != null && !raw!!.isRecycled) raw!!.recycle()
      }
    }
  }

  @ReactMethod
  fun getDuplicateGroupsDb(promise: Promise) {
    try {
      val db = GalleryDb.get(reactApplicationContext).readableDatabase
      val groups = Arguments.createArray()
      val seenMediaInDhash = HashSet<Long>()
      db.rawQuery(
          """
          SELECT o.label, GROUP_CONCAT(m.mediastore_id)
          FROM observations o
          JOIN media m ON m.id = o.media_id
          WHERE o.obs_type = 'dhash' AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
          GROUP BY o.label
          HAVING COUNT(DISTINCT m.id) >= 2
          ORDER BY COUNT(DISTINCT m.id) DESC
          LIMIT 50
          """.trimIndent(),
          emptyArray()
      ).use { c ->
        while (c.moveToNext()) {
          val g = Arguments.createMap()
          g.putString("dhash", c.getString(0))
          val rawIds = (c.getString(1) ?: "").split(",").mapNotNull { it.trim().toLongOrNull() }.distinct()
          rawIds.forEach { seenMediaInDhash.add(it) }
          // Rank duplicates using Immich-inspired heuristic: resolution -> file_size -> EXIF richness.
          val ranked = ArrayList<Pair<Long, LongArray>>(rawIds.size)
          if (rawIds.isNotEmpty()) {
            val placeholders = rawIds.joinToString(",") { "?" }
            val args = rawIds.map { it.toString() }.toTypedArray()
            db.rawQuery(
                """
                SELECT m.mediastore_id,
                       (CAST(m.width AS INTEGER) * CAST(m.height AS INTEGER)) AS pixels,
                       m.file_size,
                       ((mm.device_model IS NOT NULL) + (mm.lens_info IS NOT NULL) +
                        (mm.iso IS NOT NULL) + (mm.exposure_time IS NOT NULL) +
                        (mm.f_number IS NOT NULL) + (mm.focal_length IS NOT NULL) +
                        (mm.latitude IS NOT NULL) + (mm.longitude IS NOT NULL) +
                        (mm.location_label IS NOT NULL)) AS exif_count
                FROM media m
                LEFT JOIN media_metadata mm ON mm.media_id = m.id
                WHERE m.is_deleted = 0 AND m.mediastore_id IN ($placeholders)
                """.trimIndent(),
                args
            ).use { mc ->
              while (mc.moveToNext()) {
                ranked.add(mc.getLong(0) to longArrayOf(mc.getLong(1), mc.getLong(2), mc.getLong(3)))
              }
            }
          }
          ranked.sortWith { a, b ->
            val cmpPx = b.second[0].compareTo(a.second[0])
            if (cmpPx != 0) cmpPx
            else {
              val cmpSize = b.second[1].compareTo(a.second[1])
              if (cmpSize != 0) cmpSize else b.second[2].compareTo(a.second[2])
            }
          }
          val orderedIds = if (ranked.isNotEmpty()) ranked.map { it.first } else rawIds
          val ids = Arguments.createArray()
          orderedIds.forEach { ids.pushDouble(it.toDouble()) }
          g.putArray("mediaIds", ids)
          if (orderedIds.isNotEmpty()) {
            g.putDouble("suggestedKeepMediaId", orderedIds[0].toDouble())
          }
          groups.pushMap(g)
        }
      }

      // Feature 1 (Immich-inspired): CLIP near-duplicate detection (cosine >= 0.96) for cropped/re-encoded images.
      data class ClipItem(val msId: Long, val scoreKey: Long, val vec: FloatArray)
      val clipItems = ArrayList<ClipItem>()
      db.rawQuery(
          """
          SELECT m.mediastore_id,
                 (CAST(m.width AS INTEGER) * CAST(m.height AS INTEGER)) AS pixels,
                 me.vector_blob
          FROM media_embeddings me
          JOIN media m ON m.id = me.media_id
          WHERE me.model_id = 'clip_vit_b32_v1' AND me.model_version = 'v1'
            AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
          ORDER BY m.date_taken_ms DESC
          LIMIT 1500
          """.trimIndent(),
          emptyArray()
      ).use { c ->
        while (c.moveToNext()) {
          val msId = c.getLong(0)
          if (seenMediaInDhash.contains(msId)) continue
          val blob = c.getBlob(2) ?: continue
          if (blob.size % 4 != 0) continue
          val vec = FloatArray(blob.size / 4)
          ByteBuffer.wrap(blob).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(vec)
          clipItems.add(ClipItem(msId, c.getLong(1), vec))
        }
      }
      val cn = clipItems.size
      if (cn >= 2) {
        val parent = IntArray(cn) { it }
        fun find(x: Int): Int {
          var r = x
          while (parent[r] != r) { parent[r] = parent[parent[r]]; r = parent[r] }
          return r
        }
        val minSim = 0.96f
        for (i in 0 until cn) {
          val vi = clipItems[i].vec
          for (j in i + 1 until cn) {
            val vj = clipItems[j].vec
            var dot = 0f
            val len = minOf(vi.size, vj.size)
            for (k in 0 until len) dot += vi[k] * vj[k]
            if (dot >= minSim) {
              val ra = find(i)
              val rb = find(j)
              if (ra != rb) parent[rb] = ra
            }
          }
        }
        val clipGroups = HashMap<Int, ArrayList<ClipItem>>()
        for (i in 0 until cn) {
          clipGroups.getOrPut(find(i)) { ArrayList() }.add(clipItems[i])
        }
        var added = 0
        for ((_, list) in clipGroups) {
          if (list.size < 2) continue
          list.sortByDescending { it.scoreKey }
          val g = Arguments.createMap()
          g.putString("dhash", "clip_near_dup")
          val ids = Arguments.createArray()
          list.forEach { ids.pushDouble(it.msId.toDouble()) }
          g.putArray("mediaIds", ids)
          g.putDouble("suggestedKeepMediaId", list[0].msId.toDouble())
          groups.pushMap(g)
          if (++added >= 25) break
        }
      }
      promise.resolve(groups)
    } catch (e: Exception) {
      promise.reject("dup_groups_failed", e.message, e)
    }
  }

  @ReactMethod
  fun buildEventCollectionsDb(promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        val rows = ArrayList<Pair<Long, Long>>()
        db.rawQuery(
            "SELECT id, date_taken_ms FROM media WHERE is_deleted = 0 AND date_taken_ms > 0 ORDER BY date_taken_ms ASC",
            emptyArray()
        ).use { c ->
          while (c.moveToNext()) {
            rows.add(c.getLong(0) to c.getLong(1))
          }
        }
        val gapMs = 6L * 3600L * 1000L
        val clusters = ArrayList<ArrayList<Pair<Long, Long>>>()
        var cur = ArrayList<Pair<Long, Long>>()
        for (r in rows) {
          if (cur.isNotEmpty() && (r.second - cur.last().second) > gapMs) {
            if (cur.size >= 4) clusters.add(cur)
            cur = ArrayList()
          }
          cur.add(r)
        }
        if (cur.size >= 4) clusters.add(cur)

        val fmt = SimpleDateFormat("MMM d, yyyy", Locale.US)
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
          db.execSQL("DELETE FROM collection_items WHERE collection_id IN (SELECT id FROM collections WHERE collection_type = 'event')")
          db.execSQL("DELETE FROM collections WHERE collection_type = 'event'")
          for (cl in clusters.takeLast(20).reversed()) {
            val startMs = cl.first().second
            val endMs = cl.last().second
            val title = fmt.format(java.util.Date(startMs))
            db.execSQL(
                """
                INSERT INTO collections(collection_type, title, start_ms, end_ms, cover_media_id, created_at_ms, updated_at_ms)
                VALUES('event', ?, ?, ?, ?, ?, ?)
                """.trimIndent(),
                arrayOf<Any>(title, startMs, endMs, cl.first().first, now, now)
            )
            var colId = -1L
            db.rawQuery("SELECT last_insert_rowid()", emptyArray()).use { lc ->
              if (lc.moveToFirst()) colId = lc.getLong(0)
            }
            if (colId >= 0L) {
              for ((idx, item) in cl.withIndex()) {
                db.execSQL(
                    "INSERT OR IGNORE INTO collection_items(collection_id, media_id, sort_order) VALUES(?, ?, ?)",
                    arrayOf<Any>(colId, item.first, idx)
                )
              }
            }
          }
          // Feature 2 (Immich-inspired): Generate "On This Day" memories (+/- 3 days across past years).
          db.execSQL("DELETE FROM collection_items WHERE collection_id IN (SELECT id FROM collections WHERE collection_type = 'memory')")
          db.execSQL("DELETE FROM collections WHERE collection_type = 'memory'")
          val calNow = java.util.Calendar.getInstance()
          val curYear = calNow.get(java.util.Calendar.YEAR)
          val curDayOfYear = calNow.get(java.util.Calendar.DAY_OF_YEAR)
          val byPastYear = HashMap<Int, ArrayList<Pair<Long, Long>>>()
          val calItem = java.util.Calendar.getInstance()
          for (r in rows) {
            calItem.timeInMillis = r.second
            val yr = calItem.get(java.util.Calendar.YEAR)
            if (yr >= curYear) continue
            val doy = calItem.get(java.util.Calendar.DAY_OF_YEAR)
            if (kotlin.math.abs(doy - curDayOfYear) <= 3) {
              byPastYear.getOrPut(yr) { ArrayList() }.add(r)
            }
          }
          val dayFmt = SimpleDateFormat("MMM d", Locale.US)
          val todayLabel = dayFmt.format(java.util.Date(now))
          for ((yr, memRows) in byPastYear.entries.sortedByDescending { it.key }) {
            if (memRows.isEmpty()) continue
            val yearsAgo = curYear - yr
            val memTitle = if (yearsAgo == 1) "1 year ago · $todayLabel" else "$yearsAgo years ago · $todayLabel"
            val startMs = memRows.first().second
            val endMs = memRows.last().second
            db.execSQL(
                """
                INSERT INTO collections(collection_type, title, start_ms, end_ms, cover_media_id, created_at_ms, updated_at_ms)
                VALUES('memory', ?, ?, ?, ?, ?, ?)
                """.trimIndent(),
                arrayOf<Any>(memTitle, startMs, endMs, memRows.first().first, now, now)
            )
            var memColId = -1L
            db.rawQuery("SELECT last_insert_rowid()", emptyArray()).use { lc ->
              if (lc.moveToFirst()) memColId = lc.getLong(0)
            }
            if (memColId > 0L) {
              for ((idx, item) in memRows.take(25).withIndex()) {
                db.execSQL(
                    "INSERT OR IGNORE INTO collection_items(collection_id, media_id, sort_order) VALUES(?, ?, ?)",
                    arrayOf<Any>(memColId, item.first, idx)
                )
              }
            }
          }

          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(clusters.size)
      } catch (e: Exception) {
        promise.reject("build_events_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getCollectionsDb(promise: Promise) {
    try {
      val db = GalleryDb.get(reactApplicationContext).readableDatabase
      val arr = Arguments.createArray()
      db.rawQuery(
          """
          SELECT c.id, c.title, c.start_ms, c.end_ms, GROUP_CONCAT(m.mediastore_id)
          FROM collections c
          JOIN collection_items ci ON ci.collection_id = c.id
          JOIN media m ON m.id = ci.media_id
          WHERE c.collection_type IN ('memory', 'event') AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
          GROUP BY c.id
          ORDER BY CASE WHEN c.collection_type = 'memory' THEN 0 ELSE 1 END, c.start_ms DESC
          LIMIT 25
          """.trimIndent(),
          emptyArray()
      ).use { c ->
        while (c.moveToNext()) {
          val obj = Arguments.createMap()
          obj.putDouble("id", c.getLong(0).toDouble())
          obj.putString("title", c.getString(1) ?: "Memory")
          obj.putDouble("startMs", c.getLong(2).toDouble())
          obj.putDouble("endMs", c.getLong(3).toDouble())
          val ids = Arguments.createArray()
          (c.getString(4) ?: "").split(",").forEach { s ->
            s.trim().toLongOrNull()?.let { ids.pushDouble(it.toDouble()) }
          }
          obj.putArray("mediaIds", ids)
          arr.pushMap(obj)
        }
      }
      promise.resolve(arr)
    } catch (e: Exception) {
      promise.reject("get_collections_failed", e.message, e)
    }
  }

  @ReactMethod
  fun extractTextFromMedia(mediastoreId: Double, promise: Promise) {
    ioPool.execute {
      var bmp: Bitmap? = null
      try {
        val msId = mediastoreId.toLong()
        val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, msId)
        reactApplicationContext.contentResolver.openInputStream(uri)?.use { stream ->
          val opts = BitmapFactory.Options().apply { inSampleSize = 2 }
          bmp = BitmapFactory.decodeStream(stream, null, opts)
        }
        val bitmap = bmp
        if (bitmap == null) {
          promise.resolve("")
          return@execute
        }
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        val image = InputImage.fromBitmap(bitmap, 0)
        recognizer.process(image)
            .addOnSuccessListener { visionText ->
              val text = visionText.text.trim()
              if (text.isNotEmpty()) {
                ioPool.execute {
                  try {
                    val db = GalleryDb.get(reactApplicationContext).writableDatabase
                    var mediaId: Long = -1L
                    db.rawQuery(
                        "SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1",
                        arrayOf(msId.toString())
                    ).use { c ->
                      if (c.moveToFirst()) mediaId = c.getLong(0)
                    }
                    if (mediaId >= 0L) {
                      db.beginTransaction()
                      try {
                        db.delete("observations", "media_id = ? AND obs_type = 'ocr_block'", arrayOf(mediaId.toString()))
                        db.execSQL(
                            """
                            INSERT INTO observations(media_id, obs_type, model_id, model_version, label, confidence, payload_json, created_at_ms)
                            VALUES(?, 'ocr_block', 'mlkit_ocr', 'v1', ?, 1.0, NULL, ?)
                            """.trimIndent(),
                            arrayOf<Any>(mediaId, text, System.currentTimeMillis())
                        )
                        db.setTransactionSuccessful()
                      } finally {
                        db.endTransaction()
                      }
                    }
                  } catch (_: Exception) {}
                }
              }
              if (!bitmap.isRecycled) bitmap.recycle()
              promise.resolve(text)
            }
            .addOnFailureListener { e ->
              if (!bitmap.isRecycled) bitmap.recycle()
              promise.reject("ocr_failed", e.message, e)
            }
      } catch (e: Exception) {
        if (bmp != null && !bmp!!.isRecycled) bmp!!.recycle()
        promise.reject("ocr_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun searchOcrDb(query: String, promise: Promise) {
    try {
      val q = query.trim().lowercase(Locale.ROOT)
      if (q.isEmpty()) {
        promise.resolve(Arguments.createArray())
        return
      }
      val db = GalleryDb.get(reactApplicationContext).readableDatabase
      val arr = Arguments.createArray()
      val ftsExpr = buildFtsPrefixQuery(q)
      val (sql, arg) = if (ftsExpr != null) {
        """
        SELECT DISTINCT m.mediastore_id
        FROM observations_fts fts
        JOIN observations o ON o.id = fts.docid
        JOIN media m ON m.id = o.media_id
        WHERE fts.label MATCH ? AND o.obs_type = 'ocr_block' AND m.is_deleted = 0
        LIMIT 200
        """.trimIndent() to ftsExpr
      } else {
        """
        SELECT DISTINCT m.mediastore_id
        FROM observations o
        JOIN media m ON m.id = o.media_id
        WHERE o.obs_type = 'ocr_block' AND m.is_deleted = 0 AND LOWER(o.label) LIKE ?
        LIMIT 200
        """.trimIndent() to "%$q%"
      }
      db.rawQuery(sql, arrayOf(arg)).use { c ->
        while (c.moveToNext()) {
          arr.pushDouble(c.getLong(0).toDouble())
        }
      }
      promise.resolve(arr)
    } catch (e: Exception) {
      promise.reject("search_ocr_failed", e.message, e)
    }
  }

  @ReactMethod
  fun savePetObservationsDb(mediastoreId: Double, detectionsJson: String, promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var mediaId: Long = -1L
        db.rawQuery(
            "SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1",
            arrayOf(mediastoreId.toLong().toString())
        ).use { c ->
          if (c.moveToFirst()) mediaId = c.getLong(0)
        }
        if (mediaId < 0L) {
          promise.resolve(false)
          return@execute
        }
        val arr = JSONArray(detectionsJson)
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
          db.delete("observations", "media_id = ? AND obs_type = 'pet'", arrayOf(mediaId.toString()))
          for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val species = obj.optString("species", "pet")
            val score = obj.optDouble("score", 0.0)
            db.execSQL(
                """
                INSERT INTO observations(media_id, obs_type, model_id, model_version, label, confidence, payload_json, created_at_ms)
                VALUES(?, 'pet', 'pet_det_v1', 'v1', ?, ?, ?, ?)
                """.trimIndent(),
                arrayOf<Any>(mediaId, species, score, obj.toString(), now)
            )
          }
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("save_pets_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getPetsFromDb(promise: Promise) {
    try {
      val db = GalleryDb.get(reactApplicationContext).readableDatabase
      val arr = Arguments.createArray()
      db.rawQuery(
          """
          SELECT o.id, m.mediastore_id, o.label, o.confidence, o.payload_json
          FROM observations o
          JOIN media m ON m.id = o.media_id
          WHERE o.obs_type = 'pet' AND m.is_deleted = 0
          ORDER BY o.confidence DESC
          """.trimIndent(),
          emptyArray()
      ).use { c ->
        while (c.moveToNext()) {
          val item = Arguments.createMap()
          item.putDouble("id", c.getLong(0).toDouble())
          item.putDouble("imageId", c.getLong(1).toDouble())
          item.putString("species", c.getString(2) ?: "pet")
          item.putDouble("score", c.getDouble(3))
          if (!c.isNull(4)) item.putString("payloadJson", c.getString(4))
          arr.pushMap(item)
        }
      }
      promise.resolve(arr)
    } catch (e: Exception) {
      promise.reject("get_pets_failed", e.message, e)
    }
  }

  @ReactMethod
  fun extractVideoFrames(
      id: Double,
      fps: Double,
      maxFrames: Int,
      maxDim: Int,
      promise: Promise
  ) {
    ioPool.execute {
      val retriever = MediaMetadataRetriever()
      try {
        val uri = ContentUris.withAppendedId(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            id.toLong()
        )
        retriever.setDataSource(reactApplicationContext, uri)
        val durStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        val durationMs = durStr?.toLongOrNull() ?: 0L
        if (durationMs <= 0L) {
          promise.resolve(Arguments.createArray())
          return@execute
        }
        val stepMs = (1000.0 / fps.coerceAtLeast(0.1)).toLong().coerceAtLeast(250L)
        val limit = maxFrames.coerceIn(1, 180)
        val out = Arguments.createArray()
        var tMs = 0L
        var count = 0
        while (tMs < durationMs && count < limit) {
          val raw = retriever.getFrameAtTime(tMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
          if (raw != null) {
            var scaled: Bitmap? = null
            try {
              val w = raw.width
              val h = raw.height
              val maxEdge = maxOf(w, h)
              val bmp = if (maxEdge > maxDim && maxDim > 0) {
                val scale = maxDim.toFloat() / maxEdge.toFloat()
                val nw = (w * scale).toInt().coerceAtLeast(1)
                val nh = (h * scale).toInt().coerceAtLeast(1)
                scaled = Bitmap.createScaledBitmap(raw, nw, nh, true)
                scaled
              } else {
                raw
              }
              val bw = bmp.width
              val bh = bmp.height
              val buf = ByteBuffer.allocate(bw * bh * 4)
              bmp.copyPixelsToBuffer(buf)
              val item = Arguments.createMap()
              item.putDouble("timestampMs", tMs.toDouble())
              item.putInt("width", bw)
              item.putInt("height", bh)
              item.putString("rgbaBase64", Base64.encodeToString(buf.array(), Base64.NO_WRAP))
              out.pushMap(item)
              count++
            } finally {
              if (scaled != null && scaled !== raw && !scaled.isRecycled) scaled.recycle()
              if (!raw.isRecycled) raw.recycle()
            }
          }
          tMs += stepMs
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("video_extract_failed", e.message, e)
      } finally {
        try {
          retriever.release()
        } catch (_: Exception) {}
      }
    }
  }

  @ReactMethod
  fun trashMedia(ids: ReadableArray, isTrashed: Boolean, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      promise.resolve(true)
      return
    }
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("no_activity", "No foreground activity for trash request")
      return
    }
    val uris = ArrayList<Uri>()
    for (i in 0 until ids.size()) {
      val id = ids.getDouble(i).toLong()
      uris.add(ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id))
    }
    if (uris.isEmpty()) {
      promise.resolve(true)
      return
    }
    try {
      pendingTrashPromise = promise
      val pi = MediaStore.createTrashRequest(reactApplicationContext.contentResolver, uris, isTrashed)
      activity.startIntentSenderForResult(pi.intentSender, trashReqCode, null, 0, 0, 0)
    } catch (e: Exception) {
      pendingTrashPromise = null
      promise.reject("trash_failed", e.message, e)
    }
  }

  @ReactMethod
  fun readModelText(fileName: String, promise: Promise) {
    ioPool.execute {
      try {
        val safeName = fileName.substringAfterLast('/')
        val text = reactApplicationContext.assets.open("models/$safeName").bufferedReader(Charsets.UTF_8).use { it.readText() }
        promise.resolve(text)
      } catch (e: Exception) {
        promise.reject("read_model_text_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun saveMediaEmbeddingDb(
      mediastoreId: Double,
      modelId: String,
      vectorB64: String,
      promise: Promise
  ) {
    ioPool.execute {
      try {
        val bytes = Base64.decode(vectorB64, Base64.DEFAULT)
        if (bytes.isEmpty() || bytes.size % 4 != 0) {
          promise.resolve(false)
          return@execute
        }
        val dim = bytes.size / 4
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        var mediaId = -1L
        db.rawQuery(
            "SELECT id FROM media WHERE mediastore_id = ? AND is_deleted = 0 LIMIT 1",
            arrayOf(mediastoreId.toLong().toString())
        ).use { c ->
          if (c.moveToFirst()) mediaId = c.getLong(0)
        }
        if (mediaId < 0L) {
          promise.resolve(false)
          return@execute
        }
        db.execSQL(
            """
            INSERT OR REPLACE INTO media_embeddings(media_id, model_id, model_version, dim, vector_blob, updated_at_ms)
            VALUES(?, ?, 'v1', ?, ?, ?)
            """.trimIndent(),
            arrayOf<Any>(mediaId, modelId, dim, bytes, System.currentTimeMillis())
        )
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("save_media_emb_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun searchMediaByEmbeddingDb(
      modelId: String,
      vectorB64: String,
      limit: Double,
      minSimilarity: Double,
      promise: Promise
  ) {
    ioPool.execute {
      try {
        val qBytes = Base64.decode(vectorB64, Base64.DEFAULT)
        if (qBytes.isEmpty() || qBytes.size % 4 != 0) {
          promise.resolve(Arguments.createArray())
          return@execute
        }
        val qDim = qBytes.size / 4
        val qVec = FloatArray(qDim)
        ByteBuffer.wrap(qBytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(qVec)

        val db = GalleryDb.get(reactApplicationContext).readableDatabase
        val matches = ArrayList<Pair<Long, Float>>()
        val minSimF = minSimilarity.toFloat()
        db.rawQuery(
            """
            SELECT m.mediastore_id, me.vector_blob
            FROM media_embeddings me
            JOIN media m ON m.id = me.media_id
            WHERE me.model_id = ? AND me.model_version = 'v1' AND me.dim = ? AND m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
            """.trimIndent(),
            arrayOf(modelId, qDim.toString())
        ).use { c ->
          val rowVec = FloatArray(qDim)
          while (c.moveToNext()) {
            val msId = c.getLong(0)
            val blob = c.getBlob(1)
            if (blob.size != qBytes.size) continue
            ByteBuffer.wrap(blob).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(rowVec)
            var dot = 0f
            for (k in 0 until qDim) dot += qVec[k] * rowVec[k]
            if (dot >= minSimF) {
              matches.add(msId to dot)
            }
          }
        }
        matches.sortByDescending { it.second }
        val maxResults = limit.toInt().coerceIn(1, 500)
        val out = Arguments.createArray()
        for (i in 0 until minOf(maxResults, matches.size)) {
          val item = Arguments.createMap()
          item.putDouble("mediastoreId", matches[i].first.toDouble())
          item.putDouble("score", matches[i].second.toDouble())
          out.pushMap(item)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("search_media_emb_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getMediaWithoutEmbeddingDb(modelId: String, limit: Double, promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).readableDatabase
        val lim = limit.toInt().coerceIn(1, 500)
        val out = Arguments.createArray()
        db.rawQuery(
            """
            SELECT m.mediastore_id
            FROM media m
            LEFT JOIN media_embeddings me ON me.media_id = m.id AND me.model_id = ? AND me.model_version = 'v1'
            WHERE m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0 AND m.media_type = 'image' AND me.media_id IS NULL
            ORDER BY m.date_taken_ms DESC
            LIMIT ?
            """.trimIndent(),
            arrayOf(modelId, lim.toString())
        ).use { c ->
          while (c.moveToNext()) {
            out.pushDouble(c.getLong(0).toDouble())
          }
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("get_unembedded_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun setMediaHiddenDb(mediastoreIds: ReadableArray, hidden: Boolean, promise: Promise) {
    ioPool.execute {
      try {
        val ids = ArrayList<String>(mediastoreIds.size())
        for (i in 0 until mediastoreIds.size()) {
          ids.add(mediastoreIds.getDouble(i).toLong().toString())
        }
        if (ids.isEmpty()) {
          promise.resolve(true)
          return@execute
        }
        val db = GalleryDb.get(reactApplicationContext).writableDatabase
        val placeholders = ids.joinToString(",") { "?" }
        val hiddenVal = if (hidden) "1" else "0"
        val args = arrayOf(hiddenVal) + ids.toTypedArray()
        db.execSQL("UPDATE media SET is_hidden = ? WHERE mediastore_id IN ($placeholders)", args)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("set_hidden_failed", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getHiddenMediaIdsDb(promise: Promise) {
    ioPool.execute {
      try {
        val db = GalleryDb.get(reactApplicationContext).readableDatabase
        val out = Arguments.createArray()
        db.rawQuery(
            "SELECT mediastore_id FROM media WHERE is_deleted = 0 AND COALESCE(is_hidden, 0) = 1 ORDER BY date_taken_ms DESC",
            emptyArray()
        ).use { c ->
          while (c.moveToNext()) {
            out.pushDouble(c.getLong(0).toDouble())
          }
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("get_hidden_failed", e.message, e)
      }
    }
  }
}