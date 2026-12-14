import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Dimensions,
  FlatList,
  Image,
  Linking,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { GalleryNative } from '../native/gallery';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, motion, radii, spacing, typography, webGlass } from '../theme/tokens';
import {
  IconHeart,
  IconShare,
  IconCopy,
  IconDelete,
  IconBack,
  IconPlay,
  IconPause,
  IconVolumeOn,
  IconVolumeMuted,
} from './Icons';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const STRIP_STEP = 34;

function formatVideoTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const NativeGalleryVideoView: React.ComponentType<{
  sourceUri?: string;
  muted?: boolean;
  paused?: boolean;
  onVideoProgress?: (e: { nativeEvent: { currentMs: number; durationMs: number; isPlaying: boolean } }) => void;
  style?: any;
}> | null =
  Platform.OS === 'android'
    ? require('react-native').requireNativeComponent('GalleryVideoView')
    : null;

export type ViewerMedia = {
  id: number;
  uri: string;
  thumbUri?: string;
  width?: number;
  height?: number;
  mediaType?: 'image' | 'video';
  durationMs?: number;
  burstCount?: number;
  burstItems?: ViewerMedia[];
};

export type ViewerFacePerson = {
  id: string;
  name: string | null;
  thumbUri?: string;
  person: unknown;
};

type Metadata = Record<string, unknown>;

type MediaViewerProps = {
  photos: ViewerMedia[];
  index: number;
  sourceRect?: { x: number; y: number; width: number; height: number } | null;
  favorites?: Record<string, boolean>;
  onClose: () => void;
  onShare: (photo: ViewerMedia, mimeType?: string) => void;
  onHeartToggle: (photo: ViewerMedia) => void;
  onDelete: (photo: ViewerMedia) => void;
  onIndexChange?: (i: number) => void;
  getFacesForPhoto?: (photoId: number) => ViewerFacePerson[];
  onOpenPerson?: (face: ViewerFacePerson) => void;
  onLabelPerson?: (face: ViewerFacePerson) => void;
};

type MetaSection = {
  key: string;
  heading?: string;
  lines: string[];
  map?: { lat: number; lon: number };
};

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "Saturday, 3 October 2026 · 17:17" from epoch ms. Null when invalid. */
function formatDateTime(ms: number): string | null {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return null;
  return (
    `${DAY_NAMES[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}` +
    ` · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  );
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** 26.56 -> "27mm", 4.3 -> "4.3mm". */
function formatFocal(mm: number): string {
  return mm >= 10 ? `${Math.round(mm)}mm` : `${mm.toFixed(1)}mm`;
}

/** Shutter speed: 0.01 -> "1/100 s", 1.6 -> "1.6 s". */
function formatShutter(seconds: number): string {
  if (seconds >= 1) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  return `1/${Math.max(1, Math.round(1 / seconds))} s`;
}

function capitalizeWords(s: string): string {
  return s.replace(/\b\p{L}/gu, c => c.toUpperCase());
}

const numVal = (v: unknown): number | null =>
  typeof v === 'number' && isFinite(v) ? v : null;
const strVal = (v: unknown): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;

// ---------------------------------------------------------------------------
// Small OpenStreetMap tile mosaic used as the location preview. Tiles are
// public OSM tiles; attribution is rendered over the map. If the device is
// offline the tiles fail to load and the map hides itself, leaving the
// (possibly also missing) address.
// ---------------------------------------------------------------------------
const MAP_ZOOM = 15;
const TILE_SIZE = 256;

function MapPreview({
  lat,
  lon,
  photoUri,
}: {
  lat: number;
  lon: number;
  photoUri: string;
}) {
  const [failed, setFailed] = useState(false);
  const { width: windowWidth } = useWindowDimensions();
  const viewW = Math.max(240, (windowWidth || SCREEN_WIDTH) - 32); // inside the panel's 16px padding
  const viewH = 128;

  const { gridLeft, gridTop, tiles } = useMemo(() => {
    const n = 2 ** MAP_ZOOM;
    const fx = ((lon + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const fy =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const fracX = fx - tx;
    const fracY = fy - ty;
    // 3x3 tiles centered so the marker lands in the middle of the viewport.
    const out: { key: string; x: number; y: number; wx: number; wy: number }[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        let wx = (tx + dx) % n;
        if (wx < 0) wx += n;
        const wy = ty + dy;
        if (wy < 0 || wy >= n) continue;
        out.push({ key: `${wx}/${wy}`, x: (dx + 1) * TILE_SIZE, y: (dy + 1) * TILE_SIZE, wx, wy });
      }
    }
    return {
      gridLeft: viewW / 2 - (TILE_SIZE + fracX * TILE_SIZE),
      gridTop: viewH / 2 - (TILE_SIZE + fracY * TILE_SIZE),
      tiles: out,
    };
  }, [lat, lon, viewW]);

  if (failed) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => {
        void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`);
      }}
      accessibilityRole="button"
      accessibilityLabel="Open location in Google Maps"
      style={[styles.mapFrame, { width: viewW, height: viewH }]}
    >
      <View
        style={{
          position: 'absolute',
          left: gridLeft,
          top: gridTop,
          width: TILE_SIZE * 3,
          height: TILE_SIZE * 3,
        }}
      >
        {tiles.map(t => (
          <Image
            key={t.key}
            source={{ uri: `https://mt1.google.com/vt/lyrs=m&x=${t.wx}&y=${t.wy}&z=${MAP_ZOOM}` }}
            style={{
              position: 'absolute',
              left: t.x,
              top: t.y,
              width: TILE_SIZE,
              height: TILE_SIZE,
            }}
            fadeDuration={0}
            onError={() => setFailed(true)}
          />
        ))}
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.mapPhotoMarkerWrap,
          { left: viewW / 2 - 19, top: viewH / 2 - 22 },
        ]}
      >
        <View style={styles.mapPhotoMarker}>
          <Image
            source={{ uri: photoUri }}
            style={styles.mapPhotoMarkerImg}
            resizeMode="cover"
          />
        </View>
        <View style={styles.mapPhotoMarkerTail} />
      </View>
      <Text style={styles.mapAttribution}>Google Maps</Text>
    </TouchableOpacity>
  );
}

// ---------------------------------------------------------------------------

