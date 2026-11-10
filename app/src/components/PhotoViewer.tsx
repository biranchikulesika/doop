import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Dimensions,
  Easing,
  Image,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { GalleryNative } from '../native/gallery';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconHeart, IconShare, IconDelete, IconBack, IconMoreVertical } from './Icons';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export type ViewerPhoto = {
  id: number;
  uri: string;
  thumbUri?: string;
  width?: number;
  height?: number;
};

type Metadata = Record<string, unknown>;

type PhotoViewerProps = {
  photos: ViewerPhoto[];
  index: number;
  favorites?: Record<string, boolean>;
  onClose: () => void;
  onShare: (photo: ViewerPhoto, mimeType?: string) => void;
  onHeartToggle: (photo: ViewerPhoto) => void;
  onDelete: (photo: ViewerPhoto) => void;
  onIndexChange?: (i: number) => void;
};

type MetaSection = {
  key: string;
  title: string;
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

function MapPreview({ lat, lon }: { lat: number; lon: number }) {
  const [failed, setFailed] = useState(false);
  const viewW = SCREEN_WIDTH - 32; // inside the panel's 16px padding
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
    <View style={[styles.mapFrame, { width: viewW, height: viewH }]}>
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
            source={{ uri: `https://tile.openstreetmap.org/${MAP_ZOOM}/${t.wx}/${t.wy}.png` }}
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
        style={[
          styles.mapPin,
          { left: viewW / 2 - 9, top: viewH / 2 - 9 },
        ]}
      />
      <Text style={styles.mapAttribution}>© OpenStreetMap</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------

function PhotoViewer({
  photos,
  index,
  favorites,
  onClose,
  onShare,
  onHeartToggle,
  onDelete,
  onIndexChange,
}: PhotoViewerProps) {
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, Math.min(index, photos.length - 1))
  );
  const [meta, setMeta] = useState<Metadata | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [showingMetadata, setShowingMetadata] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [photoTags, setPhotoTags] = useState<Record<number, string[]>>({});
  const [tagDraft, setTagDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);

  // Chrome must clear the status bar / gesture bar on edge-to-edge screens.
  const insets = useSafeAreaInsets();

  // Animated values.
  const photoScale = useRef(new Animated.Value(1)).current;
  const photoTX = useRef(new Animated.Value(0)).current;
  const photoTY = useRef(new Animated.Value(0)).current;
  const panelY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  const chromeOpacity = useRef(new Animated.Value(1)).current;

  // Mirror refs so gesture handlers read live values without re-creating.
  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const panStartTX = useRef(0);
  const panStartTY = useRef(0);
  const panelScrollY = useRef(0);

  // Latest render values, readable from the (created-once) responders.
  const latest = useRef({
    photos,
    currentIndex,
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
    showingMetadata,
    metaMime: meta ? strVal(meta.mimeType) : null,
    onClose,
    onShare,
    onHeartToggle,
    onDelete,
    onIndexChange,
  };

  const currentPhoto: ViewerPhoto | undefined = photos[currentIndex];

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
    (duration = 180) => {
      scaleRef.current = 1;
      txRef.current = 0;
      tyRef.current = 0;
      Animated.parallel([
        Animated.timing(photoScale, {
          toValue: 1,
          duration,
          useNativeDriver: true,
        }),
        Animated.timing(photoTX, { toValue: 0, duration, useNativeDriver: true }),
        Animated.timing(photoTY, { toValue: 0, duration, useNativeDriver: true }),
      ]).start();
    },
    [photoScale, photoTX, photoTY]
  );

  const settlePan = useCallback(() => {
    clampOffsets(scaleRef.current);
    Animated.parallel([
      Animated.timing(photoTX, {
        toValue: txRef.current,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.timing(photoTY, {
        toValue: tyRef.current,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }, [clampOffsets, photoTX, photoTY]);

  const goTo = useCallback(
    (i: number) => {
      const list = latest.current.photos;
      if (i < 0 || i >= list.length) return;
      photoScale.stopAnimation();
      photoTX.stopAnimation();
      photoTY.stopAnimation();
      scaleRef.current = 1;
      txRef.current = 0;
      tyRef.current = 0;
      photoScale.setValue(1);
      photoTX.setValue(0);
      photoTY.setValue(0);
      setCurrentIndex(i);
      latest.current.onIndexChange?.(i);
    },
    [photoScale, photoTX, photoTY]
  );

  const handleDoubleTap = useCallback(
    (pageX: number, pageY: number) => {
      if (scaleRef.current > 1.05) {
        resetZoom(200);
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
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(photoTX, {
          toValue: txRef.current,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(photoTY, {
          toValue: tyRef.current,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [clampOffsets, resetZoom, photoScale, photoTX, photoTY]
  );

  // ---- Metadata panel ------------------------------------------------------
  const openMetadata = useCallback(() => {
    setMenuOpen(false);
    if (latest.current.showingMetadata) return;
    setShowingMetadata(true);
    panelY.stopAnimation();
    chromeOpacity.stopAnimation();
    Animated.parallel([
      Animated.timing(panelY, {
        toValue: 0,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(chromeOpacity, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start();
  }, [panelY, chromeOpacity]);

  const closeMetadata = useCallback(() => {
    panelY.stopAnimation();
    chromeOpacity.stopAnimation();
    Animated.parallel([
      Animated.timing(panelY, {
        toValue: SCREEN_HEIGHT,
        duration: 260,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(chromeOpacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setShowingMetadata(false);
    });
  }, [panelY, chromeOpacity]);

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
              gesture.mode = 'vertical';
            }
          }

          if (gesture.mode === 'nav') {
            const { photos: list, currentIndex: i } = latest.current;
            const atEdge =
              (gs.dx > 0 && i === 0) || (gs.dx < 0 && i === list.length - 1);
            photoTX.setValue(atEdge ? gs.dx * 0.3 : gs.dx);
          } else if (gesture.mode === 'pan') {
            txRef.current = panStartTX.current + gs.dx;
            tyRef.current = panStartTY.current + gs.dy;
            clampOffsets(scaleRef.current);
            photoTX.setValue(txRef.current);
            photoTY.setValue(tyRef.current);
          }
          // 'vertical' and 'pinch' decide on release / keep scaling above.
        },
        onPanResponderRelease: (evt, gs) => {
          const { mode } = gesture;

          if (mode === 'pinch') {
            gesture.pinchDist = 0;
            if (scaleRef.current < 1.05) resetZoom(180);
            else settlePan();
            return;
          }

          if (mode === 'undecided') {
            // Tap: second tap within the window zooms.
            const now = Date.now();
            if (now - gesture.lastTap < 280) {
              gesture.lastTap = 0;
              handleDoubleTap(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
            } else {
              gesture.lastTap = now;
            }
            return;
          }

          if (mode === 'nav') {
            const { photos: list, currentIndex: i } = latest.current;
            const passed =
              Math.abs(gs.dx) > 56 || Math.abs(gs.vx) > 0.7;
            let target = -1;
            if (passed && gs.dx < 0 && i < list.length - 1) target = i + 1;
            else if (passed && gs.dx > 0 && i > 0) target = i - 1;
            if (target >= 0) goTo(target);
            else {
              txRef.current = 0;
              Animated.timing(photoTX, {
                toValue: 0,
                duration: 180,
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
            if (gs.dy < -50 || gs.vy < -0.6) openMetadata();
            else if (gs.dy > 50 || gs.vy > 0.6) closeMetadata();
          }
        },
        onPanResponderTerminate: () => {
          if (gesture.mode === 'nav' || gesture.mode === 'pan') {
            txRef.current = gesture.mode === 'nav' ? 0 : txRef.current;
            if (gesture.mode === 'nav') photoTX.setValue(0);
            else settlePan();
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
              duration: 200,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }).start();
        },
        onPanResponderTerminate: () => {
          Animated.timing(panelY, {
            toValue: 0,
            duration: 200,
            useNativeDriver: true,
          }).start();
        },
      }),
    [panelY, closeMetadata]
  );

  // ---- Android back: close panel first, then the viewer -------------------
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (latest.current.showingMetadata) {
        closeMetadata();
        return true;
      }
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [closeMetadata, onClose, menuOpen]);

  // ---- Toolbar actions -----------------------------------------------------
  const handleHeart = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onHeartToggle(photo);
  }, []);

  const handleShare = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onShare(photo, latest.current.metaMime ?? undefined);
  }, []);

  const handleDelete = useCallback(() => {
    const photo = latest.current.photos[latest.current.currentIndex];
    if (photo) latest.current.onDelete(photo);
  }, []);

  // ---- Metadata sections ---------------------------------------------------
  const sections = useMemo<MetaSection[]>(() => {
    const out: MetaSection[] = [];
    if (!meta) return out;

    const dateMs = numVal(meta.dateTimeMs);
    if (dateMs && dateMs > 0) {
      const line = formatDateTime(dateMs);
      if (line) out.push({ key: 'date', title: 'DATE AND TIME', lines: [line] });
    }

    const filename = strVal(meta.name);
    if (filename) out.push({ key: 'file', title: 'FILENAME', lines: [filename] });

    const make = strVal(meta.cameraMake);
    const model = strVal(meta.cameraModel);
    let camera: string | null = null;
    if (model) {
      camera =
        make && !model.toLowerCase().includes(make.toLowerCase())
          ? `${capitalizeWords(make)} ${model}`
          : model;
    } else if (make) {
      camera = capitalizeWords(make);
    }
    if (camera) out.push({ key: 'camera', title: 'CAMERA', lines: [camera] });

    const lens = strVal(meta.lens);
    const focal = numVal(meta.focalLength);
    const lensLine = lens
      ? focal && focal > 0
        ? `${lens} · ${formatFocal(focal)}`
        : lens
      : focal && focal > 0
      ? formatFocal(focal)
      : null;
    if (lensLine) out.push({ key: 'lens', title: 'LENS', lines: [lensLine] });

    // File details: "2.84 MB · 2296×4080 · 9MP"
    const fileParts: string[] = [];
    const fileSize = numVal(meta.fileSize);
    const w = numVal(meta.width);
    const h = numVal(meta.height);
    if (fileSize && fileSize > 0) fileParts.push(formatFileSize(fileSize));
    if (w && h && w > 0 && h > 0) {
      fileParts.push(`${w}×${h}`);
      fileParts.push(`${Math.max(1, Math.round((w * h) / 1e6))}MP`);
    }
    if (fileParts.length > 0) {
      out.push({ key: 'details', title: 'FILE DETAILS', lines: [fileParts.join(' · ')] });
    }

    // Camera settings: "ISO 80 · 27mm · 0.0 EV · F1.8 · 1/100 s"
    const settingParts: string[] = [];
    const iso = numVal(meta.iso);
    if (iso && iso > 0) settingParts.push(`ISO ${Math.round(iso)}`);
    if (focal && focal > 0) settingParts.push(formatFocal(focal));
    const ev = numVal(meta.exposure);
    if (ev !== null) settingParts.push(`${ev.toFixed(1)} EV`);
    const aperture = numVal(meta.aperture);
    if (aperture && aperture > 0) settingParts.push(`F${aperture.toFixed(1)}`);
    const shutter = numVal(meta.exposureTime);
    if (shutter && shutter > 0) settingParts.push(formatShutter(shutter));
    if (settingParts.length > 0) {
      out.push({
        key: 'settings',
        title: 'CAMERA SETTINGS',
        lines: [settingParts.join(' · ')],
      });
    }

    // Location: only when the file actually has GPS.
    const lat = numVal(meta.gpsLat);
    const lon = numVal(meta.gpsLon);
    if (lat !== null && lon !== null && (lat !== 0 || lon !== 0)) {
      const address = strVal(meta.gpsAddress) ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      out.push({
        key: 'location',
        title: 'LOCATION',
        lines: [address],
        map: { lat, lon },
      });
    }

    return out;
  }, [meta]);

  const currentTags = (currentPhoto && photoTags[currentPhoto.id]) || [];

  const commitTag = useCallback(() => {
    const v = tagDraft.trim();
    const photo = latest.current.photos[latest.current.currentIndex];
    if (!v || !photo) return;
    setPhotoTags(prev => ({
      ...prev,
      [photo.id]: [...(prev[photo.id] || []), v],
    }));
    setTagDraft('');
  }, [tagDraft]);

  const chromeHidden = showingMetadata;

  if (!currentPhoto) return null;

  return (
    <View style={[StyleSheet.absoluteFillObject, styles.wrapper]}>
      {/* Photo + chrome ------------------------------------------------- */}
      <View
        style={styles.photoArea}
        pointerEvents="box-none"
        {...photoPan.panHandlers}
      >
        <Animated.Image
          source={{ uri: currentPhoto.uri }}
          style={{
            width: '100%',
            height: '100%',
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

        {/* Top bar: back (left), three-dot overflow menu (right) */}
        <Animated.View
          style={[
            styles.topBar,
            { opacity: chromeOpacity, paddingTop: insets.top + 8 },
          ]}
          pointerEvents={chromeHidden ? 'none' : 'box-none'}
        >
          <TouchableOpacity
            style={styles.topButton}
            activeOpacity={0.7}
            onPress={onClose}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Back"
            accessibilityRole="button"
          >
            <IconBack size={22} color="#ffffff" strokeWidth={2.2} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.topButton}
            activeOpacity={0.7}
            onPress={() => setMenuOpen(v => !v)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="More options"
            accessibilityRole="button"
          >
            <IconMoreVertical size={22} color="#ffffff" />
          </TouchableOpacity>
        </Animated.View>

        {/* Bottom toolbar: dark rounded pill, 3 icon buttons */}
        <Animated.View
          style={[styles.toolbar, { opacity: chromeOpacity }]}
          pointerEvents={chromeHidden ? 'none' : 'box-none'}
        >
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
              size={25}
              color={
                favorites && favorites[String(currentPhoto.id)]
                  ? '#FF3B30'
                  : '#ffffff'
              }
              strokeWidth={2}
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
            <IconShare size={23} color="#ffffff" strokeWidth={2} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.toolbarButton}
            activeOpacity={0.6}
            onPress={handleDelete}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityLabel="Delete"
            accessibilityRole="button"
          >
            <IconDelete size={23} color="#ffffff" strokeWidth={2} />
          </TouchableOpacity>
        </Animated.View>

        {/* Overflow menu */}
        {menuOpen && (
          <TouchableOpacity
            style={[styles.menuScrim, { paddingTop: insets.top + 56 }]}
            activeOpacity={1}
            onPress={() => setMenuOpen(false)}
          >
            <View style={styles.menuCard}>
              <TouchableOpacity
                style={styles.menuItem}
                activeOpacity={0.7}
                onPress={() => {
                  setMenuOpen(false);
                  openMetadata();
                }}
              >
                <Text style={styles.menuItemText}>Details</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        )}
      </View>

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
                <Text style={styles.metaSectionTitle}>{section.title}</Text>
                {section.map ? (
                  <MapPreview lat={section.map.lat} lon={section.map.lon} />
                ) : null}
                {section.lines.map((line, i) => (
                  <Text key={i} style={styles.metaValue}>
                    {line}
                  </Text>
                ))}
              </View>
            ))
          )}

          {/* Tags */}
          <View style={styles.metaSection}>
            <Text style={styles.metaSectionTitle}>TAGS</Text>
            <View style={styles.tagsRow}>
              {currentTags.map(t => (
                <View key={t} style={styles.tagChip}>
                  <Text style={styles.tagChipText}>{t}</Text>
                </View>
              ))}
              {addingTag ? (
                <TextInput
                  style={styles.tagInput}
                  value={tagDraft}
                  onChangeText={setTagDraft}
                  placeholder="Tag name"
                  placeholderTextColor="#6c7078"
                  autoFocus
                  autoCapitalize="words"
                  returnKeyType="done"
                  onSubmitEditing={commitTag}
                  onBlur={() => {
                    if (!tagDraft.trim()) setAddingTag(false);
                  }}
                />
              ) : (
                <TouchableOpacity
                  style={[styles.tagChip, styles.tagAddChip]}
                  activeOpacity={0.7}
                  onPress={() => setAddingTag(true)}
                >
                  <Text style={styles.tagAddText}>Add tag</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </ScrollView>
      </Animated.View>
    </View>
  );
}

export default PhotoViewer;

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: '#000000',
  },
  photoArea: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingHorizontal: 12,
    zIndex: 30,
  },
  topButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(20, 22, 32, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  toolbar: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 30,
    backgroundColor: 'rgba(22, 24, 32, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.10)',
    zIndex: 30,
  },
  toolbarButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuScrim: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 60,
    paddingTop: 60,
    paddingHorizontal: 12,
    alignItems: 'flex-end',
  },
  menuCard: {
    backgroundColor: 'rgba(28, 30, 38, 0.97)',
    borderRadius: 14,
    paddingVertical: 4,
    minWidth: 148,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 12,
  },
  menuItem: {
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  menuItemText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '500',
  },
  panel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    maxHeight: Math.round(SCREEN_HEIGHT * 0.55),
    backgroundColor: '#0a0a0b',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 10,
    paddingHorizontal: 16,
    paddingBottom: 28,
    overflow: 'hidden',
    zIndex: 40,
    elevation: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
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
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  panelScroll: {
    flexGrow: 0,
    maxHeight: Math.round(SCREEN_HEIGHT * 0.55) - 60,
  },
  panelContent: {
    paddingTop: 6,
    paddingBottom: 8,
  },
  metaSection: {
    marginBottom: 20,
  },
  metaSectionTitle: {
    color: '#8e8e93',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
    marginBottom: 8,
  },
  metaValue: {
    color: '#f2f2f7',
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '500',
    marginBottom: 2,
  },
  metaEmptyText: {
    color: '#8e8e93',
    fontSize: 14,
    paddingVertical: 10,
  },
  mapFrame: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#15171d',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    marginBottom: 10,
  },
  mapPin: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 3,
    borderColor: '#ffffff',
    backgroundColor: '#FF3B30',
  },
  mapAttribution: {
    position: 'absolute',
    right: 5,
    bottom: 4,
    fontSize: 9,
    color: 'rgba(255, 255, 255, 0.8)',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: 'hidden',
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  tagChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  tagChipText: {
    color: '#e5e5ea',
    fontSize: 13,
    fontWeight: '500',
  },
  tagAddChip: {
    backgroundColor: 'transparent',
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderStyle: 'dashed',
  },
  tagAddText: {
    color: '#0A84FF',
    fontSize: 13,
    fontWeight: '600',
  },
  tagInput: {
    minWidth: 120,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    color: '#ffffff',
    fontSize: 13,
  },
});
