package com.app.gallery

import android.graphics.Color
import android.net.Uri
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.MediaController
import android.widget.VideoView
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * Native in-app video player view (`GalleryVideoView`) backed by Android's
 * built-in [VideoView] + [MediaController].
 */
class GalleryVideoViewManager : SimpleViewManager<FrameLayout>() {

  override fun getName() = "GalleryVideoView"

  override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
    val container = FrameLayout(reactContext).apply {
      setBackgroundColor(Color.BLACK)
    }
    val videoView = VideoView(reactContext).apply {
      layoutParams = FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
          Gravity.CENTER
      )
      setZOrderMediaOverlay(true)
    }
    val controller = MediaController(reactContext)
    controller.setAnchorView(container)
    videoView.setMediaController(controller)
    videoView.setOnPreparedListener { mp ->
      mp.isLooping = true
      videoView.start()
    }
    videoView.setOnClickListener {
      if (videoView.isPlaying) {
        videoView.pause()
      } else {
        videoView.start()
      }
      controller.show(3000)
    }
    container.addView(videoView)
    return container
  }

  @ReactProp(name = "sourceUri")
  fun setSourceUri(container: FrameLayout, sourceUri: String?) {
    val videoView = container.getChildAt(0) as? VideoView ?: return
    if (sourceUri.isNullOrEmpty()) {
      videoView.stopPlayback()
      return
    }
    val prev = videoView.tag as? String
    if (prev == sourceUri) return
    videoView.tag = sourceUri
    videoView.setVideoURI(Uri.parse(sourceUri))
  }

  override fun onDropViewInstance(view: FrameLayout) {
    (view.getChildAt(0) as? VideoView)?.stopPlayback()
    super.onDropViewInstance(view)
  }
}
