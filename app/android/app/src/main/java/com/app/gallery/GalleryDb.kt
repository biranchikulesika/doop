package com.app.gallery

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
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

  override fun onOpen(db: SQLiteDatabase) {
    super.onOpen(db)
    db.rawQuery("PRAGMA synchronous = NORMAL", null).use {}
    db.rawQuery("PRAGMA cache_size = -8000", null).use {}
    db.rawQuery("PRAGMA temp_store = MEMORY", null).use {}
    ensureObservationsFts(db)
    ensureMediaEmbeddingsTable(db)
    ensureMergeHistoryTable(db)
    ensureMediaHiddenColumn(db)
  }

  private fun ensureMediaHiddenColumn(db: SQLiteDatabase) {
    var hasCol = false
    db.rawQuery("PRAGMA table_info(media)", null).use { c ->
      while (c.moveToNext()) {
        if (c.getString(1) == "is_hidden") {
          hasCol = true
          break
        }
      }
    }
    if (!hasCol) {
      db.execSQL("ALTER TABLE media ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0")
    }
  }

  private fun ensureMergeHistoryTable(db: SQLiteDatabase) {
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS person_merge_history (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          target_uid    TEXT NOT NULL,
          source_uid    TEXT NOT NULL,
          source_name   TEXT,
          face_ids_json TEXT NOT NULL,
          merged_at_ms  INTEGER NOT NULL
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_merge_history_target ON person_merge_history(target_uid, merged_at_ms DESC)")
  }

  private fun ensureMediaEmbeddingsTable(db: SQLiteDatabase) {
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS media_embeddings (
          media_id      INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          model_id      TEXT NOT NULL,
          model_version TEXT NOT NULL,
          dim           INTEGER NOT NULL,
          vector_blob   BLOB NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          PRIMARY KEY (media_id, model_id, model_version)
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_emb_model ON media_embeddings(model_id, model_version)")
  }

  private fun ensureObservationsFts(db: SQLiteDatabase) {
    var existed = false
    db.rawQuery(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='observations_fts' LIMIT 1",
        null
    ).use { c -> existed = c.moveToFirst() }

    db.execSQL(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS observations_fts USING fts4(
          content="observations",
          obs_type,
          label,
          tokenize=unicode61
        )
        """.trimIndent())
    db.execSQL(
        """
        CREATE TRIGGER IF NOT EXISTS observations_ai AFTER INSERT ON observations BEGIN
          INSERT INTO observations_fts(docid, obs_type, label) VALUES (new.id, new.obs_type, new.label);
        END
        """.trimIndent())
    db.execSQL(
        """
        CREATE TRIGGER IF NOT EXISTS observations_ad AFTER DELETE ON observations BEGIN
          DELETE FROM observations_fts WHERE docid = old.id;
        END
        """.trimIndent())
    db.execSQL(
        """
        CREATE TRIGGER IF NOT EXISTS observations_au AFTER UPDATE ON observations BEGIN
          DELETE FROM observations_fts WHERE docid = old.id;
          INSERT INTO observations_fts(docid, obs_type, label) VALUES (new.id, new.obs_type, new.label);
        END
        """.trimIndent())

    if (!existed) {
      db.execSQL("INSERT INTO observations_fts(observations_fts) VALUES('rebuild')")
    }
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
          is_hidden       INTEGER NOT NULL DEFAULT 0,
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
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_metadata_loc ON media_metadata(location_label)")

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
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_jobs_media_task ON analysis_jobs(media_id, task)")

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
          entity_type   TEXT NOT NULL DEFAULT 'person',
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
    ensureObservationsFts(db)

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
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_col_items_col ON collection_items(collection_id, sort_order)")
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_collections_type_time ON collections(collection_type, start_ms DESC)")

    // Smart tags for scenes, objects, animals, events, and user-defined labels.
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS media_tags (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          media_id      INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          source        TEXT NOT NULL,
          category      TEXT NOT NULL,
          label         TEXT NOT NULL,
          score         REAL NOT NULL DEFAULT 1.0,
          created_at_ms INTEGER NOT NULL,
          UNIQUE(media_id, source, category, label)
        )
        """.trimIndent())
    db.execSQL("CREATE INDEX IF NOT EXISTS idx_media_tags_lookup ON media_tags(category, label, media_id)")

    // Auto-generated Events, Trips, and Highlights albums.
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS auto_albums (
          id             INTEGER PRIMARY KEY AUTOINCREMENT,
          kind           TEXT NOT NULL,
          title          TEXT NOT NULL,
          cover_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
          start_ms       INTEGER,
          end_ms         INTEGER,
          is_hidden      INTEGER NOT NULL DEFAULT 0,
          created_at_ms  INTEGER NOT NULL,
          updated_at_ms  INTEGER NOT NULL
        )
        """.trimIndent())

    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS auto_album_media (
          album_id   INTEGER NOT NULL REFERENCES auto_albums(id) ON DELETE CASCADE,
          media_id   INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (album_id, media_id)
        )
        """.trimIndent())

    // Clean Up recommendations (blurry, duplicate, old screenshots).
    db.execSQL(
        """
        CREATE TABLE IF NOT EXISTS cleanup_candidates (
          media_id      INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
          reason        TEXT NOT NULL,
          score         REAL NOT NULL DEFAULT 0.0,
          dismissed     INTEGER NOT NULL DEFAULT 0,
          created_at_ms INTEGER NOT NULL,
          PRIMARY KEY (media_id, reason)
        )
        """.trimIndent())

    ensureMediaEmbeddingsTable(db)
    ensureMergeHistoryTable(db)
    seedModels(db)
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    // Dev-only: no schema migrations. Wipe app data when DB_VERSION changes.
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
                if ((mediaType == "image" || mediaType == "video") && rowId > 0) {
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
                  if ((mediaType == "image" || mediaType == "video") && (prevMod != modS || prevSize != fileSize)) {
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

      // Ensure any previously synced videos also have a queued face_detect job.
      db.execSQL(
          """
          INSERT OR IGNORE INTO analysis_jobs(media_id, task, model_id, model_version, priority,
                                            status, attempts, next_retry_ms, last_error,
                                            depends_on_task, updated_at_ms)
          SELECT id, 'face_detect', ?, ?, 40, 'pending', 0, 0, NULL, NULL, ?
          FROM media
          WHERE media_type = 'video' AND is_deleted = 0
          """.trimIndent(),
          arrayOf(DET_MODEL_ID, DET_MODEL_VER, now))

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
        WHERE m.is_deleted = 0 AND COALESCE(m.is_hidden, 0) = 0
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

    // P0 (Immich-inspired): Incremental prototype matching + bounded leader clustering.
    // 1. Load existing person prototypes so already-known people don't force an O(n^2) re-cluster.
    data class ProtoEntry(val personUid: String, val emb: FloatArray)
    val protosByPerson = HashMap<String, ArrayList<ProtoEntry>>()
    db.rawQuery(
        """
        SELECT p.stable_uid, pp.vector_blob
        FROM person_prototypes pp
        JOIN persons p ON p.id = pp.person_id
        WHERE pp.model_id = ? AND pp.model_version = ?
        """.trimIndent(),
        arrayOf(REC_MODEL_ID, REC_MODEL_VER)).use { c ->
      while (c.moveToNext()) {
        val uid = c.getString(0)
        val vec = blobToFloatArray(c.getBlob(1))
        protosByPerson.getOrPut(uid) { ArrayList(5) }.add(ProtoEntry(uid, vec))
      }
    }

    val threshF = threshold.toFloat()
    val assignedToPerson = HashMap<String, ArrayList<Int>>()
    val unassignedHigh = ArrayList<Int>(hn)

    if (protosByPerson.isNotEmpty() && hn > 256) {
      // Incremental path: attach high-quality faces to existing person prototypes in O(N * P).
      for (idx in highIdx) {
        val r = rows[idx]
        if (r.isLocked && r.existingPersonUid != null) {
          assignedToPerson.getOrPut(r.existingPersonUid) { ArrayList() }.add(idx)
          continue
        }
        var bestUid: String? = null
        var bestDist = threshF
        for ((uid, protos) in protosByPerson) {
          if (r.existingPersonUid != null && r.existingPersonUid != uid) {
            val pk = if (r.existingPersonUid < uid) "${r.existingPersonUid}|$uid" else "$uid|${r.existingPersonUid}"
            if (diffPairs.contains(pk)) continue
          }
          var minProtoDist = Float.POSITIVE_INFINITY
          for (p in protos) {
            var dot = 0f
            val len = min(r.emb.size, p.emb.size)
            for (k in 0 until len) dot += r.emb[k] * p.emb[k]
            val d = 1f - dot
            if (d < minProtoDist) minProtoDist = d
          }
          if (minProtoDist <= bestDist) {
            bestDist = minProtoDist
            bestUid = uid
          }
        }
        if (bestUid != null) {
          assignedToPerson.getOrPut(bestUid) { ArrayList() }.add(idx)
        } else {
          unassignedHigh.add(idx)
        }
      }
      for (list in assignedToPerson.values) {
        clusters.add(list)
      }
    } else {
      unassignedHigh.addAll(highIdx)
    }

    val un = unassignedHigh.size
    if (un == 1) {
      clusters.add(arrayListOf(unassignedHigh[0]))
    } else if (un > 1500) {
      // Large-gallery safety path: O(n * k) centroid-leader clustering avoids O(n^2) matrix OOM.
      val centroids = ArrayList<FloatArray>()
      val leaderMembers = ArrayList<ArrayList<Int>>()
      for (idx in unassignedHigh) {
        val r = rows[idx]
        var bestC = -1
        var bestD = threshF
        for (ci in centroids.indices) {
          val cEmb = centroids[ci]
          var dot = 0f
          val len = min(r.emb.size, cEmb.size)
          for (k in 0 until len) dot += r.emb[k] * cEmb[k]
          val d = 1f - dot
          if (d <= bestD) {
            bestD = d
            bestC = ci
          }
        }
        if (bestC >= 0) {
          val list = leaderMembers[bestC]
          val prevN = list.size.toFloat()
          list.add(idx)
          val cEmb = centroids[bestC]
          var normSq = 0f
          val len = min(r.emb.size, cEmb.size)
          for (k in 0 until len) {
            val v = (cEmb[k] * prevN + r.emb[k]) / (prevN + 1f)
            cEmb[k] = v
            normSq += v * v
          }
          val invNorm = if (normSq > 1e-12f) 1f / sqrt(normSq) else 1f
          for (k in 0 until len) cEmb[k] *= invNorm
        } else {
          centroids.add(r.emb.copyOf())
          leaderMembers.add(arrayListOf(idx))
        }
      }
      clusters.addAll(leaderMembers)
    } else if (un > 1) {
      val halfSizeLong = un.toLong() * (un - 1) / 2
      if (halfSizeLong <= Int.MAX_VALUE) {
        val rowStart = IntArray(un)
        var acc = 0
        for (i in 0 until un) {
          rowStart[i] = acc
          acc += un - 1 - i
        }
        val dist = FloatArray(halfSizeLong.toInt())
        for (i in 0 until un) {
          val ri = rows[unassignedHigh[i]]
          val base = rowStart[i]
          for (j in i + 1 until un) {
            val rj = rows[unassignedHigh[j]]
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

        val alive = IntArray(un) { it }
        var aliveCount = un
        val members = Array(un) { i -> ArrayList<Int>(1).apply { add(unassignedHigh[i]) } }
        val size = IntArray(un) { 1 }
        val nearest = IntArray(un)
        val nearestDist = FloatArray(un)

        for (i in 0 until un) {
          var bestD = Float.POSITIVE_INFINITY
          var bestJ = -1
          for (j in 0 until un) {
            if (i == j) continue
            val d = getD(i, j)
            if (d < bestD) { bestD = d; bestJ = j }
          }
          nearest[i] = bestJ
          nearestDist[i] = bestD
        }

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
        WHERE m.mediastore_id = ? AND m.media_type IN ('image', 'video') AND m.is_deleted = 0 AND j.task = ?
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
