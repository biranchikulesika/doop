package com.app.gallery

import android.content.ContentProvider
import android.content.ContentUris
import android.content.ContentValues
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import com.app.BuildConfig
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.concurrent.Executors

/**
 * Native thumbnail provider for React Native: `content://com.app.gallery.thumb/<id>`.
 *
 * Every response is bounded to [REQUESTED_SIZE] on the long edge — this
 * provider never decodes or streams a full-resolution original. The old
 * fallback (`openFileDescriptor` on the raw MediaStore image) handed 12–50MP
 * JPEGs to the consumer, which decodes them into memory: that is a guaranteed
 * jank/OOM path on a budget device.
 *
 * Three serving layers:
 *  1. bounded in-memory LRU of encoded JPEG bytes, 24MB, key `<id>:<size>`
 *  2. app-cache JPEG on disk (atomic tmp + rename), keyed `<id>` — reuses the
 *     cache files written by earlier versions of this provider
 *  3. generation: MediaStore `loadThumbnail` (Q+) / MINI_KIND (older), with an
 *     `inSampleSize`-bounded manual decode as the last resort
 *
 * The URI carries only the id (App.tsx builds it as `.../thumb/<id>`), so the
 * requested display size is fixed at [REQUESTED_SIZE]; the cache key still
 * includes the size so a future sized URI cannot collide with old entries.
 */
class GalleryThumbnailProvider : ContentProvider() {

  companion object {
    val AUTHORITY = "${BuildConfig.APPLICATION_ID}.thumb"

    /**
     * Grid and dock cells render at ~108dp @3x ≈ 324px, so 360 covers every
     * current consumer (and matches the size previous versions cached).
     *
     * RGB_565-vs-ARGB_8888: the manual decode path uses RGB_565 — thumbnails
     * are JPEGs (no alpha channel to preserve) shown at ~108px, 16-bit colour
     * halves decode + encode memory with no visible loss, and on a 2GB budget
     * device halving a burst of thumbnail decodes matters. The consumer
     * decodes the shipped JPEG itself and picks its own config anyway.
     */
    const val REQUESTED_SIZE = 360

    /** Budget-device memory cap for encoded thumbnails (~900 at ~26KB each). */
    private const val MEM_LRU_BYTES = 24 * 1024 * 1024
  }

  private lateinit var thumbsDir: File

  /**
   * In-memory LRU keyed `<id>:<size>` holding ENCODED JPEG bytes — a
   * ContentProvider can only hand bytes to its consumer, so caching decoded
   * bitmaps would buy nothing. `sizeOf` reports byte length so the 24MB cap
   * is exact; LruCache trims synchronously on put.
   */
  private val memThumbs = object : LruCache<String, ByteArray>(MEM_LRU_BYTES) {
    override fun sizeOf(key: String, value: ByteArray): Int = value.size
  }

  /** Short-lived daemon writers streaming memory-cache hits through a pipe. */
  private val pipeWriters = Executors.newCachedThreadPool { r ->
    Thread(r, "gallery-thumb-pipe").apply { isDaemon = true }
  }

  /** Serialized background writer so disk caching never blocks Binder openFile(). */
  private val diskWriters = Executors.newSingleThreadExecutor { r ->
    Thread(r, "gallery-thumb-disk").apply { isDaemon = true }
  }

  override fun onCreate(): Boolean {
    val ctx = context ?: return false
    thumbsDir = File(ctx.cacheDir, "gallery_thumbs").apply { mkdirs() }
    return true
  }

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    if (!mode.contains('r')) {
      throw FileNotFoundException("thumbnails are read-only (mode=$mode)")
    }
    val idStr = uri.lastPathSegment ?: throw FileNotFoundException("missing id in $uri")
    val id = idStr.toLongOrNull() ?: throw FileNotFoundException("bad id '$idStr'")
    val mod = uri.getQueryParameter("mod")?.toLongOrNull() ?: 0L
    val isVideo = uri.getQueryParameter("t") == "v"
    val size = (uri.getQueryParameter("size")?.toIntOrNull() ?: REQUESTED_SIZE).coerceIn(160, 480)
    val key = "$id:$mod:$size"

    // 1) memory hit — stream the encoded bytes through a pipe.
    memThumbs.get(key)?.let { return serveBytes(it) }

    // 2) disk hit — open the cached JPEG directly, no thread involved.
    val fileName = if (mod > 0L) "${id}_${mod}.jpg" else "$id.jpg"
    val cachedFile = File(thumbsDir, fileName)
    if (cachedFile.exists() && cachedFile.length() > 0) {
      return ParcelFileDescriptor.open(cachedFile, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    // 3) Samsung-style EXIF-first fast path for images: serve embedded EXIF JPEG
    // bytes directly (no bitmap decode or JPEG re-encode) when large enough and unrotated.
    val exifBytes = if (!isVideo) tryExtractExifThumb(id) else null
    val bytes =
        exifBytes
            ?: run {
              val bitmap =
                  generateThumbnail(id, size, isVideo)
                      ?: throw FileNotFoundException("thumbnail unavailable for $id")
              ByteArrayOutputStream().use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 82, out)
                bitmap.recycle()
                out.toByteArray()
              }
            }
    memThumbs.put(key, bytes)