function MediaViewer({
  photos,
  index,
  sourceRect,
  favorites,
  onClose,
  onShare,
  onHeartToggle,
  onDelete,
  onIndexChange,
  getFacesForPhoto,
  onOpenPerson,
  onLabelPerson,
}: MediaViewerProps) {
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, Math.min(index, photos.length - 1))
  );
  const [meta, setMeta] = useState<Metadata | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [showingMetadata, setShowingMetadata] = useState(false);
  const [chromeUserHidden, setChromeUserHidden] = useState(false);
  const chromeUserHiddenRef = useRef(false);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [videoMuted, setVideoMuted] = useState(true);
  const [videoPaused, setVideoPaused] = useState(false);
  const [videoProgress, setVideoProgress] = useState({ currentMs: 0, durationMs: 0 });
  const webVideoRef = useRef<any>(null);

  // Chrome must clear the status bar / gesture bar on edge-to-edge screens.
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const pageWidth = winWidth > 0 ? winWidth : SCREEN_WIDTH;
  const pageHeight = winHeight > 0 ? winHeight : SCREEN_HEIGHT;
  const pageStep = pageWidth + spacing.md;

  // Animated values. carouselX holds absolute offset `-currentIndex * pageStep`
  // so swiping never resets to 0 or unmounts the incoming slide (zero flash).
  const carouselX = useRef(
    new Animated.Value(-Math.max(0, Math.min(index, photos.length - 1)) * pageStep)
  ).current;
  const dismissY = useRef(new Animated.Value(0)).current;
  const photoScale = useRef(new Animated.Value(1)).current;
  const photoTX = useRef(new Animated.Value(0)).current;
  const photoTY = useRef(new Animated.Value(0)).current;
  const panelY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const chromeOpacity = useRef(new Animated.Value(1)).current;
  const enterProgress = useRef(new Animated.Value(0)).current;
  const morphClosingRef = useRef(false);

  useEffect(() => {
    Animated.timing(enterProgress, {
      toValue: 1,
      duration: 260,
      easing: motion.easing.easeOut,
      useNativeDriver: true,
    }).start();
  }, [enterProgress]);

  const handleClose = useCallback(() => {
    if (morphClosingRef.current) return;
    morphClosingRef.current = true;
    Animated.timing(enterProgress, {
      toValue: 0,
      duration: 210,
      easing: motion.easing.easeIn,
      useNativeDriver: true,
    }).start(() => onClose());
  }, [enterProgress, onClose]);

  const morphStyle = useMemo(() => {
    if (!sourceRect || sourceRect.width <= 0 || sourceRect.height <= 0) {
      return {
        opacity: enterProgress,
        transform: [
          {
            scale: enterProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [0.92, 1],
            }),
          },
        ],
      };
    }
    const startScale = Math.max(0.16, Math.min(0.9, sourceRect.width / Math.max(1, pageWidth)));
    const startDX = sourceRect.x + sourceRect.width / 2 - pageWidth / 2;
    const startDY = sourceRect.y + sourceRect.height / 2 - pageHeight / 2;
    return {
      opacity: enterProgress.interpolate({
        inputRange: [0, 0.12, 1],
        outputRange: [0.5, 1, 1],
      }),
      transform: [
        {
          translateX: enterProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [startDX, 0],
          }),
        },
        {
          translateY: enterProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [startDY, 0],
          }),
        },
        {
          scale: enterProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [startScale, 1],
          }),
        },
      ],
    };
  }, [enterProgress, sourceRect, pageWidth, pageHeight]);

  const backdropOpacity = useMemo(
    () =>
      dismissY.interpolate({
        inputRange: [0, 140],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      }),
    [dismissY]
  );
  const dismissScale = useMemo(
    () =>
      dismissY.interpolate({
        inputRange: [0, 280],
        outputRange: [1, 0.8],
        extrapolate: 'clamp',
      }),
    [dismissY]
  );
  const sideOpacity = useMemo(
    () =>
      dismissY.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      }),
    [dismissY]
  );
  const combinedChromeOpacity = useMemo(
    () =>
      Animated.multiply(
        chromeOpacity,
        dismissY.interpolate({
          inputRange: [0, 80],
          outputRange: [1, 0],
          extrapolate: 'clamp',
        })
      ),
    [chromeOpacity, dismissY]
  );

  // Mirror refs so gesture handlers read live values without re-creating.
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const panStartTX = useRef(0);
  const panStartTY = useRef(0);
  const panelScrollY = useRef(0);
  const isPagingRef = useRef(false);
  const isClosingRef = useRef(false);
  const wheelCooldownRef = useRef(0);
  const stripRef = useRef<FlatList<ViewerMedia> | null>(null);
  const isScrubbingStripRef = useRef(false);

  // Latest render values, readable from the (created-once) responders.
  const latest = useRef({
    photos,
    currentIndex,
    pageWidth,
    pageStep,
    showingMetadata,
    metaMime: null as string | null,
    onClose,
    onShare,
    onHeartToggle,
    onDelete,
    onIndexChange,
  });
  latest.current = {
    photos,
    currentIndex,
    pageWidth,
    pageStep,
    showingMetadata,
    metaMime: meta ? strVal(meta.mimeType) : null,
    onClose,
    onShare,
    onHeartToggle,
    onDelete,
    onIndexChange,
  };

  useLayoutEffect(() => {
    carouselX.setValue(-currentIndex * pageStep);
    isPagingRef.current = false;
  }, [pageStep, carouselX, currentIndex]);

  const currentPhoto: ViewerMedia | undefined = photos[currentIndex];
  const [motionVideoUri, setMotionVideoUri] = useState<string | null>(null);
  const [motionPlaying, setMotionPlaying] = useState(false);
  const [burstStripOpen, setBurstStripOpen] = useState(false);
  const [activeBurstItem, setActiveBurstItem] = useState<ViewerMedia | null>(null);

  useEffect(() => {
    setBurstStripOpen(false);
    setActiveBurstItem(null);
  }, [currentIndex]);

  useEffect(() => {
    setMotionVideoUri(null);
    setMotionPlaying(false);
    if (!currentPhoto || currentPhoto.mediaType === 'video' || Platform.OS !== 'android') return;
    let cancelled = false;
    GalleryNative.extractMotionPhotoVideo(currentPhoto.id)
      .then(res => {
        if (!cancelled && res.isMotionPhoto && res.uri) setMotionVideoUri(res.uri);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentPhoto]);

  // Displayed content size at scale 1 (resizeMode contain) — used for
  // pan clamping. Falls back to the full screen until dimensions are known.
  const imageFit = useMemo(() => {
    const photo = photos[currentIndex];
    const w = numVal(meta?.width) ?? numVal(photo?.width);
    const h = numVal(meta?.height) ?? numVal(photo?.height);
    if (!w || !h || w <= 0 || h <= 0) {
      return { w: SCREEN_WIDTH, h: SCREEN_HEIGHT };
    }
    const s = Math.min(SCREEN_WIDTH / w, SCREEN_HEIGHT / h);
    return { w: w * s, h: h * s };
  }, [photos, currentIndex, meta]);
  const imageFitRef = useRef(imageFit);
  imageFitRef.current = imageFit;

  // ---- Metadata ------------------------------------------------------------
  useEffect(() => {
    const photo = photos[currentIndex];
    if (!photo) {
      setMeta(null);
      return;
    }
    let cancelled = false;
    setMeta(null);
    setMetaLoading(true);
    GalleryNative.getMetadata(photo.id)
      .then(m => {
        if (!cancelled && m) setMeta(m);
      })
      .catch(() => {
        // Missing metadata is a normal state; the panel shows "no details".
      })
      .finally(() => {
        if (!cancelled) setMetaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentIndex, photos]);

  // Keep the index valid when App swaps the photo list (e.g. after a delete).
  useEffect(() => {
    if (index !== currentIndex && index >= 0 && index < photos.length) {
      setCurrentIndex(index);
    }
  }, [index, currentIndex, photos.length]);

  useEffect(() => {
    if (photos.length > 0 && currentIndex > photos.length - 1) {
      setCurrentIndex(photos.length - 1);
    }
  }, [photos.length, currentIndex]);

  // ---- Zoom / pan helpers --------------------------------------------------
  const clampOffsets = useCallback((s: number) => {
    const fit = imageFitRef.current;
    const maxX = Math.max(0, (fit.w * s - SCREEN_WIDTH) / 2);
    const maxY = Math.max(0, (fit.h * s - SCREEN_HEIGHT) / 2);
    txRef.current = Math.min(maxX, Math.max(-maxX, txRef.current));
    tyRef.current = Math.min(maxY, Math.max(-maxY, tyRef.current));
  }, []);

  const setScaleImmediate = useCallback(
    (s: number) => {
      scaleRef.current = s;
      photoScale.setValue(s);
    },
    [photoScale]
  );

  const resetZoom = useCallback(
    (duration = motion.duration.base) => {
      scaleRef.current = 1;
      txRef.current = 0;
      tyRef.current = 0;
      Animated.parallel([
        Animated.timing(photoScale, {
          toValue: 1,
          duration,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
        Animated.timing(photoTX, {
          toValue: 0,
          duration,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
        Animated.timing(photoTY, {
          toValue: 0,
          duration,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [photoScale, photoTX, photoTY]
  );

  const settlePan = useCallback(() => {
    clampOffsets(scaleRef.current);
    Animated.parallel([
      Animated.timing(photoTX, {
        toValue: txRef.current,
        duration: motion.duration.base,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(photoTY, {
        toValue: tyRef.current,
        duration: motion.duration.base,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
    ]).start();
  }, [clampOffsets, photoTX, photoTY]);

  const goTo = useCallback(
    (i: number, animated = true) => {
      const { photos: list, currentIndex: cur, pageStep: step } = latest.current;
      if (i < 0 || i >= list.length || i === cur) return;
      photoScale.stopAnimation();
      photoTX.stopAnimation();
      photoTY.stopAnimation();
      carouselX.stopAnimation();
      scaleRef.current = 1;
      txRef.current = 0;
      tyRef.current = 0;
      photoScale.setValue(1);
      photoTX.setValue(0);
      photoTY.setValue(0);

      if (!animated) {
        isPagingRef.current = false;
        carouselX.setValue(-i * step);
        setCurrentIndex(i);
        latest.current.onIndexChange?.(i);
        return;
      }

      const targetX = -i * step;
      isPagingRef.current = true;
      Animated.timing(carouselX, {
        toValue: targetX,
        duration: motion.duration.slow,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }).start(({ finished }) => {
        isPagingRef.current = false;
        if (finished) {
          setCurrentIndex(i);
          latest.current.onIndexChange?.(i);
        }
      });
    },
    [carouselX, photoScale, photoTX, photoTY]
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (latest.current.showingMetadata) {
        if (e.key === 'Escape') setShowingMetadata(false);
        return;
      }
      if (e.key === 'ArrowRight') {
        goTo(latest.current.currentIndex + 1, true);
      } else if (e.key === 'ArrowLeft') {
        goTo(latest.current.currentIndex - 1, true);
      } else if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goTo, handleClose]);

  const handleDoubleTap = useCallback(
    (pageX: number, pageY: number) => {
      if (scaleRef.current > 1.05) {
        resetZoom(motion.duration.base);
        return;
      }
      const target = 2.5;
      const cx = SCREEN_WIDTH / 2;
      const cy = SCREEN_HEIGHT / 2;
      // Keep the tapped point under the finger after scaling about the center.
      txRef.current = (1 - target) * (pageX - cx);
      tyRef.current = (1 - target) * (pageY - cy);
      clampOffsets(target);
      scaleRef.current = target;
      Animated.parallel([
        Animated.timing(photoScale, {
          toValue: target,
          duration: motion.duration.base,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
        Animated.timing(photoTX, {
          toValue: txRef.current,
          duration: motion.duration.base,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
        Animated.timing(photoTY, {
          toValue: tyRef.current,
          duration: motion.duration.base,
          easing: motion.easing.easeOut,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [clampOffsets, resetZoom, photoScale, photoTX, photoTY]
  );

  const closeViewerAnimated = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    dismissY.stopAnimation();
    Animated.timing(dismissY, {
      toValue: SCREEN_HEIGHT * 0.72,
      duration: motion.duration.base,
      easing: motion.easing.easeIn,
      useNativeDriver: true,
    }).start(() => {
      latest.current.onClose();
    });
  }, [dismissY]);

  const snapBackDismiss = useCallback(() => {
    Animated.spring(dismissY, {
      toValue: 0,
      tension: 120,
      friction: 15,
      useNativeDriver: true,
    }).start();
  }, [dismissY]);

  // ---- Metadata panel ------------------------------------------------------
  const openMetadata = useCallback(() => {
    if (latest.current.showingMetadata) return;
    setShowingMetadata(true);
    panelY.stopAnimation();
    chromeOpacity.stopAnimation();
    Animated.parallel([
      Animated.timing(panelY, {
        toValue: 0,
        duration: motion.duration.medium,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(chromeOpacity, {
        toValue: 0,
        duration: motion.duration.fast,
        easing: motion.easing.easeIn,
        useNativeDriver: true,
      }),
    ]).start();
  }, [panelY, chromeOpacity]);

  const closeMetadata = useCallback(() => {
    panelY.stopAnimation();
    chromeOpacity.stopAnimation();
    chromeUserHiddenRef.current = false;
    setChromeUserHidden(false);
    Animated.parallel([
      Animated.timing(panelY, {
        toValue: SCREEN_HEIGHT,
        duration: motion.duration.base,
        easing: motion.easing.easeIn,
        useNativeDriver: true,
      }),
      Animated.timing(chromeOpacity, {
        toValue: 1,
        duration: motion.duration.base,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setShowingMetadata(false);
    });
  }, [panelY, chromeOpacity]);

  const toggleChrome = useCallback(() => {
    if (latest.current.showingMetadata || isClosingRef.current) return;
    const next = !chromeUserHiddenRef.current;
    chromeUserHiddenRef.current = next;
    setChromeUserHidden(next);
    chromeOpacity.stopAnimation();
    Animated.timing(chromeOpacity, {
      toValue: next ? 0 : 1,
      duration: next ? motion.duration.fast : motion.duration.base,
      easing: next ? motion.easing.easeIn : motion.easing.easeOut,
      useNativeDriver: true,
    }).start();
  }, [chromeOpacity]);

  // ---- Photo gestures: swipe navigation, pinch, double tap, vertical ------
  const gesture = useRef({
    mode: 'undecided' as
      | 'undecided'
      | 'nav'
      | 'pan'
      | 'vertical'
      | 'pinch'
      | 'dead',
    pinchDist: 0,
    pinchScale: 1,
    lastTap: 0,
  }).current;

  const photoPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          gesture.mode = 'undecided';
          gesture.pinchDist = 0;
          panStartTX.current = txRef.current;
          panStartTY.current = tyRef.current;
        },
        onPanResponderMove: (evt, gs) => {
          const touches = evt.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            const t0 = touches[0];
            const t1 = touches[1];
            const d = Math.hypot(t1.pageX - t0.pageX, t1.pageY - t0.pageY);
            if (gesture.pinchDist <= 0) {
              gesture.mode = 'pinch';
              gesture.pinchDist = d;
              gesture.pinchScale = scaleRef.current;
              return;
            }
            if (d <= 0) return;
            let s = gesture.pinchScale * (d / gesture.pinchDist);
            s = Math.max(1, Math.min(5, s));
            txRef.current = panStartTX.current;
            tyRef.current = panStartTY.current;
            clampOffsets(s);
            setScaleImmediate(s);
            photoTX.setValue(txRef.current);
            photoTY.setValue(tyRef.current);
            return;
          }

          if (gesture.mode === 'pinch' && (!touches || touches.length < 2)) {
            // One finger left the pinch; re-seed if the second comes back.
            gesture.pinchDist = 0;
          }
          if (gesture.mode === 'undecided') {
            if (Math.abs(gs.dx) < 8 && Math.abs(gs.dy) < 8) return;
            if (Math.abs(gs.dx) > Math.abs(gs.dy)) {
              gesture.mode = scaleRef.current > 1.05 ? 'pan' : 'nav';
            } else {
              gesture.mode = scaleRef.current > 1.05 ? 'pan' : 'vertical';
            }
          }

          if (gesture.mode === 'nav') {
            if (isPagingRef.current || isClosingRef.current) return;
            const { photos: list, currentIndex: i, pageStep: step } = latest.current;
            const atEdge =
              (gs.dx > 0 && i === 0) || (gs.dx < 0 && i === list.length - 1);
            carouselX.setValue(-i * step + (atEdge ? gs.dx * 0.28 : gs.dx));
          } else if (gesture.mode === 'pan') {
            txRef.current = panStartTX.current + gs.dx;
            tyRef.current = panStartTY.current + gs.dy;
            clampOffsets(scaleRef.current);
            photoTX.setValue(txRef.current);
            photoTY.setValue(tyRef.current);
          } else if (gesture.mode === 'vertical') {
            if (!latest.current.showingMetadata && !isClosingRef.current) {
              dismissY.setValue(gs.dy > 0 ? gs.dy : 0);
            }
          }
        },
        onPanResponderRelease: (evt, gs) => {
          const { mode } = gesture;

          if (mode === 'pinch') {
            gesture.pinchDist = 0;
            if (scaleRef.current < 1.05) resetZoom(motion.duration.base);
            else settlePan();
            return;
          }

          if (mode === 'undecided') {
            // Single tap toggles viewer overlays (toolbar, filmstrip, video controls);
            // second tap within 240ms zooms.
            const now = Date.now();
            if (now - gesture.lastTap < 240) {
              if (singleTapTimerRef.current) {
                clearTimeout(singleTapTimerRef.current);
                singleTapTimerRef.current = null;
              }
              gesture.lastTap = 0;
              handleDoubleTap(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
            } else {
              gesture.lastTap = now;
              if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = setTimeout(() => {
                singleTapTimerRef.current = null;
                toggleChrome();
              }, 240);
            }
            return;
          }

          if (mode === 'nav') {
            if (isPagingRef.current) return;
            const { photos: list, currentIndex: i, pageWidth: pw, pageStep: step } = latest.current;
            const passed =
              Math.abs(gs.dx) > Math.min(pw * 0.22, 90) || Math.abs(gs.vx) > 0.55;
            let target = -1;
            if (passed && gs.dx < 0 && i < list.length - 1) target = i + 1;
            else if (passed && gs.dx > 0 && i > 0) target = i - 1;
            if (target >= 0) {
              goTo(target, true);
            } else {
              Animated.timing(carouselX, {
                toValue: -i * step,
                duration: motion.duration.base,
                easing: motion.easing.easeOut,
                useNativeDriver: true,
              }).start();
            }
            return;
          }

          if (mode === 'pan') {
            settlePan();
            return;
          }

          if (mode === 'vertical') {
            if (latest.current.showingMetadata) {
              if (gs.dy > 50 || gs.vy > 0.6) closeMetadata();
              return;
            }
            if (gs.dy < -50 || gs.vy < -0.6) {
              dismissY.setValue(0);
              openMetadata();
            } else if (gs.dy > 110 || (gs.dy > 30 && gs.vy > 0.55)) {
              closeViewerAnimated();
            } else if (gs.dy > 0) {
              snapBackDismiss();
            }
          }
        },
        onPanResponderTerminate: () => {
          if (gesture.mode === 'nav') {
            const { currentIndex: i, pageStep: step } = latest.current;
            Animated.timing(carouselX, {
              toValue: -i * step,
              duration: motion.duration.base,
              easing: motion.easing.easeOut,
              useNativeDriver: true,
            }).start();
          } else if (gesture.mode === 'pan') {
            settlePan();
          } else if (gesture.mode === 'vertical' && !isClosingRef.current) {
            snapBackDismiss();
          }
          gesture.mode = 'dead';
        },
      }),
    [
      gesture,
      clampOffsets,
      setScaleImmediate,
      photoTX,
      photoTY,
      resetZoom,
      settlePan,
      goTo,
      handleDoubleTap,
      openMetadata,
      closeMetadata,
      toggleChrome,
      carouselX,
      closeViewerAnimated,
      dismissY,
      snapBackDismiss,
    ]
  );

  // ---- Swipe down on the panel closes it (when scrolled to the top) --------
  const panelPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_evt, gs) =>
          gs.dy > 6 &&
          Math.abs(gs.dy) > Math.abs(gs.dx) + 4 &&
          panelScrollY.current <= 0,
        onPanResponderGrant: () => {
          panelY.stopAnimation();
        },
        onPanResponderMove: (_evt, gs) => {
          panelY.setValue(Math.max(0, gs.dy));
        },
        onPanResponderRelease: (_evt, gs) => {
          if (gs.dy > 90 || gs.vy > 0.6) closeMetadata();
          else
            Animated.timing(panelY, {
              toValue: 0,
              duration: motion.duration.base,
              easing: motion.easing.easeOut,
              useNativeDriver: true,
            }).start();
        },
        onPanResponderTerminate: () => {
          Animated.timing(panelY, {
            toValue: 0,
            duration: motion.duration.base,
            easing: motion.easing.easeOut,
            useNativeDriver: true,
          }).start();
        },
      }),
    [panelY, closeMetadata]
  );

  // ---- Android back: close panel first, then the viewer -------------------
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (latest.current.showingMetadata) {
        closeMetadata();
        return true;
      }
      handleClose();
      return true;
    });
    return () => sub.remove();
  }, [closeMetadata, handleClose]);

  // ---- Toolbar actions -----------------------------------------------------
  const handleHeart = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onHeartToggle(photo);
  }, []);

  const handleShare = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onShare(photo, latest.current.metaMime ?? undefined);
  }, []);

  const handleCopy = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (!photo || photo.mediaType === 'video') return;
    GalleryNative.copyToClipboard(photo.uri).catch(() => {});
  }, []);

  const handleDelete = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onDelete(photo);
  }, []);

  // ---- Metadata sections ---------------------------------------------------
  const sections = useMemo<MetaSection[]>(() => {
    const out: MetaSection[] = [];
    if (!meta) return out;

    // Group 1: Date & time (heading) + filename + path
    const dateMs = numVal(meta.dateTimeMs);
    const dateLine = dateMs && dateMs > 0 ? formatDateTime(dateMs) ?? undefined : undefined;
    const filename = strVal(meta.name);
    const rawPath = strVal(meta.path);
    const folderPath = rawPath
      ? (() => {
          const idx = rawPath.lastIndexOf('/');
          return idx > 0 ? rawPath.slice(0, idx) : rawPath;
        })()
      : null;
    const fileLines = [filename, folderPath].filter((x): x is string => Boolean(x));
    if (dateLine || fileLines.length > 0) {
      out.push({
        key: 'date-file',
        heading: dateLine,
        lines: fileLines,
      });
    }

    // Group 2: Device name (heading) + file details + lens & camera settings
    const make = strVal(meta.cameraMake);
    const model = strVal(meta.cameraModel);
    let camera: string | undefined;
    if (model) {
      camera =
        make && !model.toLowerCase().includes(make.toLowerCase())
          ? `${capitalizeWords(make)} ${model}`
          : model;
    } else if (make) {
      camera = capitalizeWords(make);
    }

    const lens = strVal(meta.lens);
    const focal = numVal(meta.focalLength);
    const lensLine = lens
      ? focal && focal > 0
        ? `${lens} - ${formatFocal(focal)}`
        : lens
      : focal && focal > 0
      ? formatFocal(focal)
      : null;

    const fileParts: string[] = [];
    const fileSize = numVal(meta.fileSize);
    const w = numVal(meta.width);
    const h = numVal(meta.height);
    if (fileSize && fileSize > 0) fileParts.push(formatFileSize(fileSize));
    if (w && h && w > 0 && h > 0) {
      fileParts.push(`${w}×${h}`);
      fileParts.push(`${Math.max(1, Math.round((w * h) / 1e6))}MP`);
    }

    const settingParts: string[] = [];
    const iso = numVal(meta.iso);
    if (iso && iso > 0) settingParts.push(`ISO ${Math.round(iso)}`);
    if (focal && focal > 0) settingParts.push(formatFocal(focal));
    const ev = numVal(meta.exposure);
    if (ev !== null) settingParts.push(`${ev.toFixed(1)}ev`);
    const aperture = numVal(meta.aperture);
    if (aperture && aperture > 0) settingParts.push(`F${aperture.toFixed(1)}`);
    const shutter = numVal(meta.exposureTime);
    if (shutter && shutter > 0) settingParts.push(formatShutter(shutter));

    const cameraLines: string[] = [];
    if (lensLine) cameraLines.push(lensLine);
    if (fileParts.length > 0) cameraLines.push(fileParts.join(' | '));
    if (settingParts.length > 0) cameraLines.push(settingParts.join(' | '));

    if (camera || cameraLines.length > 0) {
      out.push({
        key: 'device-camera',
        heading: camera,
        lines: cameraLines,
      });
    }

    // Group 3: Location (only when GPS is present)
    const lat = numVal(meta.gpsLat);
    const lon = numVal(meta.gpsLon);
    if (lat !== null && lon !== null && (lat !== 0 || lon !== 0)) {
      const address = strVal(meta.gpsAddress) ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      out.push({
        key: 'location',
        lines: [address],
        map: { lat, lon },
      });
    }

    return out;
  }, [meta]);

  const currentFaces = useMemo(
    () => (currentPhoto && getFacesForPhoto ? getFacesForPhoto(currentPhoto.id) : []),
    [currentPhoto, getFacesForPhoto]
  );

  const prevPhoto = currentIndex > 0 ? photos[currentIndex - 1] : null;
  const nextPhoto = currentIndex < photos.length - 1 ? photos[currentIndex + 1] : null;

  useEffect(() => {
    const prevUri = prevPhoto?.mediaType === 'video' ? prevPhoto.thumbUri : prevPhoto?.uri;
    const nextUri = nextPhoto?.mediaType === 'video' ? nextPhoto.thumbUri : nextPhoto?.uri;
    if (prevUri) Image.prefetch(prevUri).catch(() => {});
    if (nextUri) Image.prefetch(nextUri).catch(() => {});
  }, [prevPhoto?.uri, prevPhoto?.thumbUri, prevPhoto?.mediaType, nextPhoto?.uri, nextPhoto?.thumbUri, nextPhoto?.mediaType]);

  useEffect(() => {
    if (isScrubbingStripRef.current) return;
    stripRef.current?.scrollToOffset({
      offset: currentIndex * STRIP_STEP,
      animated: true,
    });
  }, [currentIndex]);

  useEffect(() => {
    const p = photos[currentIndex];
    setVideoPaused(false);
    setVideoProgress({ currentMs: 0, durationMs: p?.durationMs ?? 0 });
  }, [currentIndex, photos]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !webVideoRef.current) return;
    const el = webVideoRef.current;
    el.muted = videoMuted;
    if (videoPaused || showingMetadata) {
      el.pause?.();
    } else {
      el.play?.().catch?.(() => {});
    }
  }, [videoMuted, videoPaused, showingMetadata, currentIndex]);

  const getStripItemLayout = useCallback(
    (_: ArrayLike<ViewerMedia> | null | undefined, idx: number) => ({
      length: STRIP_STEP,
      offset: STRIP_STEP * idx,
      index: idx,
    }),
    []
  );

  const renderStripItem = useCallback(
    ({ item, index: idx }: { item: ViewerMedia; index: number }) => {
      const active = idx === currentIndex;
      const thumb = item.thumbUri || item.uri;
      return (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            isScrubbingStripRef.current = false;
            goTo(idx, Math.abs(idx - currentIndex) === 1);
          }}
          style={[styles.stripSlot, active && styles.stripSlotActive]}
          accessibilityLabel={`View item ${idx + 1}`}
          accessibilityRole="button"
        >
          <Image
            source={{ uri: thumb }}
            style={[styles.stripThumb, active && styles.stripThumbActive]}
            resizeMode="cover"
            fadeDuration={0}
          />
          {item.mediaType === 'video' ? (
            <View style={styles.stripVideoBadge} pointerEvents="none">
              <View style={styles.stripVideoTri} />
            </View>
          ) : null}
        </TouchableOpacity>
      );
    },
    [currentIndex, goTo]
  );

  const chromeHidden = showingMetadata || chromeUserHidden;

  if (!currentPhoto) return null;

  return (
    <View style={[StyleSheet.absoluteFillObject, styles.wrapper]}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          styles.backdrop,
          { opacity: Animated.multiply(backdropOpacity, enterProgress) },
        ]}
      />
      {/* Photo + chrome ------------------------------------------------- */}
      <Animated.View
        style={[styles.photoArea, morphStyle]}
        pointerEvents="box-none"
        {...photoPan.panHandlers}
        {...(Platform.OS === 'web'
          ? ({
              onWheel: (e: any) => {
                if (
                  !showingMetadata &&
                  scaleRef.current <= 1.05 &&
                  Math.abs(e?.deltaX) > Math.abs(e?.deltaY) &&
                  Math.abs(e?.deltaX) > 20
                ) {
                  const now = Date.now();
                  if (now - wheelCooldownRef.current > 280) {
                    wheelCooldownRef.current = now;
                    goTo(currentIndex + (e.deltaX > 0 ? 1 : -1), true);
                  }
                  return;
                }
                if (e?.deltaY > 25 && !showingMetadata) {
                  openMetadata();
                } else if (e?.deltaY < -25 && showingMetadata) {
                  closeMetadata();
                } else if (
                  e?.deltaY < -35 &&
                  !showingMetadata &&
                  scaleRef.current <= 1.05
                ) {
                  handleClose();
                }
              },
            } as any)
          : {})}
      >
        <Animated.View
          style={{
            width: pageWidth,
            height: pageHeight,
            transform: [{ translateX: carouselX }],
          }}
        >
          {[currentIndex - 1, currentIndex, currentIndex + 1].map(slideIdx => {
            if (slideIdx < 0 || slideIdx >= photos.length) return null;
            const slidePhoto = photos[slideIdx];
            const isCurrent = slideIdx === currentIndex;
            const slideUri =
              slidePhoto.mediaType === 'video'
                ? slidePhoto.thumbUri || slidePhoto.uri
                : slidePhoto.uri;

            if (!isCurrent) {
              return (
                <Animated.View
                  key={slidePhoto.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: slideIdx * pageStep,
                    width: pageWidth,
                    height: pageHeight,
                    overflow: 'hidden',
                    justifyContent: 'center',
                    alignItems: 'center',
                    opacity: sideOpacity,
                  }}
                >
                  <Image
                    source={{ uri: slideUri }}
                    style={{ width: pageWidth, height: pageHeight }}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                </Animated.View>
              );
            }

            return (
              <Animated.View
                key={slidePhoto.id}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: slideIdx * pageStep,
                  width: pageWidth,
                  height: pageHeight,
                  overflow: 'hidden',
                  justifyContent: 'center',
                  alignItems: 'center',
                  transform: [{ translateY: dismissY }, { scale: dismissScale }],
                }}
              >
                {slidePhoto.mediaType === 'video' && Platform.OS === 'web' ? (
                  <View style={styles.videoContainer}>
                    {React.createElement('video', {
                      key: `vid-${slidePhoto.id}`,
                      ref: webVideoRef,
                      src: slidePhoto.uri,
                      poster: slidePhoto.thumbUri,
                      autoPlay: true,
                      loop: true,
                      muted: videoMuted,
                      playsInline: true,
                      onTimeUpdate: (e: any) => {
                        const el = e?.currentTarget;
                        if (!el) return;
                        setVideoProgress({
                          currentMs: Math.round((el.currentTime || 0) * 1000),
                          durationMs: Math.round((el.duration || 0) * 1000),
                        });
                      },
                      style: {
                        width: '100%',
                        height: '100%',
                        maxHeight: '100%',
                        objectFit: 'contain',
                      },
                    })}
                  </View>
                ) : slidePhoto.mediaType === 'video' && NativeGalleryVideoView ? (
                  <View style={styles.videoContainer}>
                    <NativeGalleryVideoView
                      key={`native-vid-${slidePhoto.id}`}
                      sourceUri={slidePhoto.uri}
                      muted={videoMuted}
                      paused={videoPaused || showingMetadata}
                      onVideoProgress={e => {
                        const { currentMs, durationMs } = e.nativeEvent;
                        setVideoProgress(prev =>
                          prev.currentMs === currentMs && prev.durationMs === durationMs
                            ? prev
                            : { currentMs, durationMs }
                        );
                      }}
                      style={{ width: pageWidth, height: pageHeight }}
                    />
                  </View>
                ) : slidePhoto.mediaType === 'video' ? (
                  <View style={styles.videoContainer}>
                    <Image
                      source={{ uri: slideUri }}
                      style={{ width: pageWidth, height: pageHeight }}
                      resizeMode="contain"
                      fadeDuration={0}
                    />
                    <TouchableOpacity
                      style={styles.videoPlayOverlayBtn}
                      activeOpacity={0.8}
                      onPress={() => {
                        Linking.openURL(slidePhoto.uri).catch(() => {});
                      }}
                      accessibilityRole="button"
                      accessibilityLabel="Play video"
                    >
                      <View style={styles.videoPlayOverlayTri} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Animated.Image
                    source={{ uri: slideUri }}
                    style={{
                      width: pageWidth,
                      height: pageHeight,
                      transform: [
                        { translateX: photoTX },
                        { translateY: photoTY },
                        { scale: photoScale },
                      ],
                    }}
                    resizeMode="contain"
                    fadeDuration={0}
                    accessibilityLabel="Photo"
                    accessible
                  />
                )}
              </Animated.View>
            );
          })}
        </Animated.View>
      </Animated.View>

      {/* Top bar: back (left) */}
      <Animated.View
        style={[
          styles.topBar,
          { opacity: combinedChromeOpacity, paddingTop: insets.top + 8 },
        ]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
      >
        <TouchableOpacity
          style={styles.topButton}
          activeOpacity={0.7}
          onPress={handleClose}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="Back"
          accessibilityRole="button"
        >
          <IconBack size={22} color={colors.textPrimary} strokeWidth={2.2} />
        </TouchableOpacity>
      </Animated.View>

      {/* Floating video controls (pause/play, duration, mute) */}
      {currentPhoto.mediaType === 'video' && (
        <Animated.View
          style={[
            styles.videoControlsWrapper,
            {
              bottom:
                Math.max(Platform.OS === 'ios' ? 28 : 20, insets.bottom + 12) +
                (photos.length > 1 ? 118 : 62),
              opacity: combinedChromeOpacity,
            },
          ]}
          pointerEvents={chromeHidden ? 'none' : 'box-none'}
        >
          <View style={[styles.videoControlsBar, webGlass]}>
            <TouchableOpacity
              style={styles.videoCtrlBtn}
              activeOpacity={0.7}
              onPress={() => setVideoPaused(p => !p)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={videoPaused ? 'Play video' : 'Pause video'}
              accessibilityRole="button"
            >
              {videoPaused ? (
                <IconPlay size={18} color={colors.textPrimary} />
              ) : (
                <IconPause size={18} color={colors.textPrimary} />
              )}
            </TouchableOpacity>

            <Text style={styles.videoTimeText}>
              {formatVideoTime(videoProgress.currentMs)} /{' '}
              {formatVideoTime(videoProgress.durationMs || currentPhoto.durationMs || 0)}
            </Text>

            <TouchableOpacity
              style={styles.videoCtrlBtn}
              activeOpacity={0.7}
              onPress={() => setVideoMuted(m => !m)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={videoMuted ? 'Unmute video' : 'Mute video'}
              accessibilityRole="button"
            >
              {videoMuted ? (
                <IconVolumeMuted size={18} color={colors.textMuted} />
              ) : (
                <IconVolumeOn size={18} color={colors.textPrimary} />
              )}
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      {/* Bottom thumbnail filmstrip (next & previous preview, tap or drag) */}
      {photos.length > 1 && (
        <Animated.View
          style={[
            styles.stripWrapper,
            {
              bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, insets.bottom + 12) + 62,
              opacity: combinedChromeOpacity,
            },
          ]}
          pointerEvents={chromeHidden ? 'none' : 'box-none'}
        >
          <FlatList
            ref={stripRef}
            data={photos}
            horizontal
            keyExtractor={item => String(item.id)}
            renderItem={renderStripItem}
            getItemLayout={getStripItemLayout}
            initialScrollIndex={Math.max(0, Math.min(currentIndex, photos.length - 1))}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: Math.max(0, (pageWidth - STRIP_STEP) / 2),
              alignItems: 'center',
            }}
            initialNumToRender={16}
            maxToRenderPerBatch={16}
            windowSize={5}
            scrollEventThrottle={16}
            onScrollBeginDrag={() => {
              isScrubbingStripRef.current = true;
            }}
            onScroll={e => {
              if (!isScrubbingStripRef.current) return;
              const x = e.nativeEvent.contentOffset.x;
              const target = Math.max(
                0,
                Math.min(photos.length - 1, Math.round(x / STRIP_STEP)),
              );
              if (target !== latest.current.currentIndex) {
                goTo(target, false);
              }
            }}
            onScrollEndDrag={e => {
              const x = e.nativeEvent.contentOffset.x;
              const target = Math.max(
                0,
                Math.min(photos.length - 1, Math.round(x / STRIP_STEP)),
              );
              isScrubbingStripRef.current = false;
              goTo(target, false);
              stripRef.current?.scrollToOffset({
                offset: target * STRIP_STEP,
                animated: true,
              });
            }}
            onMomentumScrollEnd={e => {
              if (!isScrubbingStripRef.current) return;
              const x = e.nativeEvent.contentOffset.x;
              const target = Math.max(
                0,
                Math.min(photos.length - 1, Math.round(x / STRIP_STEP)),
              );
              isScrubbingStripRef.current = false;
              goTo(target, false);
              stripRef.current?.scrollToOffset({
                offset: target * STRIP_STEP,
                animated: true,
              });
            }}
          />
        </Animated.View>
      )}

      {/* Bottom toolbar: identical shape, size, and position as the main navbar */}
      <Animated.View
        style={[
          styles.toolbarWrapper,
          {
            bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, insets.bottom + 12),
            opacity: combinedChromeOpacity,
          },
        ]}
        pointerEvents={chromeHidden ? 'none' : 'box-none'}
      >
        <View style={[styles.toolbar, webGlass]}>
          <TouchableOpacity
            style={styles.toolbarButton}
            activeOpacity={0.6}
            onPress={handleHeart}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityLabel={
              favorites && favorites[String(currentPhoto.id)]
                ? 'Favorited'
                : 'Favorite'
            }
            accessibilityState={{
              selected: Boolean(favorites && favorites[String(currentPhoto.id)]),
            }}
            accessibilityRole="button"
          >
            <IconHeart
              size={24}
              color={
                favorites && favorites[String(currentPhoto.id)]
                  ? colors.danger
                  : colors.textMuted
              }
              strokeWidth={1.8}
              filled={Boolean(favorites && favorites[String(currentPhoto.id)])}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.toolbarButton}
            activeOpacity={0.6}
            onPress={handleShare}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityLabel="Share"
            accessibilityRole="button"
          >
            <IconShare size={24} color={colors.textMuted} strokeWidth={1.8} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.toolbarButton,
              currentPhoto.mediaType === 'video' && { opacity: 0.35 },
            ]}
            activeOpacity={0.6}
            disabled={currentPhoto.mediaType === 'video'}
            onPress={handleCopy}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityLabel="Copy to clipboard"
            accessibilityRole="button"
            accessibilityState={{ disabled: currentPhoto.mediaType === 'video' }}
          >
            <IconCopy size={24} color={colors.textMuted} strokeWidth={1.8} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.toolbarButton}
            activeOpacity={0.6}
            onPress={handleDelete}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityLabel="Delete"
            accessibilityRole="button"
          >
            <IconDelete size={20} color={colors.textMuted} strokeWidth={1.8} />
          </TouchableOpacity>
        </View>
      </Animated.View>

      {motionPlaying && motionVideoUri && Platform.OS === 'android' && NativeGalleryVideoView ? (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="none">
          <NativeGalleryVideoView
            sourceUri={motionVideoUri}
            muted={false}
            paused={false}
            style={StyleSheet.absoluteFillObject}
          />
        </View>
      ) : null}

      {activeBurstItem && activeBurstItem.mediaType !== 'video' ? (
        <View style={StyleSheet.absoluteFillObject} pointerEvents="none">
          <Image
            source={{ uri: activeBurstItem.uri || activeBurstItem.thumbUri }}
            style={StyleSheet.absoluteFillObject}
            resizeMode="contain"
            fadeDuration={0}
          />
        </View>
      ) : null}

      {currentPhoto.burstItems && currentPhoto.burstItems.length > 1 && !showingMetadata ? (
        <View
          style={[styles.burstPanelWrap, { bottom: Math.max(insets.bottom, 12) + 128 }]}
          pointerEvents="box-none"
        >
          {burstStripOpen ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.burstStripContent}
            >
              {currentPhoto.burstItems.map((bItem, bIdx) => {
                const isSelected = (activeBurstItem?.id ?? currentPhoto.id) === bItem.id;
                return (
                  <TouchableOpacity
                    key={bItem.id}
                    style={[styles.burstThumbWrap, isSelected && styles.burstThumbWrapActive]}
                    activeOpacity={0.8}
                    onPress={() => setActiveBurstItem(bIdx === 0 ? null : bItem)}
                  >
                    <Image
                      source={{ uri: bItem.thumbUri || bItem.uri }}
                      style={styles.burstThumbImg}
                      resizeMode="cover"
                      fadeDuration={0}
                    />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}
          <TouchableOpacity
            style={styles.burstTogglePill}
            activeOpacity={0.8}
            onPress={() => setBurstStripOpen(v => !v)}
            accessibilityRole="button"
            accessibilityLabel={burstStripOpen ? 'Close burst shots' : `Show ${currentPhoto.burstItems.length} burst shots`}
          >
            <IconCopy size={18} color={colors.textPrimary} strokeWidth={1.8} />
          </TouchableOpacity>
        </View>
      ) : null}

      {motionVideoUri && !showingMetadata ? (
        <TouchableOpacity
          style={[styles.motionPill, { bottom: Math.max(insets.bottom, 12) + 84 }]}
          activeOpacity={0.8}
          onPress={() => setMotionPlaying(v => !v)}
          accessibilityRole="button"
          accessibilityLabel={motionPlaying ? 'Stop motion photo' : 'Play motion photo'}
        >
          <Text style={styles.motionPillText}>{motionPlaying ? 'Stop' : 'Motion'}</Text>
        </TouchableOpacity>
      ) : null}

      {/* Metadata bottom sheet ------------------------------------------- */}
      <Animated.View
        style={[
          styles.panel,
          { transform: [{ translateY: panelY }] },
        ]}
        pointerEvents={showingMetadata ? 'auto' : 'none'}
        {...panelPan.panHandlers}
      >
        <View style={styles.panelGrabber}>
          <View style={styles.panelGrabberBar} />
        </View>
        <ScrollView
          style={styles.panelScroll}
          contentContainerStyle={styles.panelContent}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          scrollEventThrottle={16}
          onScroll={e => {
            panelScrollY.current = e.nativeEvent.contentOffset.y;
          }}
        >
          {metaLoading && !meta ? (
            <Text style={styles.metaEmptyText}>Reading photo details…</Text>
          ) : sections.length === 0 ? (
            <Text style={styles.metaEmptyText}>
              No details available for this photo
            </Text>
          ) : (
            sections.map(section => (
              <View key={section.key} style={styles.metaSection}>
                {section.map ? (
                  <MapPreview
                    lat={section.map.lat}
                    lon={section.map.lon}
                    photoUri={currentPhoto.uri}
                  />
                ) : null}
                {section.heading ? (
                  <Text style={styles.metaHeading}>{section.heading}</Text>
                ) : null}
                {section.lines.map((line, i) => (
                  <Text key={i} style={styles.metaValue}>
                    {line.includes(' | ')
                      ? line.split(' | ').map((part, pIdx, arr) => (
                          <React.Fragment key={pIdx}>
                            {part}
                            {pIdx < arr.length - 1 ? (
                              <Text style={styles.metaSeparator}>{' | '}</Text>
                            ) : null}
                          </React.Fragment>
                        ))
                      : line}
                  </Text>
                ))}
              </View>
            ))
          )}

          {/* People detected in this photo */}
          {currentFaces.length > 0 && (
            <View style={styles.metaSection}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.facesRow}
              >
                {currentFaces.map(face => {
                  const isIdentified = Boolean(face.name);
                  return (
                    <View key={face.id} style={styles.faceItem}>
                      <TouchableOpacity
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel={
                          isIdentified ? `Open ${face.name}` : 'Open person group'
                        }
                        onPress={() => onOpenPerson?.(face)}
                      >
                        <View
                          style={[
                            styles.faceAvatarWrap,
                            !isIdentified && styles.faceAvatarUnlabeled,
                          ]}
                        >
                          {face.thumbUri ? (
                            <Image
                              source={{ uri: face.thumbUri }}
                              style={styles.faceAvatarImg}
                              resizeMode="cover"
                              fadeDuration={0}
                            />
                          ) : (
                            <Text style={styles.faceAvatarInitial}>
                              {face.name ? face.name.charAt(0).toUpperCase() : '?'}
                            </Text>
                          )}
                        </View>
                      </TouchableOpacity>
                      {face.name ? (
                        <TouchableOpacity
                          activeOpacity={0.75}
                          onPress={() => onOpenPerson?.(face)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${face.name}`}
                        >
                          <Text style={styles.faceNameText} numberOfLines={1}>
                            {face.name}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          style={styles.faceUnknownBtn}
                          activeOpacity={0.75}
                          hitSlop={{ top: 6, bottom: 8, left: 10, right: 10 }}
                          onPress={() => onLabelPerson?.(face)}
                          accessibilityRole="button"
                          accessibilityLabel="Add name"
                        >
                          <Text style={styles.faceUnknownText}>?</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}

        </ScrollView>
      </Animated.View>
    </View>
  );
}

export default MediaViewer;

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.transparent,
  },
  backdrop: {
    backgroundColor: colors.bg,
  },
  photoArea: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.transparent,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  videoContainer: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoPlayOverlayBtn: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceGlass,
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoPlayOverlayTri: {
    width: 0,
    height: 0,
    marginLeft: 4,
    borderTopWidth: 12,
    borderBottomWidth: 12,
    borderLeftWidth: 20,
    borderTopColor: colors.transparent,
    borderBottomColor: colors.transparent,
    borderLeftColor: colors.textPrimary,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingHorizontal: spacing.md,
    zIndex: 30,
  },
  topButton: {
    width: 42,
    height: 42,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceGlass,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toolbarWrapper: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 30,
  },
  stripWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 48,
    zIndex: 29,
  },
  videoControlsWrapper: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 31,
  },
  videoControlsBar: {
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceGlass,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: spacing.md,
  },
  videoCtrlBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoTimeText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.medium,
  },
  stripSlot: {
    width: STRIP_STEP,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripSlotActive: {
    transform: [{ scale: 1.08 }],
  },
  stripThumb: {
    width: 28,
    height: 40,
    borderRadius: 4,
    opacity: 0.72,
    backgroundColor: colors.surface,
  },
  stripThumbActive: {
    width: 32,
    height: 44,
    borderRadius: 5,
    opacity: 1,
    borderWidth: 1.5,
    borderColor: colors.accent,
  },
  stripVideoBadge: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.overlayScrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripVideoTri: {
    width: 0,
    height: 0,
    marginLeft: 2,
    borderTopWidth: 3.5,
    borderBottomWidth: 3.5,
    borderLeftWidth: 6,
    borderTopColor: colors.transparent,
    borderBottomColor: colors.transparent,
    borderLeftColor: colors.textPrimary,
  },
  toolbar: {
    width: '100%',
    maxWidth: 430,
    height: 56,
    borderRadius: 999,
    backgroundColor: colors.surfaceGlass,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 4,
  },
  burstPanelWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingLeft: 16,
    alignItems: 'flex-start',
    zIndex: 26,
    gap: 8,
  },
  burstStripContent: {
    paddingHorizontal: 16,
    gap: 6,
    alignItems: 'center',
  },
  burstThumbWrap: {
    width: 52,
    height: 52,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: colors.surface,
  },
  burstThumbWrapActive: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  burstThumbImg: {
    width: '100%',
    height: '100%',
  },
  burstTogglePill: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(20,20,22,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  motionPill: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 25,
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(20,20,22,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  motionPillText: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  toolbarButton: {
    flex: 1,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  panel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    maxHeight: Math.round(SCREEN_HEIGHT * 0.55),
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingTop: 10,
    paddingHorizontal: spacing.lg,
    paddingBottom: 28,
    overflow: 'hidden',
    zIndex: 40,
  },
  panelGrabber: {
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelGrabberBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderStrong,
  },
  panelScroll: {
    flexGrow: 0,
    maxHeight: Math.round(SCREEN_HEIGHT * 0.55) - 60,
  },
  panelContent: {
    paddingTop: 6,
    paddingBottom: spacing.sm,
  },
  metaSection: {
    marginBottom: spacing.lg,
  },
  metaHeading: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.lineHeight.lg,
    marginBottom: spacing.xxs,
  },
  metaValue: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    lineHeight: 18,
    fontWeight: typography.fontWeight.regular,
    marginBottom: spacing.xxs,
  },
  metaSeparator: {
    color: colors.textMuted,
    opacity: 0.45,
  },
  metaEmptyText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
    paddingVertical: 10,
  },
  mapFrame: {
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: colors.surfaceInset,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
  },
  mapPhotoMarkerWrap: {
    position: 'absolute',
    alignItems: 'center',
  },
  mapPhotoMarker: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.textPrimary,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  mapPhotoMarkerImg: {
    width: '100%',
    height: '100%',
  },
  mapPhotoMarkerTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: colors.transparent,
    borderRightColor: colors.transparent,
    borderTopColor: colors.textPrimary,
    marginTop: -1,
  },
  mapAttribution: {
    position: 'absolute',
    right: 5,
    bottom: 4,
    fontSize: typography.fontSize.xs,
    color: colors.textPrimary,
    backgroundColor: colors.overlayScrim,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
    borderRadius: radii.xs,
    overflow: 'hidden',
  },
  facesRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    paddingVertical: spacing.xs,
  },
  faceItem: {
    alignItems: 'center',
    width: 68,
  },
  faceAvatarWrap: {
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    overflow: 'hidden',
    backgroundColor: colors.surfaceInset,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  faceAvatarUnlabeled: {
    borderStyle: 'dashed',
    borderColor: colors.borderStrong,
  },
  faceAvatarImg: {
    width: '100%',
    height: '100%',
  },
  faceAvatarInitial: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.bold,
  },
  faceNameText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.medium,
    textAlign: 'center',
  },
  faceUnknownBtn: {
    minWidth: 22,
    height: 22,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceInset,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  faceUnknownText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
    textAlign: 'center',
  },
});
