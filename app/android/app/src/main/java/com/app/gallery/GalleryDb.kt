package com.app.gallery

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStreamReader
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Local-first SQLite intelligence store (`gallery_intel.db`) using WAL mode.
 *
 * Owns:
 *  - Media catalogue & metadata (`media`, `media_metadata`, `media_assets`)
 *  - AI model registry & persistent job queue (`model_registry`, `analysis_jobs`)
 *  - Face detections, Float32 BLOB embeddings, persons, prototypes, verdicts
 *  - Future extensibility spine (`observations`, `collections`, `collection_items`)
 */
class GalleryDb(private val context: Context) :
    SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

  companion object {
    const val DB_NAME = "gallery_intel.db"
    const val DB_VERSION = 1

    const val DET_MODEL_ID = "det_500m"
    const val DET_MODEL_VER = "v1"
    const val REC_MODEL_ID = "w600k_mbf"
    const val REC_MODEL_VER = "v1"
    const val EMBEDDING_DIM = 512

    @Volatile private var instance: GalleryDb? = null

    fun get(ctx: Context): GalleryDb {
      return instance ?: synchronized(this) {
        instance ?: GalleryDb(ctx.applicationContext).also { instance = it }
      }
    }
  }

  override fun onConfigure(db: SQLiteDatabase) {
    super.onConfigure(db)
    db.enableWriteAheadLogging()
    db.setForeignKeyConstraintsEnabled(true)
  }

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS app_meta (
          key   TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS media (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          volume_name     TEXT NOT NULL DEFAULT 'external_primary',
          mediastore_id   INTEGER NOT NULL,
          media_type      TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
          content_uri     TEXT NOT NULL,
          bucket_name     TEXT,
          width           INTEGER NOT NULL DEFAULT 0,
          height          INTEGER NOT NULL DEFAULT 0,
          duration_ms     INTEGER NOT NULL DEFAULT 0,
          date_taken_ms   INTEGER NOT NULL DEFAULT 0,
          date_modified_s INTEGER NOT NULL DEFAULT 0,
          file_size       INTEGER NOT NULL DEFAULT 0,
          is_deleted      INTEGER NOT NULL DEFAULT 0,
          last_seen_gen   INTEGER NOT NULL DEFAULT 0,
          UNIQUE(volume_name, media_type, mediastore_id)
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_timeline ON media(is_deleted, date_taken_ms DESC, id DESC)")
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_bucket ON media(is_deleted, bucket_name, date_taken_ms DESC)")
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_ms_id ON media(mediastore_id, media_type)")

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS media_metadata (
          media_id        INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
          device_model    TEXT,
          lens_info       TEXT,
          iso             INTEGER,
          exposure_time   TEXT,
          f_number        REAL,
          focal_length    REAL,
          latitude        REAL,
          longitude       REAL,
          location_label  TEXT,
          relative_path   TEXT,
          updated_at_ms   INTEGER NOT NULL
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS media_assets (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          media_id        INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          asset_type      TEXT NOT NULL CHECK (asset_type IN ('thumb_360', 'face_crop_240')),
          cache_key       TEXT NOT NULL,
          file_path       TEXT NOT NULL,
          byte_size       INTEGER NOT NULL DEFAULT 0,
          source_mod_s    INTEGER NOT NULL DEFAULT 0,
          last_access_ms  INTEGER NOT NULL,
          UNIQUE(media_id, asset_type, cache_key)
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS model_registry (
          model_id      TEXT NOT NULL,
          version       TEXT NOT NULL,
          task          TEXT NOT NULL,
          input_spec    TEXT,
          embedding_dim INTEGER,
          created_at_ms INTEGER NOT NULL,
          PRIMARY KEY (model_id, version)
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS analysis_jobs (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          media_id        INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          task            TEXT NOT NULL,
          model_id        TEXT NOT NULL,
          model_version   TEXT NOT NULL,
          priority        INTEGER NOT NULL DEFAULT 50,
          status          TEXT NOT NULL CHECK (status IN ('pending','running','done','failed','cancelled')),
          attempts        INTEGER NOT NULL DEFAULT 0,
          next_retry_ms   INTEGER NOT NULL DEFAULT 0,
          last_error      TEXT,
          depends_on_task TEXT,
          updated_at_ms   INTEGER NOT NULL,
          UNIQUE(media_id, task, model_id, model_version)
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_jobs_ready ON analysis_jobs(status, priority, next_retry_ms, id)")

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS faces (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          media_id      INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          face_index    INTEGER NOT NULL,
          bbox_x1       REAL NOT NULL,
          bbox_y1       REAL NOT NULL,
          bbox_x2       REAL NOT NULL,
          bbox_y2       REAL NOT NULL,
          landmarks_json TEXT NOT NULL,
          det_score     REAL NOT NULL,
          quality_score REAL NOT NULL DEFAULT 1.0,
          det_model_id  TEXT NOT NULL,
          det_version   TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          UNIQUE(media_id, face_index, det_model_id, det_version)
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_faces_media ON faces(media_id)")

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS face_embeddings (
          face_id       INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
          model_id      TEXT NOT NULL,
          model_version TEXT NOT NULL,
          dim           INTEGER NOT NULL,
          dtype         TEXT NOT NULL DEFAULT 'float32',
          is_normalized INTEGER NOT NULL DEFAULT 1,
          vector_blob   BLOB NOT NULL,
          PRIMARY KEY (face_id, model_id, model_version)
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS persons (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          stable_uid    TEXT NOT NULL UNIQUE,
          name          TEXT,
          cover_face_id INTEGER REFERENCES faces(id) ON DELETE SET NULL,
          is_favorite   INTEGER NOT NULL DEFAULT 0,
          is_hidden     INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          updated_at_ms INTEGER NOT NULL
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS person_faces (
          face_id        INTEGER PRIMARY KEY REFERENCES faces(id) ON DELETE CASCADE,
          person_id      INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
          assignment_src TEXT NOT NULL CHECK (assignment_src IN ('auto','manual_merge','manual_assign','prototype_match')),
          confidence     REAL NOT NULL DEFAULT 1.0,
          is_locked      INTEGER NOT NULL DEFAULT 0,
          updated_at_ms  INTEGER NOT NULL
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_person_faces_person ON person_faces(person_id)")

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS person_prototypes (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          person_id     INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
          face_id       INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
          model_id      TEXT NOT NULL,
          model_version TEXT NOT NULL,
          vector_blob   BLOB NOT NULL,
          weight        REAL NOT NULL DEFAULT 1.0,
          UNIQUE(person_id, face_id, model_id, model_version)
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS person_verdicts (
          person_a_uid  TEXT NOT NULL,
          person_b_uid  TEXT NOT NULL,
          verdict       TEXT NOT NULL CHECK (verdict IN ('same','different','unsure')),
          updated_at_ms INTEGER NOT NULL,
          PRIMARY KEY (person_a_uid, person_b_uid)
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS observations (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          media_id        INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          subject_face_id INTEGER REFERENCES faces(id) ON DELETE CASCADE,
          obs_type        TEXT NOT NULL,
          label           TEXT,
          confidence      REAL,
          payload_json    TEXT,
          model_id        TEXT NOT NULL,
          model_version   TEXT NOT NULL,
          created_at_ms   INTEGER NOT NULL
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_obs_media_type ON observations(media_id, obs_type)")
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_obs_label ON observations(obs_type, label)")

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS collections (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          collection_type TEXT NOT NULL CHECK (collection_type IN ('album','event','memory')),
          title           TEXT NOT NULL,
          cover_media_id  INTEGER REFERENCES media(id) ON DELETE SET NULL,
          start_ms        INTEGER,
          end_ms          INTEGER,
          created_at_ms   INTEGER NOT NULL
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS collection_items (
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          media_id      INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          sort_order    INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (collection_id, media_id)
        )
        """.trimIndent())

    seedModels(db)
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    // Future schema migrations go here.
  }

  private fun seedModels(db: SQLiteDatabase) {
    val now = System.currentTimeMillis()
    db.execSQL(
        "INSERT OR IGNORE INTO model_registry(model_id, version, task, input_spec, embedding_dim, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
        arrayOf(DET_MODEL_ID, DET_MODEL_VER, "face_detect", "{\"size\":640}", null, now))
    db.execSQL(
        "INSERT OR IGNORE INTO model_registry(model_id, version, task, input_spec, embedding_dim, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)",
        arrayOf(REC_MODEL_ID, REC_MODEL_VER, "face_embed", "{\"size\":112}", EMBEDDING_DIM, now))
  }

  fun getMeta(key: String): String? {
    readableDatabase.rawQuery("SELECT value FROM app_meta WHERE key = ?", arrayOf(key)).use { c ->
      return if (c.moveToFirst()) c.getString(0) else null
    }
  }

  fun setMeta(db: SQLiteDatabase, key: String, value: String) {
    db.execSQL("INSERT OR REPLACE INTO app_meta(key, value) VALUES (?, ?)", arrayOf(key, value))
  }

  fun floatArrayToBlob(arr: FloatArray): ByteArray {
    val buf = ByteBuffer.allocate(arr.size * 4).order(ByteOrder.LITTLE_ENDIAN)
    for (v in arr) buf.putFloat(v)
    return buf.array()
  }

  fun blobToFloatArray(blob: ByteArray): FloatArray {
    val count = blob.size / 4
    val out = FloatArray(count)
    ByteBuffer.wrap(blob).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(out)
    return out
  }

  fun computeFaceQuality(x1: Float, y1: Float, x2: Float, y2: Float, detScore: Float): Float {
    val w = (x2 - x1).coerceAtLeast(0f)
    val h = (y2 - y1).coerceAtLeast(0f)
    val minEdge = min(w, h)
    // Faces smaller than 24px in 640px space or low detector confidence get reduced quality.
    val sizeFactor = (minEdge / 48f).coerceIn(0f, 1f)
    val scoreFactor = ((detScore - 0.5f) / 0.4f).coerceIn(0f, 1f)
    return (0.5f * sizeFactor + 0.5f * scoreFactor).coerceIn(0f, 1f)
  }

  /* -------------------------------------------------------------------------- */
  /* Phase 1: MediaStore Incremental Sync & Paged Queries                       */
  /* -------------------------------------------------------------------------- */

  data class MediaSyncResult(
      val totalActive: Int,
      val inserted: Int,
      val updated: Int,
      val deleted: Int,
  )

  fun syncMediaStore(resolver: ContentResolver): MediaSyncResult {
    val db = writableDatabase
    val gen = (getMeta("sync_gen")?.toLongOrNull() ?: 0L) + 1L
    val now = System.currentTimeMillis()
    var inserted = 0
    var updated = 0

    // Load existing map keyed by "$volume:$mediaType:$mediastoreId" -> (rowId, modS, fileSize, isDeleted)
    val existing = HashMap<String, LongArray>(8192)
    db.rawQuery(
        "SELECT id, volume_name, media_type, mediastore_id, date_modified_s, file_size, is_deleted FROM media",
        null).use { c ->
      while (c.moveToNext()) {
        val key = "${c.getString(1)}:${c.getString(2)}:${c.getLong(3)}"
        existing[key] = longArrayOf(c.getLong(0), c.getLong(4), c.getLong(5), c.getLong(6))
      }
    }

    val insertMediaStmt =
        db.compileStatement(
            """
            INSERT INTO media(volume_name, mediastore_id, media_type, content_uri, bucket_name,
                              width, height, duration_ms, date_taken_ms, date_modified_s,
                              file_size, is_deleted, last_seen_gen)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """.trimIndent())
    val updateMediaStmt =
        db.compileStatement(
            """
            UPDATE media SET content_uri=?, bucket_name=?, width=?, height=?, duration_ms=?,
                             date_taken_ms=?, date_modified_s=?, file_size=?, is_deleted=0,
                             last_seen_gen=?
            WHERE id=?
            """.trimIndent())
    val touchGenStmt = db.compileStatement("UPDATE media SET last_seen_gen=?, is_deleted=0 WHERE id=?")
    val enqueueJobStmt =
        db.compileStatement(
            """
            INSERT OR IGNORE INTO analysis_jobs(media_id, task, model_id, model_version, priority,
                                              status, attempts, next_retry_ms, last_error,
                                              depends_on_task, updated_at_ms)
            VALUES (?, 'face_detect', ?, ?, 30, 'pending', 0, 0, NULL, NULL, ?)
            """.trimIndent())

    db.beginTransaction()
    try {
      fun scanCollection(uri: Uri, mediaType: String) {
        val hasVolume = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        val proj = ArrayList<String>().apply {
          add(MediaStore.MediaColumns._ID)
          add(MediaStore.MediaColumns.WIDTH)
          add(MediaStore.MediaColumns.HEIGHT)
          add(MediaStore.MediaColumns.DATE_TAKEN)
          add(MediaStore.MediaColumns.DATE_MODIFIED)
          add(MediaStore.MediaColumns.SIZE)
          add(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
          if (mediaType == "video") add(MediaStore.Video.Media.DURATION)
          if (hasVolume) add(MediaStore.MediaColumns.VOLUME_NAME)
        }.toTypedArray()

        try {
          resolver.query(uri, proj, null, null, null)?.use { c ->
            val idCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            val wCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.WIDTH)
            val hCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.HEIGHT)
            val dCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_TAKEN)
            val mCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
            val sCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            val bCol = c.getColumnIndexOrThrow(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
            val durCol = if (mediaType == "video") c.getColumnIndex(MediaStore.Video.Media.DURATION) else -1
            val volCol = if (hasVolume) c.getColumnIndex(MediaStore.MediaColumns.VOLUME_NAME) else -1

            while (c.moveToNext()) {
              val msId = c.getLong(idCol)
              val w = if (!c.isNull(wCol)) c.getInt(wCol) else 0
              val h = if (!c.isNull(hCol)) c.getInt(hCol) else 0
              val rawDate = if (!c.isNull(dCol)) c.getLong(dCol) else 0L
              val modS = if (!c.isNull(mCol)) c.getLong(mCol) else 0L
              val dateTaken = if (rawDate > 0L) rawDate else (modS * 1000L)
              val fileSize = if (!c.isNull(sCol)) c.getLong(sCol) else 0L
              val bucket = if (!c.isNull(bCol)) c.getString(bCol) else null
              val dur = if (durCol >= 0 && !c.isNull(durCol)) c.getLong(durCol) else 0L
              val vol = if (volCol >= 0 && !c.isNull(volCol)) c.getString(volCol) else "external_primary"
              val contentUri = ContentUris.withAppendedId(uri, msId).toString()
              val key = "$vol:$mediaType:$msId"
              val prev = existing[key]

              if (prev == null) {
                insertMediaStmt.clearBindings()
                insertMediaStmt.bindString(1, vol)
                insertMediaStmt.bindLong(2, msId)
                insertMediaStmt.bindString(3, mediaType)
                insertMediaStmt.bindString(4, contentUri)
                if (bucket != null) insertMediaStmt.bindString(5, bucket) else insertMediaStmt.bindNull(5)
                insertMediaStmt.bindLong(6, w.toLong())
                insertMediaStmt.bindLong(7, h.toLong())
                insertMediaStmt.bindLong(8, dur)
                insertMediaStmt.bindLong(9, dateTaken)
                insertMediaStmt.bindLong(10, modS)
                insertMediaStmt.bindLong(11, fileSize)
                insertMediaStmt.bindLong(12, gen)
                val rowId = insertMediaStmt.executeInsert()
                inserted++
                if (mediaType == "image" && rowId > 0) {
                  enqueueJobStmt.clearBindings()
                  enqueueJobStmt.bindLong(1, rowId)
                  enqueueJobStmt.bindString(2, DET_MODEL_ID)
                  enqueueJobStmt.bindString(3, DET_MODEL_VER)
                  enqueueJobStmt.bindLong(4, now)
                  enqueueJobStmt.executeInsert()
                }
              } else {
                val rowId = prev[0]
                val prevMod = prev[1]
                val prevSize = prev[2]
                val prevDel = prev[3]
                if (prevMod != modS || prevSize != fileSize || prevDel != 0L) {
                  updateMediaStmt.clearBindings()
                  updateMediaStmt.bindString(1, contentUri)
                  if (bucket != null) updateMediaStmt.bindString(2, bucket) else updateMediaStmt.bindNull(2)
                  updateMediaStmt.bindLong(3, w.toLong())
                  updateMediaStmt.bindLong(4, h.toLong())
                  updateMediaStmt.bindLong(5, dur)
                  updateMediaStmt.bindLong(6, dateTaken)
                  updateMediaStmt.bindLong(7, modS)
                  updateMediaStmt.bindLong(8, fileSize)
                  updateMediaStmt.bindLong(9, gen)
                  updateMediaStmt.bindLong(10, rowId)
                  updateMediaStmt.executeUpdateDelete()
                  updated++
                  if (mediaType == "image" && (prevMod != modS || prevSize != fileSize)) {
                    // File was replaced/edited in place: re-queue detection.
                    db.execSQL("DELETE FROM faces WHERE media_id = ?", arrayOf(rowId))
                    db.execSQL(
                        "INSERT OR REPLACE INTO analysis_jobs(media_id, task, model_id, model_version, priority, status, attempts, next_retry_ms, last_error, depends_on_task, updated_at_ms) VALUES (?, 'face_detect', ?, ?, 30, 'pending', 0, 0, NULL, NULL, ?)",
                        arrayOf(rowId, DET_MODEL_ID, DET_MODEL_VER, now))
                  }
                } else {
                  touchGenStmt.clearBindings()
                  touchGenStmt.bindLong(1, gen)
                  touchGenStmt.bindLong(2, rowId)
                  touchGenStmt.executeUpdateDelete()
                }
              }
            }
          }
        } catch (_: SecurityException) {
        }
      }

      scanCollection(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image")
      scanCollection(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "video")

      // Soft-delete rows not seen in this MediaStore generation.
      val delStmt = db.compileStatement("UPDATE media SET is_deleted = 1 WHERE is_deleted = 0 AND last_seen_gen < ?")
      delStmt.bindLong(1, gen)
      val deleted = delStmt.executeUpdateDelete()

      setMeta(db, "sync_gen", gen.toString())
      db.setTransactionSuccessful()

      var active = 0
      db.rawQuery("SELECT COUNT(*) FROM media WHERE is_deleted = 0", null).use { c ->
        if (c.moveToFirst()) active = c.getInt(0)
      }
      return MediaSyncResult(active, inserted, updated, deleted)
    } finally {
      db.endTransaction()
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Phase 2: Safe Legacy JSON -> SQLite Streaming Migration                    */
  /* -------------------------------------------------------------------------- */

  data class MigrationResult(
      val status: String,
      val imagesImported: Int,
      val facesImported: Int,
      val personsImported: Int,
      val verdictsImported: Int,
  )

  fun migrateLegacyIndex(filesDir: File): MigrationResult {
    if (getMeta("migration_status") == "verified") {
      return MigrationResult("already_verified", 0, 0, 0, 0)
    }
    val jsonFile = File(filesDir, "face_index.json")
    if (!jsonFile.exists() || jsonFile.length() == 0L) {
      val db = writableDatabase
      db.beginTransaction()
      try {
        setMeta(db, "migration_status", "verified")
        db.setTransactionSuccessful()
      } finally {
        db.endTransaction()
      }
      return MigrationResult("no_legacy_file", 0, 0, 0, 0)
    }

    // 1. Create backups before touching SQLite.
    val bakFile = File(filesDir, "face_index.json.bak")
    if (!bakFile.exists()) {
      jsonFile.copyTo(bakFile, overwrite = true)
    }
    val favsFile = File(filesDir, "favorites.json")
    val favsMap = HashMap<String, Boolean>()
    if (favsFile.exists()) {
      try {
        val obj = JSONObject(favsFile.readText())
        val keys = obj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          if (obj.optBoolean(k, false)) favsMap[k] = true
        }
      } catch (_: Throwable) {
      }
    }

    // Parse legacy JSON via streaming JsonReader to avoid huge intermediate Maps.
    val labels = HashMap<String, String>()
    val verdicts = HashMap<String, String>()
    val clusters = ArrayList<IntArray>()
    val db = writableDatabase
    val now = System.currentTimeMillis()
    var imgCount = 0
    var faceCount = 0
    var personCount = 0
    var verdictCount = 0

    // Keep track of ordered face IDs (SQLite faces.id) to map legacy `clusters` indices.
    val orderedFaceIds = ArrayList<Long>(2048)
    val orderedFaceAnchors = ArrayList<String>(2048)
    val seenFaceIds = HashSet<Long>(2048)

    db.beginTransaction()
    try {
      val insertMedia =
          db.compileStatement(
              """
              INSERT OR IGNORE INTO media(volume_name, mediastore_id, media_type, content_uri,
                                          bucket_name, date_taken_ms, is_deleted, last_seen_gen)
              VALUES ('external_primary', ?, 'image', ?, ?, ?, 0, 0)
              """.trimIndent())
      val insertJobDone =
          db.compileStatement(
              """
              INSERT OR REPLACE INTO analysis_jobs(media_id, task, model_id, model_version, priority,
                                                   status, attempts, next_retry_ms, last_error,
                                                   depends_on_task, updated_at_ms)
              VALUES (?, 'face_detect', ?, ?, 30, 'done', 0, 0, NULL, NULL, ?)
              """.trimIndent())
      val insertFace =
          db.compileStatement(
              """
              INSERT OR IGNORE INTO faces(media_id, face_index, bbox_x1, bbox_y1, bbox_x2, bbox_y2,
                                           landmarks_json, det_score, quality_score, det_model_id,
                                           det_version, created_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, '[]', 0.9, ?, ?, ?, ?)
              """.trimIndent())
      val insertEmb =
          db.compileStatement(
              """
              INSERT OR REPLACE INTO face_embeddings(face_id, model_id, model_version, dim, dtype,
                                                     is_normalized, vector_blob)
              VALUES (?, ?, ?, ?, 'float32', 1, ?)
              """.trimIndent())

      JsonReader(InputStreamReader(FileInputStream(jsonFile), Charsets.UTF_8)).use { reader ->
        reader.beginObject()
        while (reader.hasNext()) {
          when (reader.nextName()) {
            "images" -> {
              reader.beginArray()
              while (reader.hasNext()) {
                var msId = -1L
                var uri = ""
                var dateTaken = 0L
                var location: String? = null
                val imgFaces = ArrayList<Triple<Int, FloatArray, FloatArray>>() // idx, bbox[4], emb[512]

                reader.beginObject()
                while (reader.hasNext()) {
                  when (reader.nextName()) {
                    "id" -> msId = reader.nextLong()
                    "uri" -> uri = reader.nextString()
                    "dateTaken" -> dateTaken = if (reader.peek() == JsonToken.NULL) { reader.nextNull(); 0L } else reader.nextLong()
                    "location" -> location = if (reader.peek() == JsonToken.NULL) { reader.nextNull(); null } else reader.nextString()
                    "faces" -> {
                      reader.beginArray()
                      while (reader.hasNext()) {
                        var fi = 0
                        val bbox = FloatArray(4)
                        val embList = ArrayList<Float>(EMBEDDING_DIM)
                        reader.beginObject()
                        while (reader.hasNext()) {
                          when (reader.nextName()) {
                            "i" -> fi = reader.nextInt()
                            "bbox" -> {
                              reader.beginArray()
                              var bi = 0
                              while (reader.hasNext()) {
                                val v = reader.nextDouble().toFloat()
                                if (bi < 4) bbox[bi++] = v
                              }
                              reader.endArray()
                            }
                            "embedding" -> {
                              reader.beginArray()
                              while (reader.hasNext()) {
                                embList.add(reader.nextDouble().toFloat())
                              }
                              reader.endArray()
                            }
                            else -> reader.skipValue()
                          }
                        }
                        reader.endObject()
                        if (embList.isNotEmpty()) {
                          imgFaces.add(Triple(fi, bbox, embList.toFloatArray()))
                        }
                      }
                      reader.endArray()
                    }
                    else -> reader.skipValue()
                  }
                }
                reader.endObject()

                if (msId >= 0L) {
                  insertMedia.clearBindings()
                  insertMedia.bindLong(1, msId)
                  insertMedia.bindString(2, uri)
                  if (location != null) insertMedia.bindString(3, location) else insertMedia.bindNull(3)
                  insertMedia.bindLong(4, dateTaken)
                  insertMedia.executeInsert()

                  var mediaRowId = -1L
                  db.rawQuery(
                      "SELECT id FROM media WHERE volume_name='external_primary' AND media_type='image' AND mediastore_id=?",
                      arrayOf(msId.toString())).use { c ->
                    if (c.moveToFirst()) mediaRowId = c.getLong(0)
                  }
                  if (mediaRowId > 0L) {
                    imgCount++
                    insertJobDone.clearBindings()
                    insertJobDone.bindLong(1, mediaRowId)
                    insertJobDone.bindString(2, DET_MODEL_ID)
                    insertJobDone.bindString(3, DET_MODEL_VER)
                    insertJobDone.bindLong(4, now)
                    insertJobDone.executeInsert()

                    for ((fi, bbox, emb) in imgFaces) {
                      val q = computeFaceQuality(bbox[0], bbox[1], bbox[2], bbox[3], 0.9f)
                      insertFace.clearBindings()
                      insertFace.bindLong(1, mediaRowId)
                      insertFace.bindLong(2, fi.toLong())
                      insertFace.bindDouble(3, bbox[0].toDouble())
                      insertFace.bindDouble(4, bbox[1].toDouble())
                      insertFace.bindDouble(5, bbox[2].toDouble())
                      insertFace.bindDouble(6, bbox[3].toDouble())
                      insertFace.bindDouble(7, q.toDouble())
                      insertFace.bindString(8, DET_MODEL_ID)
                      insertFace.bindString(9, DET_MODEL_VER)
                      insertFace.bindLong(10, now)
                      insertFace.executeInsert()
                      var faceId = -1L
                      db.rawQuery(
                          "SELECT id FROM faces WHERE media_id=? AND face_index=? AND det_model_id=? AND det_version=?",
                          arrayOf(mediaRowId.toString(), fi.toString(), DET_MODEL_ID, DET_MODEL_VER)).use { fc ->
                        if (fc.moveToFirst()) faceId = fc.getLong(0)
                      }
                      if (faceId > 0L) {
                        if (seenFaceIds.add(faceId)) faceCount++
                        orderedFaceIds.add(faceId)
                        orderedFaceAnchors.add("$msId:$fi")
                        insertEmb.clearBindings()
                        insertEmb.bindLong(1, faceId)
                        insertEmb.bindString(2, REC_MODEL_ID)
                        insertEmb.bindString(3, REC_MODEL_VER)
                        insertEmb.bindLong(4, emb.size.toLong())
                        insertEmb.bindBlob(5, floatArrayToBlob(emb))
                        insertEmb.executeInsert()
                      }
                    }
                  }
                }
              }
              reader.endArray()
            }
            "labels" -> {
              reader.beginObject()
              while (reader.hasNext()) {
                val k = reader.nextName()
                val v = if (reader.peek() == JsonToken.NULL) { reader.nextNull(); "" } else reader.nextString()
                if (v.isNotBlank()) labels[k] = v
              }
              reader.endObject()
            }
            "verdicts" -> {
              reader.beginObject()
              while (reader.hasNext()) {
                val k = reader.nextName()
                val v = reader.nextString()
                verdicts[k] = v
              }
              reader.endObject()
            }
            "clusters" -> {
              reader.beginArray()
              while (reader.hasNext()) {
                reader.beginArray()
                val grp = ArrayList<Int>()
                while (reader.hasNext()) grp.add(reader.nextInt())
                reader.endArray()
                if (grp.isNotEmpty()) clusters.add(grp.toIntArray())
              }
              reader.endArray()
            }
            else -> reader.skipValue()
          }
        }
        reader.endObject()
      }

      // Reconstruct persons from legacy clusters (if valid) or singleton faces.
      val insertPerson =
          db.compileStatement(
              "INSERT OR IGNORE INTO persons(stable_uid, name, cover_face_id, is_favorite, is_hidden, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, 0, ?, ?)")
      val insertPersonFace =
          db.compileStatement(
              "INSERT OR REPLACE INTO person_faces(face_id, person_id, assignment_src, confidence, is_locked, updated_at_ms) VALUES (?, ?, 'auto', 1.0, 0, ?)")

      val assigned = BooleanArray(orderedFaceIds.size)
      for (c in clusters) {
        var valid = true
        for (idx in c) {
          if (idx < 0 || idx >= orderedFaceIds.size || assigned[idx]) {
            valid = false
            break
          }
        }
        if (!valid || c.isEmpty()) continue
        var anchorIdx = c[0]
        var pName: String? = null
        var isFav = 0
        for (idx in c) {
          assigned[idx] = true
          val anc = orderedFaceAnchors[idx]
          if (pName == null && labels[anc] != null) pName = labels[anc]
          if (favsMap[anc] == true) isFav = 1
        }
        val uid = orderedFaceAnchors[anchorIdx]
        if (favsMap[uid] == true) isFav = 1
        insertPerson.clearBindings()
        insertPerson.bindString(1, uid)
        if (pName != null) insertPerson.bindString(2, pName) else insertPerson.bindNull(2)
        insertPerson.bindLong(3, orderedFaceIds[anchorIdx])
        insertPerson.bindLong(4, isFav.toLong())
        insertPerson.bindLong(5, now)
        insertPerson.bindLong(6, now)
        insertPerson.executeInsert()
        var pid = -1L
        db.rawQuery("SELECT id FROM persons WHERE stable_uid=?", arrayOf(uid)).use { pc ->
          if (pc.moveToFirst()) pid = pc.getLong(0)
        }
        if (pid > 0L) {
          personCount++
          for (idx in c) {
            insertPersonFace.clearBindings()
            insertPersonFace.bindLong(1, orderedFaceIds[idx])
            insertPersonFace.bindLong(2, pid)
            insertPersonFace.bindLong(3, now)
            insertPersonFace.executeInsert()
          }
        }
      }

      // Import verdicts
      val insertVerdict =
          db.compileStatement(
              "INSERT OR REPLACE INTO person_verdicts(person_a_uid, person_b_uid, verdict, updated_at_ms) VALUES (?, ?, ?, ?)")
      for ((k, v) in verdicts) {
        val parts = k.split("|")
        if (parts.size == 2) {
          val a = if (parts[0] < parts[1]) parts[0] else parts[1]
          val b = if (parts[0] < parts[1]) parts[1] else parts[0]
          insertVerdict.clearBindings()
          insertVerdict.bindString(1, a)
          insertVerdict.bindString(2, b)
          insertVerdict.bindString(3, v)
          insertVerdict.bindLong(4, now)
          insertVerdict.executeInsert()
          verdictCount++
        }
      }

      // Verify counts
      var dbFaces = 0
      db.rawQuery("SELECT COUNT(*) FROM faces", null).use { c -> if (c.moveToFirst()) dbFaces = c.getInt(0) }
      var dbEmbs = 0
      db.rawQuery("SELECT COUNT(*) FROM face_embeddings", null).use { c -> if (c.moveToFirst()) dbEmbs = c.getInt(0) }
      if (dbFaces < faceCount || dbEmbs < faceCount) {
        throw IllegalStateException("Migration count mismatch: expected $faceCount, got faces=$dbFaces embs=$dbEmbs")
      }

      setMeta(db, "migration_status", "verified")
      db.setTransactionSuccessful()
    } catch (e: Exception) {
      throw e
    } finally {
      db.endTransaction()
    }
    // Remove legacy JSON files after verified SQLite migration.
    try { jsonFile.delete() } catch (_: Throwable) {}
    try { bakFile.delete() } catch (_: Throwable) {}
    return MigrationResult("migrated", imgCount, faceCount, personCount, verdictCount)
  }

  /* -------------------------------------------------------------------------- */
  /* Phase 3: Native Constraint-Respecting Clustering & People Queries          */
  /* -------------------------------------------------------------------------- */

  fun clusterFromDb(threshold: Double): Int {
    val db = writableDatabase
    val now = System.currentTimeMillis()

    data class FaceRow(
        val faceId: Long,
        val msId: Long,
        val faceIndex: Int,
        val area: Float,
        val quality: Float,
        val emb: FloatArray,
        val existingPersonUid: String?,
        val isLocked: Boolean,
    )

    val rows = ArrayList<FaceRow>(2048)
    db.rawQuery(
        """
        SELECT f.id, m.mediastore_id, f.face_index,
               (f.bbox_x2 - f.bbox_x1) * (f.bbox_y2 - f.bbox_y1) AS area,
               f.quality_score, e.vector_blob, p.stable_uid, COALESCE(pf.is_locked, 0)
        FROM faces f
        JOIN media m ON m.id = f.media_id
        JOIN face_embeddings e ON e.face_id = f.id AND e.model_id = ? AND e.model_version = ?
        LEFT JOIN person_faces pf ON pf.face_id = f.id
        LEFT JOIN persons p ON p.id = pf.person_id
        WHERE m.is_deleted = 0
        ORDER BY m.id ASC, f.face_index ASC
        """.trimIndent(),
        arrayOf(REC_MODEL_ID, REC_MODEL_VER)).use { c ->
      while (c.moveToNext()) {
        rows.add(
            FaceRow(
                faceId = c.getLong(0),
                msId = c.getLong(1),
                faceIndex = c.getInt(2),
                area = c.getFloat(3),
                quality = c.getFloat(4),
                emb = blobToFloatArray(c.getBlob(5)),
                existingPersonUid = if (!c.isNull(6)) c.getString(6) else null,
                isLocked = c.getInt(7) == 1,
            ))
      }
    }

    val n = rows.size
    if (n == 0) return 0

    // Load verdicts into lookup sets
    val samePairs = HashSet<String>()
    val diffPairs = HashSet<String>()
    db.rawQuery("SELECT person_a_uid, person_b_uid, verdict FROM person_verdicts", null).use { c ->
      while (c.moveToNext()) {
        val a = c.getString(0)
        val b = c.getString(1)
        val k = if (a < b) "$a|$b" else "$b|$a"
        when (c.getString(2)) {
          "same" -> samePairs.add(k)
          "different" -> diffPairs.add(k)
        }
      }
    }

    // Preserve existing person metadata (name, is_favorite, is_hidden) by stable_uid
    val personMeta = HashMap<String, Triple<String?, Int, Int>>()
    db.rawQuery("SELECT stable_uid, name, is_favorite, is_hidden FROM persons", null).use { c ->
      while (c.moveToNext()) {
        personMeta[c.getString(0)] = Triple(
            if (!c.isNull(1)) c.getString(1) else null,
            c.getInt(2),
            c.getInt(3),
        )
      }
    }

    // Quality gate: only faces with quality >= 0.25 participate in average-linkage seeding;
    // low-quality faces attach only to high-confidence nearest cluster afterwards.
    val highIdx = ArrayList<Int>(n)
    val lowIdx = ArrayList<Int>()
    for (i in 0 until n) {
      if (rows[i].quality >= 0.25f || rows[i].isLocked) highIdx.add(i)
      else lowIdx.add(i)
    }

    val hn = highIdx.size
    val clusters = ArrayList<ArrayList<Int>>()
    if (hn == 1) {
      clusters.add(arrayListOf(highIdx[0]))
    } else if (hn > 1) {
      val halfSizeLong = hn.toLong() * (hn - 1) / 2
      if (halfSizeLong <= Int.MAX_VALUE) {
        val rowStart = IntArray(hn)
        var acc = 0
        for (i in 0 until hn) {
          rowStart[i] = acc
          acc += hn - 1 - i
        }
        val dist = FloatArray(halfSizeLong.toInt())
        for (i in 0 until hn) {
          val ri = rows[highIdx[i]]
          val base = rowStart[i]
          for (j in i + 1 until hn) {
            val rj = rows[highIdx[j]]
            var d: Float? = null
            if (ri.existingPersonUid != null && rj.existingPersonUid != null) {
              if (ri.existingPersonUid == rj.existingPersonUid && (ri.isLocked || rj.isLocked)) {
                d = 0f
              } else {
                val pk = if (ri.existingPersonUid < rj.existingPersonUid) "${ri.existingPersonUid}|${rj.existingPersonUid}" else "${rj.existingPersonUid}|${ri.existingPersonUid}"
                if (samePairs.contains(pk)) d = 0f
                else if (diffPairs.contains(pk)) d = Float.POSITIVE_INFINITY
              }
            }
            if (d == null) {
              var dot = 0f
              val ei = ri.emb
              val ej = rj.emb
              val len = min(ei.size, ej.size)
              for (k in 0 until len) dot += ei[k] * ej[k]
              d = 1f - dot
            }
            dist[base + (j - i - 1)] = d
          }
        }

        fun getD(i: Int, j: Int): Float =
            if (i < j) dist[rowStart[i] + (j - i - 1)] else dist[rowStart[j] + (i - j - 1)]

        fun setD(i: Int, j: Int, v: Float) {
          if (i < j) dist[rowStart[i] + (j - i - 1)] = v
          else dist[rowStart[j] + (i - j - 1)] = v
        }

        val alive = IntArray(hn) { it }
        var aliveCount = hn
        val members = Array(hn) { i -> ArrayList<Int>(1).apply { add(highIdx[i]) } }
        val size = IntArray(hn) { 1 }
        val nearest = IntArray(hn)
        val nearestDist = FloatArray(hn)

        for (i in 0 until hn) {
          var bestD = Float.POSITIVE_INFINITY
          var bestJ = -1
          for (j in 0 until hn) {
            if (i == j) continue
            val d = getD(i, j)
            if (d < bestD) { bestD = d; bestJ = j }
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
            if (nearestDist[u] < best) { best = nearestDist[u]; bi = u; bj = nearest[u] }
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
            val da = getD(a, other)
            val dbv = getD(b, other)
            val updated = if (da.isInfinite() || dbv.isInfinite()) Float.POSITIVE_INFINITY else (sa * da + sb * dbv) / totalF
            setD(a, other, updated)
          }
          members[a].addAll(members[b])
          size[a] = totalSize

          var bIdx = -1
          for (k in 0 until aliveCount) {
            if (alive[k] == b) { bIdx = k; break }
          }
          alive[bIdx] = alive[aliveCount - 1]
          aliveCount--

          var bestAD = Float.POSITIVE_INFINITY
          var bestAJ = -1
          for (k in 0 until aliveCount) {
            val other = alive[k]
            if (other == a) continue
            val d = getD(a, other)
            if (d < bestAD) { bestAD = d; bestAJ = other }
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
                val d = getD(other, cand)
                if (d < bestOD) { bestOD = d; bestOJ = cand }
              }
              nearest[other] = bestOJ
              nearestDist[other] = bestOD
            } else {
              val d = getD(other, a)
              if (d < nearestDist[other]) { nearestDist[other] = d; nearest[other] = a }
            }
          }
        }
        for (k in 0 until aliveCount) {
          clusters.add(members[alive[k]])
        }
      }
    }

    // Attach low-quality faces only if strongly confident (<= 0.52) to an existing cluster.
    for (li in lowIdx) {
      val lr = rows[li]
      var bestC = -1
      var bestD = 0.52f
      for (ci in clusters.indices) {
        val cMembers = clusters[ci]
        var sum = 0f
        for (mi in cMembers) {
          var dot = 0f
          val em = rows[mi].emb
          val len = min(lr.emb.size, em.size)
          for (k in 0 until len) dot += lr.emb[k] * em[k]
          sum += (1f - dot)
        }
        val avg = sum / cMembers.size
        if (avg < bestD) { bestD = avg; bestC = ci }
      }
      if (bestC >= 0) clusters[bestC].add(li)
    }

    clusters.sortWith { p, q ->
      val cmp = q.size.compareTo(p.size)
      if (cmp != 0) cmp else p[0].compareTo(q[0])
    }

    // Write back to persons, person_faces, person_prototypes transactionally.
    db.beginTransaction()
    try {
      db.execSQL("DELETE FROM person_prototypes")
      db.execSQL("DELETE FROM person_faces WHERE is_locked = 0")
      db.execSQL("DELETE FROM persons WHERE id NOT IN (SELECT DISTINCT person_id FROM person_faces)")

      val insertPerson =
          db.compileStatement(
              "INSERT OR REPLACE INTO persons(stable_uid, name, cover_face_id, is_favorite, is_hidden, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)")
      val insertPF =
          db.compileStatement(
              "INSERT OR REPLACE INTO person_faces(face_id, person_id, assignment_src, confidence, is_locked, updated_at_ms) VALUES (?, ?, ?, 1.0, ?, ?)")
      val insertProto =
          db.compileStatement(
              "INSERT OR IGNORE INTO person_prototypes(person_id, face_id, model_id, model_version, vector_blob, weight) VALUES (?, ?, ?, ?, ?, 1.0)")

      for (c in clusters) {
        // Anchor on largest face; preserve existing person_uid/name/favorite if any member already had one.
        var anchorIdx = c[0]
        var preservedUid: String? = null
        var preservedName: String? = null
        var preservedFav = 0
        var preservedHidden = 0
        for (mi in c) {
          val r = rows[mi]
          if (r.area > rows[anchorIdx].area) anchorIdx = mi
          val uid = r.existingPersonUid
          if (uid != null && personMeta[uid] != null) {
            val meta = personMeta[uid]!!
            if (preservedUid == null || (preservedName == null && meta.first != null)) {
              preservedUid = uid
              preservedName = meta.first
              preservedFav = meta.second
              preservedHidden = meta.third
            }
          }
        }
        val anchor = rows[anchorIdx]
        val finalUid = preservedUid ?: "${anchor.msId}:${anchor.faceIndex}"

        var personId = -1L
        db.rawQuery("SELECT id FROM persons WHERE stable_uid = ?", arrayOf(finalUid)).use { cur ->
          if (cur.moveToFirst()) personId = cur.getLong(0)
        }
        if (personId < 0L) {
          insertPerson.clearBindings()
          insertPerson.bindString(1, finalUid)
          if (preservedName != null) insertPerson.bindString(2, preservedName) else insertPerson.bindNull(2)
          insertPerson.bindLong(3, anchor.faceId)
          insertPerson.bindLong(4, preservedFav.toLong())
          insertPerson.bindLong(5, preservedHidden.toLong())
          insertPerson.bindLong(6, now)
          insertPerson.bindLong(7, now)
          personId = insertPerson.executeInsert()
        } else {
          db.execSQL("UPDATE persons SET cover_face_id = ?, updated_at_ms = ? WHERE id = ?", arrayOf(anchor.faceId, now, personId))
        }

        for (mi in c) {
          val r = rows[mi]
          insertPF.clearBindings()
          insertPF.bindLong(1, r.faceId)
          insertPF.bindLong(2, personId)
          insertPF.bindString(3, if (r.isLocked) "manual_assign" else "auto")
          insertPF.bindLong(4, if (r.isLocked) 1L else 0L)
          insertPF.bindLong(5, now)
          insertPF.executeInsert()
        }

        // Store up to 5 highest-quality prototypes per person.
        val topProtos = c.sortedByDescending { rows[it].quality * 1000f + rows[it].area }.take(5)
        for (pi in topProtos) {
          val pr = rows[pi]
          insertProto.clearBindings()
          insertProto.bindLong(1, personId)
          insertProto.bindLong(2, pr.faceId)
          insertProto.bindString(3, REC_MODEL_ID)
          insertProto.bindString(4, REC_MODEL_VER)
          insertProto.bindBlob(5, floatArrayToBlob(pr.emb))
          insertProto.executeInsert()
        }
      }
      db.setTransactionSuccessful()
      return clusters.size
    } finally {
      db.endTransaction()
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Phase 4: Persistent Job Queue Helpers                                      */
  /* -------------------------------------------------------------------------- */

  fun resetStuckRunningJobs() {
    writableDatabase.execSQL(
        "UPDATE analysis_jobs SET status = 'pending' WHERE status = 'running'")
  }

  fun failJobWithBackoff(mediaMsId: Long, task: String, errorMsg: String) {
    val db = writableDatabase
    val now = System.currentTimeMillis()
    db.rawQuery(
        """
        SELECT j.id, j.attempts FROM analysis_jobs j
        JOIN media m ON m.id = j.media_id
        WHERE m.mediastore_id = ? AND m.media_type = 'image' AND j.task = ?
        """.trimIndent(),
        arrayOf(mediaMsId.toString(), task)).use { c ->
      if (c.moveToFirst()) {
        val jobId = c.getLong(0)
        val attempts = c.getInt(1) + 1
        val nextStatus = if (attempts >= 3) "failed" else "pending"
        val backoffMs = when (attempts) {
          1 -> 60_000L
          2 -> 600_000L
          else -> 3_600_000L
        }
        db.execSQL(
            "UPDATE analysis_jobs SET status=?, attempts=?, next_retry_ms=?, last_error=?, updated_at_ms=? WHERE id=?",
            arrayOf(nextStatus, attempts, now + backoffMs, errorMsg.take(240), now, jobId))
      }
    }
  }
}