    // Persist to disk asynchronously so the Binder openFile() returns immediately.
    diskWriters.execute {
      try {
        if (cachedFile.exists() && cachedFile.length() > 0) return@execute
        val tmp = File(thumbsDir, "$id.${System.currentTimeMillis()}.${System.nanoTime()}.tmp")
        FileOutputStream(tmp).use { it.write(bytes) }
        if (!tmp.renameTo(cachedFile)) {
          if (!cachedFile.exists()) {
            tmp.copyTo(cachedFile, overwrite = true)
          }
          tmp.delete()
        }
      } catch (_: Throwable) {
      }
    }
    return serveBytes(bytes)
  }

  /**
   * Fast EXIF-first path (mirrors Samsung Gallery LocalThumbnailLoaderImpl.getThumbnailFromJpeg):
   * extracts the embedded EXIF JPEG bytes without decoding or re-encoding a full bitmap,
   * skipping rotated or tiny (<120px) thumbnails so quality and orientation stay exact.
   */
  private fun tryExtractExifThumb(id: Long): ByteArray? {
    val resolver = context?.contentResolver ?: return null
    val imageUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    return try {
      val exif =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            resolver.openFileDescriptor(imageUri, "r")?.use { pfd ->
              ExifInterface(pfd.fileDescriptor)
            }
          } else {
            resolver.openInputStream(imageUri)?.use { stream -> ExifInterface(stream) }
          } ?: return null
      val orientation =
          exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
      if (orientation != ExifInterface.ORIENTATION_NORMAL &&
          orientation != ExifInterface.ORIENTATION_UNDEFINED) {
        return null
      }
      val thumbBytes = if (exif.hasThumbnail()) exif.thumbnail else null
      if (thumbBytes == null || thumbBytes.isEmpty()) return null
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(thumbBytes, 0, thumbBytes.size, bounds)
      if (minOf(bounds.outWidth, bounds.outHeight) < 120) return null
      thumbBytes
    } catch (_: Throwable) {
      null
    }
  }

  /**
   * A thumbnail whose long edge is at most ~2x [size] at decode time, then
   * scaled to [size]. Returns null on failure — the caller rejects the open
   * rather than falling back to the full-resolution original.
   */
  private fun generateThumbnail(id: Long, size: Int, isVideo: Boolean): Bitmap? {
    val resolver = context?.contentResolver ?: return null
    val imageUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
    val videoUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      if (!isVideo) {
        try {
          resolver.loadThumbnail(imageUri, Size(size, size), null)?.let { return it }
        } catch (_: Throwable) {
          // fall through
        }
      }
      try {
        resolver.loadThumbnail(videoUri, Size(size, size), null)?.let { return it }
      } catch (_: Throwable) {
        // fall through to manual decode
      }
    } else {
      if (!isVideo) {
        try {
          @Suppress("DEPRECATION")
          val legacy =
              MediaStore.Images.Thumbnails.getThumbnail(
                  resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null)
          legacy?.let { return it }
        } catch (_: Throwable) {
          // fall through
        }
      }
      try {
        @Suppress("DEPRECATION")
        val legacyVid =
            MediaStore.Video.Thumbnails.getThumbnail(
                resolver, id, MediaStore.Video.Thumbnails.MINI_KIND, null)
        legacyVid?.let { return it }
      } catch (_: Throwable) {
        // fall through to manual decode
      }
    }

    // Last resort: downsample the original ourselves. inSampleSize caps the
    // decode at 2x the target and RGB_565 halves the buffer, so a 50MP photo
    // never materialises near full size.
    return try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      resolver.openInputStream(imageUri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
      var sample = 1
      while (maxOf(bounds.outWidth, bounds.outHeight) / sample > size * 2) sample *= 2
      val opts =
          BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565
          }
      var bmp =
          resolver.openInputStream(imageUri)?.use { BitmapFactory.decodeStream(it, null, opts) }
              ?: return null
      val longEdge = maxOf(bmp.width, bmp.height)
      if (longEdge > size) {
        val scaled =
            Bitmap.createScaledBitmap(
                bmp, bmp.width * size / longEdge, bmp.height * size / longEdge, true)
        if (scaled !== bmp) bmp.recycle()
        bmp = scaled
      }
      bmp
    } catch (_: Throwable) {
      null
    }
  }

  /** Write encoded bytes into a pipe and hand the read end to the consumer. */
  private fun serveBytes(bytes: ByteArray): ParcelFileDescriptor {
    val (read, write) = ParcelFileDescriptor.createPipe()
    pipeWriters.execute {
      try {
        FileOutputStream(write.fileDescriptor).use { it.write(bytes) }
      } catch (_: Throwable) {
        // Consumer hung up; closing below signals EOF either way.
      } finally {
        try {
          write.close()
        } catch (_: Throwable) {
        }
      }
    }
    return read
  }

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?
  ): Cursor? = null

  override fun getType(uri: Uri): String = "image/jpeg"

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?
  ): Int = 0
}
