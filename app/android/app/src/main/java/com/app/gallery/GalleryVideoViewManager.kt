package com.app.gallery

import android.graphics.Color
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.VideoView
import com.facebook.react.bridge.Arguments
import com.facebook.react.common.MapBuilder
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.RCTEventEmitter

/**
 * Native in-app video player view (`GalleryVideoView`) backed by Android's
 * built-in [VideoView] with explicit aspect-ratio fitting inside React Native's
 * Yoga layout, mute-by-default audio, pause/resume, and `onVideoProgress`.
 */
class GalleryVideoViewManager : SimpleViewManager<FrameLayout>() {

  override fun getName() = "GalleryVideoView"

  private class PlayerState(
      val videoView: VideoView,
      val reactContext: ThemedReactContext,
      val container: FrameLayout,
  ) {
    var mp: MediaPlayer? = null
    var muted: Boolean = true
    var paused: Boolean = false
    var sourceUri: String? = null
    var videoW: Int = 0
    var videoH: Int = 0
    val handler = Handler(Looper.getMainLooper())
    var ticker: Runnable? = null

    fun applyVolume() {
      val vol = if (muted) 0f else 1f
      try {
        mp?.setVolume(vol, vol)
      } catch (_: IllegalStateException) {
      }
    }

    fun fitVideo() {
      val vw = videoW
      val vh = videoH
      val cw = container.width
      val ch = container.height
      if (vw <= 0 || vh <= 0 || cw <= 0 || ch <= 0) return
      val scale = minOf(cw.toFloat() / vw.toFloat(), ch.toFloat() / vh.toFloat())
      val fitW = (vw * scale).toInt().coerceAtLeast(1)
      val fitH = (vh * scale).toInt().coerceAtLeast(1)
      val left = (cw - fitW) / 2
      val top = (ch - fitH) / 2
      val lp = videoView.layoutParams as? FrameLayout.LayoutParams
      if (lp == null || lp.width != fitW || lp.height != fitH) {
        videoView.layoutParams = FrameLayout.LayoutParams(fitW, fitH, Gravity.CENTER)
      }
      videoView.measure(
          View.MeasureSpec.makeMeasureSpec(fitW, View.MeasureSpec.EXACTLY),
          View.MeasureSpec.makeMeasureSpec(fitH, View.MeasureSpec.EXACTLY),
      )
      videoView.layout(left, top, left + fitW, top + fitH)
    }

    fun emitProgress() {
      val dur = try { videoView.duration.coerceAtLeast(0) } catch (_: Exception) { 0 }
      val pos = try { videoView.currentPosition.coerceAtLeast(0) } catch (_: Exception) { 0 }
      val playing = try { videoView.isPlaying } catch (_: Exception) { false }
      val event = Arguments.createMap().apply {
        putInt("currentMs", pos)
        putInt("durationMs", dur)
        putBoolean("isPlaying", playing)
      }
      reactContext
          .getJSModule(RCTEventEmitter::class.java)
          .receiveEvent(container.id, "onVideoProgress", event)
    }

    fun startTicker() {
      stopTicker()
      val r = object : Runnable {
        override fun run() {
          emitProgress()
          if (!paused) {
            handler.postDelayed(this, 250)
          }
        }
      }
      ticker = r
      handler.postDelayed(r, 250)
    }

    fun stopTicker() {
      ticker?.let { handler.removeCallbacks(it) }
      ticker = null
    }
  }

  override fun getExportedCustomDirectEventTypeConstants(): MutableMap<String, Any> {
    return MapBuilder.of(
        "onVideoProgress",
        MapBuilder.of("registrationName", "onVideoProgress")
    )
  }

  override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
    val container = FrameLayout(reactContext).apply {
      setBackgroundColor(Color.BLACK)
    }
    val videoView = VideoView(reactContext).apply {
      layoutParams = FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT,
          ViewGroup.LayoutParams.WRAP_CONTENT,
          Gravity.CENTER
      )
    }
    val state = PlayerState(videoView, reactContext, container)
    container.tag = state

    container.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
      state.fitVideo()
    }

    videoView.setOnPreparedListener { mp ->
      state.mp = mp
      mp.isLooping = true
      state.applyVolume()

      var vw = mp.videoWidth
      var vh = mp.videoHeight
      // Verify orientation metadata in case MediaPlayer reports unrotated codec dimensions.
      state.sourceUri?.let { uriStr ->
        try {
          val mmr = MediaMetadataRetriever()
          mmr.setDataSource(reactContext, Uri.parse(uriStr))
          val rw = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull()
          val rh = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull()
          val rot = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
          mmr.release()
          if (rw != null && rh != null && rw > 0 && rh > 0) {
            val swap = rot == 90 || rot == 270
            vw = if (swap) rh else rw
            vh = if (swap) rw else rh
          }
        } catch (_: Exception) {
        }
      }
      state.videoW = vw
      state.videoH = vh
      state.fitVideo()

      mp.setOnVideoSizeChangedListener { _, w, h ->
        if (w > 0 && h > 0 && state.videoW <= 0) {
          state.videoW = w
          state.videoH = h
          state.fitVideo()
        }
      }

      if (state.paused) {
        videoView.pause()
      } else {
        videoView.start()
        state.startTicker()
      }
      state.emitProgress()
    }

    container.addView(videoView)
    return container
  }

  @ReactProp(name = "sourceUri")
  fun setSourceUri(container: FrameLayout, sourceUri: String?) {
    val state = container.tag as? PlayerState ?: return
    if (sourceUri.isNullOrEmpty()) {
      state.stopTicker()
      state.videoView.stopPlayback()
      state.sourceUri = null
      state.mp = null
      state.videoW = 0
      state.videoH = 0
      return
    }
    if (state.sourceUri == sourceUri) return
    state.sourceUri = sourceUri
    state.mp = null
    state.videoW = 0
    state.videoH = 0
    state.videoView.setVideoURI(Uri.parse(sourceUri))
  }

  @ReactProp(name = "muted", defaultBoolean = true)
  fun setMuted(container: FrameLayout, muted: Boolean) {
    val state = container.tag as? PlayerState ?: return
    state.muted = muted
    state.applyVolume()
  }

  @ReactProp(name = "paused", defaultBoolean = false)
  fun setPaused(container: FrameLayout, paused: Boolean) {
    val state = container.tag as? PlayerState ?: return
    if (state.paused == paused) return
    state.paused = paused
    if (paused) {
      if (state.videoView.isPlaying) state.videoView.pause()
      state.stopTicker()
    } else {
      state.videoView.start()
      state.startTicker()
    }
    state.emitProgress()
  }

  override fun onDropViewInstance(view: FrameLayout) {
    val state = view.tag as? PlayerState
    state?.stopTicker()
    state?.mp = null
    state?.videoView?.stopPlayback()
    super.onDropViewInstance(view)
  }
}
