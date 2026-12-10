/**
 * Samsung Gallery — Consumer Edition
 * Minimal, elegant, human-centered UI matching Samsung One UI & Apple Photos standards.
 * Zero engineering jargon, zero technical badges. Just a pure consumer photo gallery.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Dimensions,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
  Animated,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
  initialWindowMetrics,
} from 'react-native-safe-area-context';

import { GalleryNative, type GalleryImage, type DecodedImage } from './src/native/gallery';
import { facesIn, releaseSessions } from './src/ml/ort';
import { type ViewerFacePerson } from './src/components/PhotoViewer';
const PhotoViewer = React.lazy(() => import('./src/components/PhotoViewer'));
const idKeyExtractor = (item: { id: string }) => item.id;
import { colors, radii, spacing, typography, webGlass } from './src/theme/tokens';
import { Dialog } from './src/ui';
import {
  ensureClusters,
  findAmbiguousPair,
  forgetImages,
  indexNewImages,
  invalidateClusterCache,
  loadState,
  maybeReclusterExact,
  namePerson,
  people,
  resolvePersonMatch,
  staleImageIds,
  THRESHOLD,
  type MergeVerdict,
  type Person,
  type Persisted,
} from './src/index/galleryIndex';

import {
  IconPictures,
  IconPeople,
  IconPerson,
  IconAlbums,
  IconSearch,
  IconMenu,
  IconClose,
  IconBack,
  IconHeart,
  IconCamera,
  IconLandscape,
  IconArrowUp,
} from './src/components/Icons';

type MainTab = 'pictures' | 'people' | 'albums';

type Status =
  | { kind: 'idle' }
  | { kind: 'scanning'; done: number; total: number }
  | { kind: 'error'; message: string };

type PhotoItem = {
  id: number;
  uri: string;
  thumbUri?: string;
  width?: number;
  height?: number;
  dateTaken?: number;
  location?: string;
  mediaType?: 'image' | 'video';
  durationMs?: number;
};

const GRID_ZOOM_LEVELS = [2, 3, 4, 6, 8, 12] as const;
type DateGranularity = 'day' | 'week' | 'month' | 'year';

type GallerySectionHeaderItem = {
  type: 'header';
  id: string;
  title: string;
  subtitle?: string;
  count: number;
  timestamp?: number;
};

type GallerySectionRowItem = {
  type: 'row';
  id: string;
  photos: PhotoItem[];
  columns: number;
  rowHeight?: number;
  tileWidths?: number[];
};

type GallerySectionItem = GallerySectionHeaderItem | GallerySectionRowItem;

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const GRID_GAP = 1.5;
const PICTURE_ITEM_SIZE_4 = (SCREEN_WIDTH - GRID_GAP * 3) / 4;
const PICTURE_ITEM_SIZE_3 = (SCREEN_WIDTH - GRID_GAP * 2) / 3;
const EMPTY_NAMES: string[] = [];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const DAY_NAMES = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'
];

const FULL_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const SHORT_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function formatScrubberLabel(
  ts: number | undefined,
  fallbackTitle: string,
  granularity: DateGranularity,
): string {
  if (!ts || ts <= 0) return fallbackTitle;
  const d = new Date(ts);
  if (isNaN(d.getTime())) return fallbackTitle;
  const nowYear = new Date().getFullYear();
  const yr = d.getFullYear();
  const mo = d.getMonth();
  const dt = d.getDate();

  if (granularity === 'year') {
    return String(yr);
  }
  if (granularity === 'month') {
    return `${FULL_MONTH_NAMES[mo]} ${yr}`;
  }
  if (granularity === 'week') {
    const dow = (d.getDay() + 6) % 7;
    const ws = new Date(yr, mo, dt - dow);
    const we = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 6);
    if (ws.getFullYear() !== we.getFullYear()) {
      return `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} ${ws.getFullYear()} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]} ${we.getFullYear()}`;
    }
    if (ws.getMonth() === we.getMonth()) {
      return ws.getFullYear() === nowYear
        ? `${ws.getDate()} – ${we.getDate()} ${MONTH_NAMES[ws.getMonth()]}`
        : `${ws.getDate()} – ${we.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} ${ws.getFullYear()}`;
    }
    return ws.getFullYear() === nowYear
      ? `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]}`
      : `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]} ${ws.getFullYear()}`;
  }
  return yr === nowYear
    ? `${dt} ${MONTH_NAMES[mo]}`
    : `${dt} ${SHORT_MONTH_NAMES[mo]} ${yr}`;
}

function groupPhotosByDate(
  photos: PhotoItem[],
  columns: number,
  granularity: DateGranularity = 'day',
  containerWidth: number = SCREEN_WIDTH,
  alreadySorted: boolean = false
): GallerySectionItem[] {
  if (!photos || photos.length === 0) return [];

  // Sort photos newest first by dateTaken unless caller already sorted.
  const sorted = alreadySorted
    ? photos
    : [...photos].sort((a, b) => {
        const da = a.dateTaken || 0;
        const db = b.dateTaken || 0;
        if (db !== da) return db - da;
        return b.id - a.id;
      });

  const now = new Date();
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth();
  const nowDate = now.getDate();

  const yesterday = new Date(now.getTime() - 86400000);
  const yestYear = yesterday.getFullYear();
  const yestMonth = yesterday.getMonth();
  const yestDate = yesterday.getDate();

  const nowDow = (now.getDay() + 6) % 7;
  const thisWeekStart = new Date(nowYear, nowMonth, nowDate - nowDow);
  const lastWeekStart = new Date(nowYear, nowMonth, nowDate - nowDow - 7);

  type Group = {
    key: string;
    timestamp: number;
    photos: PhotoItem[];
  };

  const groupsMap = new Map<string, Group>();
  const groupsList: Group[] = [];

  for (const photo of sorted) {
    let key = 'unknown';
    let ts = 0;
    if (photo.dateTaken && photo.dateTaken > 0) {
      const d = new Date(photo.dateTaken);
      if (!isNaN(d.getTime())) {
        ts = photo.dateTaken;
        if (granularity === 'year') {
          key = `Y_${d.getFullYear()}`;
        } else if (granularity === 'month') {
          key = `M_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        } else if (granularity === 'week') {
          const dow = (d.getDay() + 6) % 7;
          const ws = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
          key = `W_${ws.getFullYear()}-${String(ws.getMonth() + 1).padStart(2, '0')}-${String(ws.getDate()).padStart(2, '0')}`;
        } else {
          key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
      }
    }

    let g = groupsMap.get(key);
    if (!g) {
      g = { key, timestamp: ts, photos: [] };
      groupsMap.set(key, g);
      groupsList.push(g);
    }
    g.photos.push(photo);
  }

  const result: GallerySectionItem[] = [];

  for (let gIndex = 0; gIndex < groupsList.length; gIndex++) {
    const g = groupsList[gIndex];
    let title = 'Photos';
    let subtitle: string | undefined;

    if (g.key === 'unknown') {
      title = 'Photos';
      subtitle = undefined;
    } else {
      const d = new Date(g.timestamp);
      const yr = d.getFullYear();
      const mo = d.getMonth();
      const dt = d.getDate();
      const dayName = DAY_NAMES[d.getDay()];

      if (granularity === 'year') {
        title = String(yr);
      } else if (granularity === 'month') {
        title = yr === nowYear ? FULL_MONTH_NAMES[mo] : `${FULL_MONTH_NAMES[mo]} ${yr}`;
      } else if (granularity === 'week') {
        const dow = (d.getDay() + 6) % 7;
        const ws = new Date(yr, mo, dt - dow);
        const we = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + 6);
        if (
          ws.getFullYear() === thisWeekStart.getFullYear() &&
          ws.getMonth() === thisWeekStart.getMonth() &&
          ws.getDate() === thisWeekStart.getDate()
        ) {
          title = 'This week';
        } else if (
          ws.getFullYear() === lastWeekStart.getFullYear() &&
          ws.getMonth() === lastWeekStart.getMonth() &&
          ws.getDate() === lastWeekStart.getDate()
        ) {
          title = 'Last week';
        } else if (ws.getFullYear() === nowYear && we.getFullYear() === nowYear) {
          title = `${ws.getDate()} ${MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${MONTH_NAMES[we.getMonth()]}`;
        } else {
          title = `${ws.getDate()} ${MONTH_NAMES[ws.getMonth()]} ${ws.getFullYear()}`;
        }
      } else {
        const isToday = yr === nowYear && mo === nowMonth && dt === nowDate;
        const isYesterday = yr === yestYear && mo === yestMonth && dt === yestDate;
        const isCurrentYear = yr === nowYear;

        if (isToday) {
          title = 'Today';
        } else if (isYesterday) {
          title = 'Yesterday';
        } else if (isCurrentYear) {
          title = `${dayName}, ${dt} ${MONTH_NAMES[mo]}`;
        } else {
          title = `${dt} ${MONTH_NAMES[mo]} ${yr}`;
        }
      }
    }

    // Add Section Header
    result.push({
      type: 'header',
      id: `sec_hdr_${g.key}`,
      title,
      subtitle,
      count: g.photos.length,
      timestamp: g.timestamp,
    });

    // Chunk photos into rows.
    // When zoomed in (< 4 columns), pack photos into smart balanced justified
    // rows (1, 2, or 3 photos per row) that fill 100% of row width with zero
    // trailing right-side gap and avoid awkward 3+1 remainders.
    if (columns < 4 && containerWidth > 0) {
      const targetHeight =
        columns === 2
          ? Math.round(containerWidth * 0.52)
          : Math.round(containerWidth * 0.36);
      const maxRowHeight =
        columns === 2
          ? Math.round(containerWidth * 0.72)
          : Math.round(containerWidth * 0.52);
      const maxPerRow = 3;

      const getAr = (ph: PhotoItem) =>
        ph.width && ph.height && ph.width > 0 && ph.height > 0
          ? Math.max(0.45, Math.min(2.4, ph.width / ph.height))
          : 1;

      const rawRows: { start: number; photos: PhotoItem[]; ars: number[] }[] = [];
      let rowStart = 0;
      let rowPhotos: PhotoItem[] = [];
      let rowArs: number[] = [];
      let sumAr = 0;

      for (let i = 0; i < g.photos.length; i++) {
        const ph = g.photos[i];
        const ar = getAr(ph);
        rowPhotos.push(ph);
        rowArs.push(ar);
        sumAr += ar;

        const availW = containerWidth - GRID_GAP * (rowPhotos.length - 1);
        const remainingAfter = g.photos.length - 1 - i;
        // Avoid leaving 1 lonely item after a 3-item row by splitting 2+2 when 2 remain.
        const shouldSplitBalanced = rowPhotos.length === 2 && remainingAfter === 2;
        if (
          shouldSplitBalanced ||
          availW / sumAr <= targetHeight ||
          rowPhotos.length >= maxPerRow
        ) {
          rawRows.push({ start: rowStart, photos: rowPhotos, ars: rowArs });
          rowStart = i + 1;
          rowPhotos = [];
          rowArs = [];
          sumAr = 0;
        }
      }
      if (rowPhotos.length > 0) {
        rawRows.push({ start: rowStart, photos: rowPhotos, ars: rowArs });
      }

      // If the final two rows ended up 3 + 1, rebalance into 2 + 2.
      if (rawRows.length >= 2) {
        const last = rawRows[rawRows.length - 1];
        const prev = rawRows[rawRows.length - 2];
        if (last.photos.length === 1 && prev.photos.length === 3) {
          const movedPhoto = prev.photos.pop()!;
          const movedAr = prev.ars.pop()!;
          last.photos.unshift(movedPhoto);
          last.ars.unshift(movedAr);
          last.start = prev.start + 2;
        }
      }

      for (const r of rawRows) {
        const availW = containerWidth - GRID_GAP * (r.photos.length - 1);
        const totalAr = r.ars.reduce((acc, v) => acc + v, 0);
        const rowHeight = Math.max(
          90,
          Math.min(maxRowHeight, Math.round(availW / totalAr))
        );
        const tileWidths: number[] = [];
        let usedW = 0;
        for (let k = 0; k < r.photos.length; k++) {
          const isLast = k === r.photos.length - 1;
          const w = isLast
            ? Math.max(40, availW - usedW)
            : Math.max(40, Math.round((availW * r.ars[k]) / totalAr));
          tileWidths.push(w);
          usedW += w;
        }
        result.push({
          type: 'row',
          id: `sec_row_${g.key}_${r.start}`,
          photos: r.photos,
          columns,
          rowHeight,
          tileWidths,
        });
      }
    } else {
      for (let i = 0; i < g.photos.length; i += columns) {
        result.push({
          type: 'row',
          id: `sec_row_${g.key}_${i}`,
          photos: g.photos.slice(i, i + columns),
          columns,
        });
      }
    }
  }

  return result;
}

/**
 * Cheap structural comparison of two MediaStore listings. The background sync
 * re-lists the whole gallery every 25 s; when nothing changed we keep the old
 * array identity so `filteredPictures` / `groupPhotosByDate` / the FlatList
 * all stay memoized instead of rebuilding a 6000-photo grid every tick.
 */
function sameGallery(a: GalleryImage[], b: GalleryImage[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].dateTaken !== b[i].dateTaken) return false;
  }
  return true;
}

const DateSectionHeader = React.memo(function DateSectionHeader({
  item,
}: {
  item: GallerySectionHeaderItem;
}) {
  return (
    <View style={styles.dateSectionHeader}>
      <Text style={styles.dateSectionTitle} numberOfLines={1}>
        {item.title}
      </Text>
      {item.subtitle ? (
        <Text style={styles.dateSectionSubtitle} numberOfLines={1}>
          {item.subtitle}
        </Text>
      ) : null}
    </View>
  );
});

function formatVideoDuration(durationMs?: number): string {
  const totalSec = Math.max(0, Math.round((durationMs || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

type GalleryPhotoRowProps = {
  item: GallerySectionRowItem;
  itemSize: number;
  gap: number;
  onPress: (p: PhotoItem) => void;
};

const GalleryPhotoRow = React.memo(function GalleryPhotoRow({
  item,
  itemSize,
  gap,
  onPress,
}: GalleryPhotoRowProps) {
  return (
    <View style={[styles.galleryRow, { gap, marginBottom: gap }]}>
      {item.photos.map((photo, idx) => {
        const tileWidth = item.tileWidths?.[idx] ?? itemSize;
        const tileHeight = item.rowHeight ?? itemSize;
        return (
          <TouchableOpacity
            key={photo.id}
            style={{ width: tileWidth, height: tileHeight }}
            activeOpacity={0.85}
            onPress={() => onPress(photo)}
          >
            <Image
              source={{ uri: photo.thumbUri || photo.uri }}
              style={styles.pictureImage}
              fadeDuration={0}
              resizeMode="cover"
            />
            {photo.mediaType === 'video' && (
              <View style={styles.videoBadge}>
                <View style={styles.videoPlayTri} />
                <Text style={styles.videoDurationText}>
                  {formatVideoDuration(photo.durationMs)}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
});

type PhotoTileProps = {
  item: PhotoItem;
  onPress: (item: PhotoItem) => void;
};

const PhotoTile = React.memo(function PhotoTile({ item, onPress }: PhotoTileProps) {
  return (
    <TouchableOpacity
      style={styles.pictureItem}
      activeOpacity={0.85}
      onPress={() => onPress(item)}
    >
      <Image
        source={{ uri: item.thumbUri || item.uri }}
        style={styles.pictureImage}
        fadeDuration={0}
      />
      {item.mediaType === 'video' && (
        <View style={styles.videoBadge}>
          <View style={styles.videoPlayTri} />
          <Text style={styles.videoDurationText}>
            {formatVideoDuration(item.durationMs)}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
});

type PersonGridCardProps = {
  item: Person;
  thumb?: string;
  cardWidth: number;
  cardHeight: number;
  onSelect: (p: Person) => void;
  onRename: (p: Person) => void;
};

const PersonGridCard = React.memo(function PersonGridCard({
  item,
  thumb,
  cardWidth,
  cardHeight,
  onSelect,
  onRename,
}: PersonGridCardProps) {
  return (
    <View style={[styles.personGridItem, { width: cardWidth }]}>
      <TouchableOpacity
        style={[styles.avatarContainer, { width: cardWidth, height: cardHeight }]}
        activeOpacity={0.8}
        onPress={() => onSelect(item)}
      >
        {thumb ? (
          <Image source={{ uri: thumb }} style={styles.personAvatar} resizeMode="cover" fadeDuration={0} />
        ) : (
          <View style={[styles.personAvatar, styles.avatarPlaceholder]}>
            <Text style={[styles.avatarInitial, styles.personAvatarInitial]}>
              {item.name ? item.name.charAt(0).toUpperCase() : '?'}
            </Text>
          </View>
        )}
        {item.name ? (
          <TouchableOpacity
            activeOpacity={0.65}
            onPress={e => {
              e.stopPropagation?.();
              onRename(item);
            }}
            hitSlop={{ top: 6, bottom: 6, left: 10, right: 10 }}
            style={styles.personCardOverlay}
          >
            <Text style={styles.personNameText} numberOfLines={1}>
              {item.name}
            </Text>
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>
    </View>
  );
});

function GalleryMain() {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const albumCardWidth = (windowWidth - 32 - 10 * 2) / 3;
  const personCardWidth = Math.floor((windowWidth - 24 - 10 * 2) / 3);
  const personCardHeight = Math.round(personCardWidth * (4 / 3));
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? (StatusBar.currentHeight || 44) : 0
  );
  const bottomInset = insets.bottom;
  const heroHeight = Math.min(200, Math.max(130, Math.round(windowHeight * 0.22)));
  const contentTopPadding = heroHeight;

  const [activeMainTab, setActiveMainTab] = useState<MainTab>('pictures');
  const searchOriginTabRef = useRef<MainTab>('pictures');
  const [state, setState] = useState<Persisted>({ images: [], labels: {} });
  const [dbPeople, setDbPeople] = useState<Person[] | null>(null);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryImage[]>([]);

  // Full-screen photo viewer (SCREEN 3): the list being browsed + position.
  const [previewPhotos, setPreviewPhotos] = useState<
    { id: number; uri: string; thumbUri?: string }[]
  >([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  // Per-photo favorite heart in the viewer, persisted separately from person
  // favorites (keyed by photo id as a string so JSON round-trips unchanged).
  const [photoFavorites, setPhotoFavorites] = useState<Record<string, boolean>>({});
  // Delete asks for confirmation first; the pending photo drives the dialog.
  const [pendingDelete, setPendingDelete] = useState<{ id: number; uri: string } | null>(null);

  // Overflow menu in the top-right corner. One anchored dropdown panel with a
  // single Settings entry; tapping anywhere outside dismisses it.
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsRef = useRef<Record<string, string>>({});
  const stopIndexingRef = useRef(false);
  const isIndexingRunningRef = useRef(false);
  const resumeNeededRef = useRef(false);
  const galleryPhotosRef = useRef<GalleryImage[]>([]);
  const lastMediaFingerprintRef = useRef<string | null>(null);
  const isScrollingRef = useRef(false);
  const deferredAiStateRef = useRef<Persisted | null>(null);
  // Throttle for the scanning indicator: one setState per photo over a
  // 6000-photo pass is hundreds of renders a minute of pure progress-bar churn.
  const lastProgressAtRef = useRef(0);

  // Search & Favorites
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(['Portraits', 'Favorites']);
  // Navigation overlay fade state (menu/detail overlays shrink the nav toward
  const searchComposerInputRef = useRef<TextInput>(null);

  useEffect(() => {
    (async () => {
      try {
        const raw = await GalleryNative.readText('recent_searches.json');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setRecentSearches(parsed);
          }
        }
      } catch (e) {
        console.warn('Failed to load recent searches', e);
      }
    })();
  }, []);

  const saveRecentSearches = useCallback((searches: string[]) => {
    setRecentSearches(searches);
    GalleryNative.writeText('recent_searches.json', JSON.stringify(searches)).catch(() => {});
  }, []);

  const addRecentSearch = useCallback(
    (term: string) => {
      const trimmed = term.trim();
      if (!trimmed) return;
      setRecentSearches(prev => {
        const next = [trimmed, ...prev.filter(t => t.toLowerCase() !== trimmed.toLowerCase())].slice(0, 10);
        saveRecentSearches(next);
        return next;
      });
    },
    [saveRecentSearches]
  );

  const removeRecentSearch = useCallback(
    (term: string) => {
      setRecentSearches(prev => {
        const next = prev.filter(t => t !== term);
        saveRecentSearches(next);
        return next;
      });
    },
    [saveRecentSearches]
  );

  const clearAllRecentSearches = useCallback(() => {
    saveRecentSearches([]);
  }, [saveRecentSearches]);

  const [keyboardOffset, setKeyboardOffset] = useState(0);

  useEffect(() => {
    const onShow = (e: any) => {
      const h = e?.endCoordinates?.height || 0;
      const screenY = e?.endCoordinates?.screenY;
      const winHeight = Dimensions.get('window').height;
      const offset = screenY != null && winHeight > screenY ? (winHeight - screenY) : h;
      setKeyboardOffset(offset > 0 ? offset : h);
    };
    const onHide = () => {
      setKeyboardOffset(0);
    };

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const changeEvent = Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidChangeFrame';

    const showSub = Keyboard.addListener(showEvent, onShow);
    const hideSub = Keyboard.addListener(hideEvent, onHide);
    const changeSub = Keyboard.addListener(changeEvent, onShow);

    return () => {
      showSub.remove();
      hideSub.remove();
      changeSub.remove();
    };
  }, []);

  const handleOpenSearchScreen = useCallback(() => {
    searchOriginTabRef.current = activeMainTab;
    setMenuOpen(false);
    setIsSearchActive(true);
  }, [activeMainTab]);

  const handleCloseSearchScreen = useCallback(() => {
    Keyboard.dismiss();
    setIsSearchActive(false);
    setSearchQuery('');
    setActiveMainTab(searchOriginTabRef.current);
  }, []);

  useEffect(() => {
    if (isSearchActive) {
      const timer = setTimeout(() => {
        searchComposerInputRef.current?.focus();
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [isSearchActive]);

  const handleSelectSearchTerm = useCallback(
    (term: string) => {
      setSearchQuery(term);
      addRecentSearch(term);
    },
    [addRecentSearch]
  );

  // Navigation & Overlays
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<{ id: string; title: string; photos: PhotoItem[] } | null>(null);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const nameDraftRef = useRef('');
  const [nameHeroUri, setNameHeroUri] = useState<string | null>(null);
  // Declared before the back-handler effect below so it can be a real dependency.
  const closeNameScreen = useCallback(() => {
    Keyboard.dismiss();
    setEditingPerson(null);
    setNameDraft('');
    nameDraftRef.current = '';
    setNameHeroUri(null);
  }, []);

  // Large face crop for the naming screen hero. The grid thumbnail is a 240px
  // crop, far too small to fill this screen, so re-crop the anchor photo.
  useEffect(() => {
    if (!editingPerson) {
      setNameHeroUri(null);
      return;
    }
    let cancelled = false;
    setNameHeroUri(thumbs[editingPerson.id] || null);
    (async () => {
      const anchor =
        editingPerson.photos.find(ph => `${ph.imageId}:${ph.faceIndex}` === editingPerson.id) ??
        editingPerson.photos[0];
      if (!anchor) return;
      try {
        const uri = await GalleryNative.cropThumbnail(
          anchor.imageId,
          pad(anchor.bbox),
          720
        );
        if (!cancelled && uri) setNameHeroUri(uri);
      } catch {
        // Fall back to the grid thumbnail if the high-res crop fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingPerson, thumbs]);

  const isInsideDetail = Boolean(
    previewPhotos.length > 0 || selectedPerson || selectedAlbum || isSearchActive
  );

  // Pinch-to-zoom grid state for Pictures tab:
  // 2 (editorial collage), 3 (compact collage), 4 (default), 6 (weekly), 8 (monthly), 12 (yearly).
  const { width: winWidth } = useWindowDimensions();
  const [gridZoomIndex, setGridZoomIndex] = useState<number>(2);
  const [isPinchingGrid, setIsPinchingGrid] = useState(false);
  const pinchGridRef = useRef({ active: false, startDist: 0, wheelCooldown: 0 });
  const gridPinchOpacity = useRef(new Animated.Value(1)).current;

  const picturesColumns = GRID_ZOOM_LEVELS[gridZoomIndex];
  const picturesGranularity: DateGranularity =
    picturesColumns <= 4
      ? 'day'
      : picturesColumns === 6
      ? 'week'
      : picturesColumns === 8
      ? 'month'
      : 'year';
  const picturesTileSize = useMemo(() => {
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return (w - GRID_GAP * (picturesColumns - 1)) / picturesColumns;
  }, [winWidth, picturesColumns]);

  const stepGridZoom = useCallback(
    (delta: -1 | 1) => {
      setGridZoomIndex(prev => {
        const next = Math.max(0, Math.min(GRID_ZOOM_LEVELS.length - 1, prev + delta));
        if (next !== prev) {
          gridPinchOpacity.setValue(0.86);
          Animated.timing(gridPinchOpacity, {
            toValue: 1,
            duration: 140,
            useNativeDriver: true,
          }).start();
        }
        return next;
      });
    },
    [gridPinchOpacity]
  );

  // Navigation overlay fade state (detail overlays shrink the nav toward
  // the bottom). The dedicated full-screen search screen hides the dock while
  // it is open; only the bottom dock retains this animation.
  const navAnim = useRef(new Animated.Value(isInsideDetail ? 0 : 1)).current;

  useEffect(() => {
    Animated.timing(navAnim, {
      toValue: isInsideDetail ? 0 : 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [isInsideDetail, navAnim]);

  // ---- Pull-to-reveal stretchy section header ----
  // The big section title stays hidden while browsing and only slides back into
  // view when the user drags the content down from the very top.
  const sectionTitle =
    activeMainTab === 'people'
      ? 'People'
      : activeMainTab === 'albums'
      ? 'Albums'
      : 'Pictures';
  const scrollY = useRef(new Animated.Value(0)).current;
  const heroFadeDistance = 48;
  const headerTranslateY = scrollY.interpolate({
    inputRange: [0, heroFadeDistance],
    outputRange: [0, -24],
    extrapolate: 'clamp',
  });
  const headerOpacity = scrollY.interpolate({
    inputRange: [0, heroFadeDistance],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const headerScale = scrollY.interpolate({
    inputRange: [-48, 0, heroFadeDistance],
    outputRange: [1.04, 1, 0.95],
    extrapolate: 'clamp',
  });
  const onMainScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: Platform.OS !== 'web',
      }),
    [scrollY]
  );

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubberDate, setScrubberDate] = useState('');
  const picturesListRef = useRef<any>(null);
  const scrubberY = useRef(new Animated.Value(0)).current;
  const scrubberOpacity = useRef(new Animated.Value(0)).current;
  const isScrubbingRef = useRef(false);
  const currentScrubberYRef = useRef(0);
  const startScrubberYRef = useRef(0);
  const lastScrubberDateRef = useRef('');
  const scrubberHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrubberTrackHeight = Math.max(
    120,
    windowHeight - (topInset + 56) - (Math.max(bottomInset, 12) + 84) - 42
  );
  const scrubberTrackRef = useRef(scrubberTrackHeight);
  scrubberTrackRef.current = scrubberTrackHeight;

  const scrubberVisibleRef = useRef(false);

  const scheduleScrubberHide = useCallback(() => {
    if (scrubberHideTimerRef.current) clearTimeout(scrubberHideTimerRef.current);
    scrubberHideTimerRef.current = setTimeout(() => {
      if (!isScrubbingRef.current) {
        scrubberVisibleRef.current = false;
        Animated.timing(scrubberOpacity, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }).start();
      }
    }, 1100);
  }, [scrubberOpacity]);

  useEffect(() => {
    scrollY.setValue(0);
  }, [activeMainTab, scrollY]);

  const handleTabPress = useCallback(
    (tab: MainTab) => {
      if (tab !== activeMainTab) {
        setMenuOpen(false);
        setActiveMainTab(tab);
      }
    },
    [activeMainTab]
  );

  // Android hardware back button handler
  useEffect(() => {
    const onBack = () => {
      if (editingPerson) {
        closeNameScreen();
        return true;
      }
      if (previewPhotos.length > 0) {
        setPreviewPhotos([]);
        setPreviewIndex(0);
        return true;
      }
      if (selectedPerson) {
        setSelectedPerson(null);
        return true;
      }
      if (selectedAlbum) {
        setSelectedAlbum(null);
        return true;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (isSearchActive) {
        handleCloseSearchScreen();
        return true;
      }
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [
    editingPerson,
    previewPhotos.length,
    selectedPerson,
    selectedAlbum,
    isSearchActive,
    menuOpen,
    handleCloseSearchScreen,
    closeNameScreen,
  ]);

  const grant = useCallback(async () => {
    if (Platform.OS === 'web') return true;
    if (Platform.OS !== 'android') {
      setStatus({ kind: 'error', message: 'Supported on Android and Web.' });
      return false;
    }
    const granted = await GalleryNative.requestPermission();
    if (!granted) {
      setStatus({ kind: 'error', message: 'Photo access is needed to show photos.' });
      return false;
    }
    return true;
  }, []);

  // Gentle background indexing: runs at a relaxed pace, saves progress frequently, stops on background
  const startGentleIndexing = useCallback(async () => {
    if (isIndexingRunningRef.current) {
      resumeNeededRef.current = true;
      return;
    }
    isIndexingRunningRef.current = true;

    try {
      do {
        resumeNeededRef.current = false;
        stopIndexingRef.current = false;

        if (Platform.OS === 'android') {
          let newFacesSinceCluster = 0;
          let processed = 0;
          let pendingBatch = await GalleryNative.getPendingFaceJobsDb(50);

          while (pendingBatch.length > 0 && !stopIndexingRef.current) {
            for (let i = 0; i < pendingBatch.length; i++) {
              while (isScrollingRef.current && !stopIndexingRef.current) {
                await new Promise(r => setTimeout(r, 120));
              }
              if (stopIndexingRef.current) break;

              const g = pendingBatch[i];
              processed++;
              setStatus({ kind: 'scanning', done: processed, total: processed + pendingBatch.length - i - 1 });

              try {
                const { rgba, width, height } = await GalleryNative.decodeImage(g.id);
                const faces = await facesIn(rgba, width, height);
                await GalleryNative.saveFaceObservationsDb(
                  g.id,
                  faces.map(f => ({
                    bbox: f.bbox.map(v => Math.round(v)) as [number, number, number, number],
                    score: f.score,
                    kps: f.kps,
                  })),
                  faces.map(f => f.embedding),
                );
                newFacesSinceCluster += faces.length;

                if (newFacesSinceCluster >= 32) {
                  newFacesSinceCluster = 0;
                  await GalleryNative.clusterFromDb(THRESHOLD);
                  const freshPeople = await GalleryNative.getPeopleFromDb();
                  if (!isScrollingRef.current) setDbPeople(freshPeople);
                }

                let pauseMs = processed % 20 === 0 ? 1500 : 250;
                if (processed % 20 === 0) {
                  try {
                    const health = await GalleryNative.getDeviceHealth();
                    if (!health.isCharging && health.batteryPct < 15) {
                      stopIndexingRef.current = true;
                      break;
                    }
                    if (health.thermalStatus >= 2) {
                      pauseMs = 3500;
                    }
                  } catch {
                    // Ignore health check errors.
                  }
                }
                await new Promise(r => setTimeout(r, pauseMs));
              } catch (err: any) {
                await GalleryNative.failFaceJobDb(g.id, err?.message ?? 'index_failed').catch(() => {});
                await new Promise(r => setTimeout(r, 200));
              }
            }
            if (stopIndexingRef.current) break;
            pendingBatch = await GalleryNative.getPendingFaceJobsDb(50);
          }

          if (newFacesSinceCluster > 0) {
            await GalleryNative.clusterFromDb(THRESHOLD);
            const freshPeople = await GalleryNative.getPeopleFromDb();
            setDbPeople(freshPeople);
          }
          if (pendingBatch.length === 0) {
            releaseSessions().catch(() => {});
          }
          setStatus({ kind: 'idle' });
          continue;
        }

        const loaded = await loadState();
        setState(prev => (prev.images === loaded.images ? prev : loaded));

        // Check fast MediaStore fingerprint before doing a full MediaStore scan.
        let fp: string | null = null;
        try {
          fp = await GalleryNative.getMediaFingerprint();
        } catch {
          fp = null;
        }

        let gallery = galleryPhotosRef.current;
        const fpChanged = !fp || fp !== lastMediaFingerprintRef.current || gallery.length === 0;
        if (fpChanged) {
          gallery = await GalleryNative.listImages();
          if (fp) lastMediaFingerprintRef.current = fp;
          galleryPhotosRef.current = gallery;
          setGalleryPhotos(prev => (sameGallery(prev, gallery) ? prev : gallery));
          GalleryNative.writeText('gallery_cache.json', JSON.stringify(gallery.slice(0, 120))).catch(() => {});
        }

        const stale = staleImageIds(loaded, gallery);
        let currentState = loaded;
        if (stale.length > 0) {
          currentState = await forgetImages(loaded, stale);
          setState(currentState);
        }

        // Check how many photos need indexing (newest first) — skip videos
        const known = new Set(currentState.images.map(i => i.id));
        const pendingPhotos = gallery.filter(g => g.mediaType !== 'video' && !known.has(g.id));

        if (pendingPhotos.length > 0) {
          setStatus({ kind: 'scanning', done: 0, total: pendingPhotos.length });
          lastProgressAtRef.current = Date.now();
          currentState = await indexNewImages(
            currentState,
            (done, total) => {
              const now = Date.now();
              if (done === 1 || done === total || now - lastProgressAtRef.current >= 300) {
                lastProgressAtRef.current = now;
                setStatus({ kind: 'scanning', done, total });
              }
            },
            intermediate => {
              if (isScrollingRef.current) {
                deferredAiStateRef.current = intermediate;
              } else {
                deferredAiStateRef.current = null;
                setState(intermediate);
              }
            },
            () => stopIndexingRef.current,
            gallery,
            () => isScrollingRef.current,
          );
          deferredAiStateRef.current = null;
          setState(currentState);
        }

        // Release ONNX Runtime sessions once all pending photos are indexed.
        const remainingAfter = gallery.filter(
          g => g.mediaType !== 'video' && !new Set(currentState.images.map(i => i.id)).has(g.id)
        );
        if (remainingAfter.length === 0) {
          releaseSessions().catch(() => {});
        }

        // Close each pass with at most ONE exact average-linkage re-cluster
        // (chunked off the render path), folding the faces that were attached
        // incrementally during the scan back into true library-wide grouping.
        // This runs the whole gallery, with no photo-count cap.
        const refreshed = await maybeReclusterExact(currentState);
        if (refreshed !== currentState) {
          currentState = refreshed;
          setState(refreshed);
        }
        setStatus({ kind: 'idle' });
      } while (resumeNeededRef.current && !stopIndexingRef.current);
    } catch (e: any) {
      console.warn('Background sync error', e);
      setStatus({ kind: 'idle' });
    } finally {
      isIndexingRunningRef.current = false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1. Instant cached first paint so cold launch never shows an empty state.
      try {
        const cachedRaw = await GalleryNative.readText('gallery_cache.json');
        if (cachedRaw && !cancelled) {
          const cached = JSON.parse(cachedRaw);
          if (Array.isArray(cached) && cached.length > 0 && galleryPhotosRef.current.length === 0) {
            galleryPhotosRef.current = cached;
            setGalleryPhotos(cached);
          }
        }
      } catch {
        // Ignore corrupt cache.
      }

      // 2. Paginated discovery: fetch first 100 items immediately, then load the full
      // library in a single pass after a short breather so thumbnails & taps stay instant.
      try {
        const first = await GalleryNative.listImagesPage(100, 0);
        if (!cancelled && Array.isArray(first.items) && first.items.length > 0) {
          galleryPhotosRef.current = first.items;
          setGalleryPhotos(prev => (sameGallery(prev, first.items) ? prev : first.items));
          GalleryNative.writeText('gallery_cache.json', JSON.stringify(first.items.slice(0, 120))).catch(() => {});
        }
        if (first.hasMore && !cancelled) {
          await new Promise(r => setTimeout(r, 250));
          const all = await GalleryNative.listImages();
          if (!cancelled && Array.isArray(all) && all.length > 0) {
            galleryPhotosRef.current = all;
            setGalleryPhotos(prev => (sameGallery(prev, all) ? prev : all));
          }
        }
        try {
          lastMediaFingerprintRef.current = await GalleryNative.getMediaFingerprint();
        } catch {
          // Ignore fingerprint error.
        }
      } catch (e) {
        console.warn('Fast photo listing error', e);
      }
    })();

    (async () => {
      try {
        if (Platform.OS === 'android') {
          const mig = await GalleryNative.syncMediaAndMigrate();
          let ppl = await GalleryNative.getPeopleFromDb();
          if (ppl.length === 0 && mig.facesImported > 0) {
            await GalleryNative.clusterFromDb(THRESHOLD);
            ppl = await GalleryNative.getPeopleFromDb();
          }
          if (!cancelled) setDbPeople(ppl);
        } else {
          const initial = await loadState();
          if (initial && initial.images.length > 0) {
            setState(initial);
            if (!initial.clusters || initial.clusters.length === 0) {
              setTimeout(() => {
                ensureClusters(initial)
                  .then(warmed => setState(warmed))
                  .catch(e => console.warn('Deferred ensureClusters error', e));
              }, 600);
            }
          }
        }
      } catch (e) {
        console.warn('Failed to load initial state', e);
      }
      try {
        const cachedThumbs = await GalleryNative.readText('thumbs.json');
        if (cachedThumbs) {
          const parsed = JSON.parse(cachedThumbs);
          if (parsed && typeof parsed === 'object') {
            thumbsRef.current = { ...parsed, ...thumbsRef.current };
            setThumbs(prev => ({ ...parsed, ...prev }));
          }
        }
      } catch (e) {
        console.warn('Failed to load cached thumbs.json', e);
      }
      try {
        const rawFavs = await GalleryNative.readText('favorites.json');
        if (rawFavs) {
          const parsed = JSON.parse(rawFavs);
          if (parsed && typeof parsed === 'object') {
            setFavorites(parsed);
          }
        }
      } catch (e) {
        console.warn('Failed to load favorites.json', e);
      }
      try {
        const rawPhotoFavs = await GalleryNative.readText('photo_favorites.json');
        if (rawPhotoFavs) {
          const parsed = JSON.parse(rawPhotoFavs);
          if (parsed && typeof parsed === 'object') {
            setPhotoFavorites(parsed);
          }
        }
      } catch (e) {
        console.warn('Failed to load photo_favorites.json', e);
      }
      try {
        const ok = await grant();
        if (ok) {
          // Let initial UI & visible thumbnails settle before starting background ONNX inference.
          await new Promise(r => setTimeout(r, 2000));
          await startGentleIndexing();
        }
      } catch (e) {
        console.error('[DOOP_APP] Exception in grant/startGentleIndexing:', e);
      }
    })();
  }, [grant, startGentleIndexing]);

  // AppState listener: pause/resume the gentle indexer, but never schedule a
  // full `listImages` + clustering pass on every 'active' tick. `listImages`
  // queries MediaStore for every photo in the library, so it's a per-frame
  // app-wide GC/malloc/IO surge that makes every tab feel like it's hovering
  // the spinner for a second.
  //
  // Instead: (1) do one initial pass, and (2) walk the gallery id list each
  // tick, index anything not already used, and skip everything that is. This
  // turns a full re-scan into a single Set.has() per photo.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        stopIndexingRef.current = false;
        // Resume only completes a paused pass; it does not start a new one.
        if (!isIndexingRunningRef.current && previewPhotos.length === 0) {
          void startGentleIndexing();
        }
      } else if (nextAppState === 'background') {
        stopIndexingRef.current = true;
        releaseSessions().catch(() => {});
      }
    });

    // Walk new/changed photos every 25s while the app is foregrounded, but
    // only index what we have not seen yet. This is O(ns) per album just to
    // decide there is nothing new to do, instead of re-listing and
    // re-clustering the whole library on every tick.
    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      if (isIndexingRunningRef.current || previewPhotos.length > 0) return;
      void startGentleIndexing();
    }, 25000);

    return () => {
      stopIndexingRef.current = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [startGentleIndexing, previewPhotos.length]);

  // Pause background face indexing while viewing a photo/video fullscreen so
  // playback and swiping stay 100% smooth and cool, then resume when closed.
  useEffect(() => {
    if (previewPhotos.length > 0) {
      stopIndexingRef.current = true;
    } else if (AppState.currentState === 'active' && !isIndexingRunningRef.current) {
      stopIndexingRef.current = false;
      void startGentleIndexing();
    }
  }, [previewPhotos.length, startGentleIndexing]);

  const allPeople = useMemo(
    () => (Platform.OS === 'android' ? (dbPeople ?? []) : state ? people(state) : []),
    [dbPeople, state],
  );

  // Load avatar thumbnails gently without clogging the JS bridge or freezing UI
  useEffect(() => {
    if (allPeople.length === 0) return;
    let cancelled = false;

    // Load thumbnails for people who do not yet have one cached
    const missing = allPeople.filter(p => !thumbsRef.current[p.id]);
    if (missing.length === 0) return;

    (async () => {
      const pendingBatch: Record<string, string> = {};
      for (const p of missing) {
        if (cancelled) break;
        if (thumbsRef.current[p.id]) continue;
        const anchor = p.photos.find(ph => `${ph.imageId}:${ph.faceIndex}` === p.id) ?? p.photos[0];
        if (!anchor) continue;
        try {
          // maxEdge=240 ensures the face crop is sharp and detailed while decoding in under 2ms
          const uri = await GalleryNative.cropThumbnail(anchor.imageId, pad(anchor.bbox), 240);
          if (uri) {
            thumbsRef.current[p.id] = uri;
            pendingBatch[p.id] = uri;
            if (Object.keys(pendingBatch).length >= 4) {
              const toFlush = { ...pendingBatch };
              setThumbs(prev => ({ ...prev, ...toFlush }));
              Object.keys(pendingBatch).forEach(k => delete pendingBatch[k]);
              GalleryNative.writeText('thumbs.json', JSON.stringify(thumbsRef.current)).catch(() => {});
            }
          }
          await new Promise(r => setTimeout(r, 8));
        } catch (e) {
          console.warn('Thumbnail failed', e);
        }
      }
      if (Object.keys(pendingBatch).length > 0) {
        const toFlush = { ...pendingBatch };
        setThumbs(prev => ({ ...prev, ...toFlush }));
        GalleryNative.writeText('thumbs.json', JSON.stringify(thumbsRef.current)).catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [allPeople]);

  // Synchronize selectedPerson if new photos/names are indexed in the background
  useEffect(() => {
    if (selectedPerson) {
      const updated = allPeople.find(
        p => p.id === selectedPerson.id || p.photos.some(ph => `${ph.imageId}:${ph.faceIndex}` === selectedPerson.id)
      );
      if (updated && (updated.photos.length !== selectedPerson.photos.length || updated.name !== selectedPerson.name)) {
        setSelectedPerson(updated);
      }
    }
  }, [allPeople, selectedPerson]);

  // Precomputed lookup map for lightning-fast 4-column pictures grid rendering
  const photoIdToNames = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const p of allPeople) {
      if (!p.name) continue;
      for (const ph of p.photos) {
        const existing = map.get(ph.imageId);
        if (existing) {
          if (!existing.includes(p.name)) existing.push(p.name);
        } else {
          map.set(ph.imageId, [p.name]);
        }
      }
    }
    return map;
  }, [allPeople]);

  const filteredPeople = useMemo(() => {
    const matched = searchQuery.trim()
      ? allPeople.filter(p =>
          p.name
            ? p.name.toLowerCase().includes(searchQuery.toLowerCase())
            : 'unnamed'.includes(searchQuery.toLowerCase())
        )
      : allPeople;

    // Named people float to the top so labels stay visible above the unnamed
    // clusters. Within each band the existing order (largest cluster first) holds.
    return matched.every(p => p.name)
      ? matched
      : [
          ...matched.filter(p => p.name),
          ...matched.filter(p => !p.name),
        ];
  }, [allPeople, searchQuery]);

  // Auto-generated albums (Camera, Favorites, Group Photos, Portraits,
  // Scenery). These are real collections: tapping one on the Albums tab opens
  // that album's own photo grid. Favorites unions the person stars and the
  // viewer hearts, so anything the user has marked lands in one place.
  type AlbumItem = {
    id: string;
    title: string;
    count: number;
    iconType: string;
    cover?: string;
    photos: PhotoItem[];
  };

  const albumsContent = useMemo(() => {
    if (!state) return null;
    const allDisplayImages = galleryPhotos.length > 0 ? galleryPhotos : state.images;
    const groupPhotos = state.images.filter(img => (img.faces?.length || 0) >= 2);
    const soloPhotos = state.images.filter(img => (img.faces?.length || 0) === 1);
    const favImageIds = new Set<number>();
    for (const p of allPeople) {
      if (favorites[p.id]) {
        for (const ph of p.photos) {
          favImageIds.add(ph.imageId);
        }
      }
    }
    for (const [key, on] of Object.entries(photoFavorites)) {
      if (on) favImageIds.add(Number(key));
    }
    const favPhotos = allDisplayImages.filter(img => favImageIds.has(img.id));
    const otherPhotos = state.images.filter(img => (img.faces?.length || 0) === 0);
    const coverUri = (img?: { id: number; uri: string; thumbUri?: string }) =>
      img?.thumbUri || (img?.id && Platform.OS === 'android' ? `content://com.app.gallery.thumb/${img.id}` : img?.uri);
    const items: AlbumItem[] = [
      { id: 'camera', title: 'Camera', count: allDisplayImages.length, iconType: 'camera', cover: coverUri(allDisplayImages[0]), photos: allDisplayImages },
      { id: 'favorites', title: 'Favorites', count: favPhotos.length, iconType: 'star', cover: coverUri(favPhotos[0]), photos: favPhotos },
      { id: 'groups', title: 'Group Photos', count: groupPhotos.length, iconType: 'groups', cover: coverUri(groupPhotos[0]), photos: groupPhotos },
      { id: 'portraits', title: 'Portraits', count: soloPhotos.length, iconType: 'solo', cover: coverUri(soloPhotos[0]), photos: soloPhotos },
      { id: 'scenery', title: 'Scenery', count: otherPhotos.length, iconType: 'scenery', cover: coverUri(otherPhotos[0]), photos: otherPhotos },
    ];
    return { items, allDisplayImages, groupPhotos, soloPhotos, favPhotos, otherPhotos };
  }, [state, galleryPhotos, allPeople, favorites, photoFavorites]);

  const filteredPictures = useMemo<
    | PhotoItem[]
    | GallerySectionRowItem
    | AlbumItem
    | null
  >(() => {
    const list = galleryPhotos.length > 0 ? galleryPhotos : state?.images || [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    if (q === 'unnamed') {
      const unnamedFaceImageIds = new Set<number>();
      for (const p of allPeople) {
        if (!p.name) {
          for (const ph of p.photos) {
            unnamedFaceImageIds.add(ph.imageId);
          }
        }
      }
      return list.filter(item => unnamedFaceImageIds.has(item.id));
    }
    const byName = list.filter(item => {
      const names = photoIdToNames.get(item.id) || [];
      return names.some(n => n.toLowerCase().includes(q));
    });
    if (byName.length > 0) return byName;
    const matchingAlbum = albumsContent?.items.find(
      a => a.title.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
    );
    if (matchingAlbum) return matchingAlbum;
    return null;
  }, [galleryPhotos, state, searchQuery, photoIdToNames, albumsContent, allPeople]);

  const suggestedTerms = useMemo(() => {
    const suggestions: string[] = [];
    const named = allPeople.filter(p => !!p.name).map(p => p.name as string);
    named.slice(0, 4).forEach(n => {
      if (!suggestions.includes(n)) suggestions.push(n);
    });
    const categories = ['Portraits', 'Favorites', 'Group Photos', 'Scenery', 'Camera'];
    categories.forEach(c => {
      if (!suggestions.includes(c)) suggestions.push(c);
    });
    return suggestions.slice(0, 8);
  }, [allPeople]);

  const getSuggestionIcon = useCallback(
    (term: string) => {
      const lower = term.toLowerCase().trim();
      const person = allPeople.find(p => p.name && p.name.toLowerCase() === lower);
      if (person && thumbs[person.id]) {
        return (
          <Image
            source={{ uri: thumbs[person.id] }}
            style={{ width: 14, height: 14, borderRadius: 7 }}
            fadeDuration={0}
          />
        );
      }
      if (lower === 'favorites') return <IconHeart size={11} color={colors.textPrimary} />;
      if (lower === 'camera') return <IconCamera size={11} color={colors.textMuted} />;
      if (lower === 'portraits') return <IconPerson size={11} color={colors.textMuted} />;
      if (lower === 'group photos') return <IconPeople size={11} color={colors.textMuted} />;
      if (lower === 'scenery') return <IconLandscape size={11} color={colors.textMuted} />;
      if (lower === 'unnamed' || person) return <IconPerson size={11} color={colors.textMuted} />;
      return <IconSearch size={10} color={colors.textMuted} />;
    },
    [allPeople, thumbs]
  );

  // Open the full-screen photo viewer on a grid tap. The viewer browses the
  // list that was visible when it opened, so swipe left/right walks it.
  const ROW_HEIGHT = Math.round(PICTURE_ITEM_SIZE_4 + GRID_GAP);
  const getPictureItemLayout = useCallback(
    (_: any, index: number) => ({
      length: ROW_HEIGHT,
      offset: contentTopPadding + ROW_HEIGHT * Math.floor(index / 4),
      index,
    }),
    [ROW_HEIGHT, contentTopPadding]
  );

  const handleOpenRename = (p: Person) => {
    const currentName = p.name || '';
    nameDraftRef.current = currentName;
    setNameDraft(currentName);
    setEditingPerson(p);
  };

  /** Existing names in the library, most-used first, excluding the one being edited. */
  const renameSuggestions = useMemo(() => {
    if (!editingPerson) return [];
    const currentId = editingPerson.id;
    const counts = new Map<string, { count: number; photoCount: number }>();
    for (const p of allPeople) {
      if (p.id === currentId || !p.name) continue;
      const key = p.name.trim();
      if (!key) continue;
      const prev = counts.get(key);
      if (prev) prev.count += 1;
      else counts.set(key, { count: 1, photoCount: p.photos.length });
    }
    return [...counts.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 6)
      .map(([name]) => name);
  }, [allPeople, editingPerson]);

  /** Apply a suggestion immediately - no need to tap Save afterwards. */
  const handlePickSuggestion = useCallback(
    (name: string) => {
      nameDraftRef.current = name;
      setNameDraft(name);
    },
    []
  );

  // Rename the label only. It is a cheap local write and the clustered
  // person objects are reused (their `name` field is derived in `people()`
  // from the label map), so re-rendering the whole app for a saved name is
  // wasteful. Mark the label as being set so the People list can fade out
  // that one row instead of diffing the entire list of people.
  const [savingLabel, setSavingLabel] = useState(false);

  const handleSaveRename = async (explicitText?: string) => {
    if (!state || !editingPerson) return;
    const raw = typeof explicitText === 'string' ? explicitText : nameDraftRef.current;
    const trimmed = (raw || '').trim();
    if (!trimmed || savingLabel) return;

    const targetPerson = editingPerson;
    const targetId = editingPerson.id;

    // Immediately dismiss screen and keyboard for snappy consumer UX.
    closeNameScreen();

    setSavingLabel(true);
    try {
      if (Platform.OS === 'android') {
        await GalleryNative.setPersonNameDb(targetId, trimmed);
        const freshPeople = await GalleryNative.getPeopleFromDb();
        setDbPeople(freshPeople);
      } else if (state) {
        const next = await namePerson(state, targetId, trimmed, targetPerson);
        setState(next);
      }
      if (selectedPerson) {
        const isMatch =
          selectedPerson.id === targetId ||
          selectedPerson.photos.some(p => `${p.imageId}:${p.faceIndex}` === targetId);
        if (isMatch) {
          setSelectedPerson({ ...selectedPerson, name: trimmed || null });
        }
      }
    } finally {
      setSavingLabel(false);
    }
  };

  const toggleFavorite = useCallback((personId: string) => {
    setFavorites(prev => {
      const next = {
        ...prev,
        [personId]: !prev[personId],
      };
      GalleryNative.writeText('favorites.json', JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const favoritePeople = useMemo(() => {
    return allPeople.filter(p => favorites[p.id]);
  }, [allPeople, favorites]);

  // Faces the app found but never got a name for. Surfaced as a single
  // "Review unnamed people" shortcut in Settings instead of a whole screen.
  const unnamedPeopleCount = useMemo(() => allPeople.filter(p => !p.name).length, [allPeople]);

  const indexedImageMap = useMemo(
    () => new Map((state?.images || []).map(im => [im.id, im])),
    [state?.images]
  );

  const photoMetaMap = useMemo(() => {
    const map = new Map<number, { dateTaken?: number; uri: string; thumbUri?: string; location?: string }>();
    for (const img of state?.images || []) {
      map.set(img.id, {
        dateTaken: img.dateTaken,
        uri: img.uri,
        location: img.location,
      });
    }
    for (const g of galleryPhotos) {
      map.set(g.id, {
        dateTaken: g.dateTaken,
        uri: g.uri,
        thumbUri: g.thumbUri,
        location: g.location,
      });
    }
    return map;
  }, [state?.images, galleryPhotos]);

  const normalizedPictures = useMemo<PhotoItem[]>(() => {
    // `filteredPictures` may be a single item (PhotoItem / AlbumItem /
    // GallerySectionRowItem) or an array of PhotoItem when the search matched a
    // Settings category by title/id (e.g. "Camera", "Favorites"). It may also
    // be null when nothing matches.
    const flatten = (item: PhotoItem | GallerySectionRowItem | AlbumItem | null | PhotoItem[]): PhotoItem[] => {
      if (item === null || item === undefined) return [];
      if (Array.isArray(item)) return item;
      if ('photos' in item) return item.photos || [];
      // No `photos` field: only `PhotoItem` lacks `photos`, so `item` is a
      // `PhotoItem` here.
      return [item as PhotoItem];
    };
    const items = flatten(filteredPictures);
    const mapped = items.map(item => ({
      id: item.id,
      uri: item.uri,
      thumbUri: (item as any).thumbUri || (Platform.OS === 'android' ? `content://com.app.gallery.thumb/${item.id}` : item.uri),
      width: item.width,
      height: item.height,
      dateTaken: item.dateTaken,
      location: (item as any).location,
      mediaType: item.mediaType,
      durationMs: item.durationMs,
    }));
    return mapped.sort((a, b) => {
      const da = a.dateTaken || 0;
      const db = b.dateTaken || 0;
      if (db !== da) return db - da;
      return b.id - a.id;
    });
  }, [filteredPictures]);

  const picturesSectionItems = useMemo(() => {
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return groupPhotosByDate(normalizedPictures, picturesColumns, picturesGranularity, w, true);
  }, [normalizedPictures, picturesColumns, picturesGranularity, winWidth]);

  const picturesLayout = useMemo(() => {
    const offsets = new Array<number>(picturesSectionItems.length);
    const lengths = new Array<number>(picturesSectionItems.length);
    const headerTitles = new Array<string>(picturesSectionItems.length);
    const headerTimestamps = new Array<number>(picturesSectionItems.length);
    const yearOffsets: { year: number; offsetY: number }[] = [];
    const seenYears = new Set<number>();
    let y = 0;
    let currentHeader = '';
    let currentTs = 0;
    for (let i = 0; i < picturesSectionItems.length; i++) {
      const it = picturesSectionItems[i];
      if (it.type === 'header') {
        currentHeader = it.title;
        currentTs = it.timestamp ?? 0;
        if (currentTs > 0) {
          const yr = new Date(currentTs).getFullYear();
          if (!seenYears.has(yr)) {
            seenYears.add(yr);
            yearOffsets.push({ year: yr, offsetY: y });
          }
        }
      }
      headerTitles[i] = currentHeader;
      headerTimestamps[i] = currentTs;
      const len =
        it.type === 'header'
          ? 48
          : Math.round((it.rowHeight ?? picturesTileSize) + GRID_GAP);
      offsets[i] = y;
      lengths[i] = len;
      y += len;
    }
    return {
      offsets,
      lengths,
      headerTitles,
      headerTimestamps,
      yearOffsets,
      totalHeight: y + contentTopPadding + 110,
    };
  }, [picturesSectionItems, picturesTileSize, contentTopPadding]);

  const scrubberYearMarkers = useMemo(() => {
    const maxScroll = Math.max(1, picturesLayout.totalHeight - windowHeight);
    if (maxScroll <= 1 || picturesLayout.yearOffsets.length === 0) return [];
    const markers: { year: number; top: number }[] = [];
    const MIN_YEAR_GAP = 26;
    let lastTop = -MIN_YEAR_GAP;
    for (const item of picturesLayout.yearOffsets) {
      const scrollTarget = item.offsetY === 0 ? 0 : item.offsetY + contentTopPadding;
      const ratio = Math.max(0, Math.min(1, scrollTarget / maxScroll));
      const top = ratio * scrubberTrackHeight;
      if (top - lastTop >= MIN_YEAR_GAP) {
        markers.push({ year: item.year, top });
        lastTop = top;
      }
    }
    return markers;
  }, [picturesLayout, windowHeight, scrubberTrackHeight, contentTopPadding]);

  const picturesLayoutRef = useRef(picturesLayout);
  picturesLayoutRef.current = picturesLayout;
  const windowHeightRef = useRef(windowHeight);
  windowHeightRef.current = windowHeight;

  const getDateAtScrollOffset = useCallback((offsetY: number): string => {
    const { offsets, headerTitles, headerTimestamps } = picturesLayoutRef.current;
    if (offsets.length === 0) return '';
    const adj = Math.max(0, offsetY - contentTopPadding);
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offsets[mid] <= adj) lo = mid;
      else hi = mid - 1;
    }
    return formatScrubberLabel(
      headerTimestamps[lo],
      headerTitles[lo] || '',
      picturesGranularity,
    );
  }, [contentTopPadding, picturesGranularity]);

  const onPicturesScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: Platform.OS !== 'web',
        listener: (e: any) => {
          if (isScrubbingRef.current) return;
          const y = e?.nativeEvent?.contentOffset?.y ?? 0;
          const maxScroll = Math.max(
            1,
            picturesLayoutRef.current.totalHeight - windowHeightRef.current
          );
          if (maxScroll <= 1) return;
          const ratio = Math.max(0, Math.min(1, y / maxScroll));
          const nextY = ratio * scrubberTrackRef.current;
          currentScrubberYRef.current = nextY;
          scrubberY.setValue(nextY);
          if (y > 40) {
            if (!scrubberVisibleRef.current) {
              scrubberVisibleRef.current = true;
              scrubberOpacity.setValue(1);
            }
            scheduleScrubberHide();
          }
        },
      }),
    [scrollY, scrubberY, scrubberOpacity, scheduleScrubberHide]
  );

  const scrubberPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          if (scrubberHideTimerRef.current) clearTimeout(scrubberHideTimerRef.current);
          isScrubbingRef.current = true;
          setIsScrubbing(true);
          scrubberOpacity.setValue(1);
          startScrubberYRef.current = currentScrubberYRef.current;
          const maxScroll = Math.max(
            1,
            picturesLayoutRef.current.totalHeight - windowHeightRef.current
          );
          const ratio = Math.max(
            0,
            Math.min(1, currentScrubberYRef.current / Math.max(1, scrubberTrackRef.current))
          );
          const title = getDateAtScrollOffset(ratio * maxScroll);
          lastScrubberDateRef.current = title;
          setScrubberDate(title);
        },
        onPanResponderMove: (_evt, gs) => {
          const trackH = Math.max(1, scrubberTrackRef.current);
          const nextY = Math.max(0, Math.min(trackH, startScrubberYRef.current + gs.dy));
          currentScrubberYRef.current = nextY;
          scrubberY.setValue(nextY);
          const maxScroll = Math.max(
            1,
            picturesLayoutRef.current.totalHeight - windowHeightRef.current
          );
          const scrollOffset = (nextY / trackH) * maxScroll;
          picturesListRef.current?.scrollToOffset({
            offset: scrollOffset,
            animated: false,
          });
          const title = getDateAtScrollOffset(scrollOffset);
          if (title !== lastScrubberDateRef.current) {
            lastScrubberDateRef.current = title;
            setScrubberDate(title);
          }
        },
        onPanResponderRelease: () => {
          isScrubbingRef.current = false;
          setIsScrubbing(false);
          scheduleScrubberHide();
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderTerminate: () => {
          isScrubbingRef.current = false;
          setIsScrubbing(false);
          scheduleScrubberHide();
        },
      }),
    [scrubberY, scrubberOpacity, getDateAtScrollOffset, scheduleScrubberHide]
  );

  const getPicturesItemLayout = useCallback(
    (_: ArrayLike<GallerySectionItem> | null | undefined, index: number) => ({
      length: picturesLayout.lengths[index] ?? 0,
      offset: picturesLayout.offsets[index] ?? 0,
      index,
    }),
    [picturesLayout]
  );

  const handlePicturesScrollStart = useCallback(() => {
    isScrollingRef.current = true;
  }, []);

  const handlePicturesScrollEnd = useCallback(() => {
    isScrollingRef.current = false;
    const pending = deferredAiStateRef.current;
    if (pending) {
      deferredAiStateRef.current = null;
      setState(pending);
    }
  }, []);

  const selectedPersonSectionItems = useMemo(() => {
    if (!selectedPerson) return [];
    const seenIds = new Set<number>();
    const items: PhotoItem[] = [];

    for (const ph of selectedPerson.photos) {
      if (seenIds.has(ph.imageId)) continue;
      seenIds.add(ph.imageId);

      const meta = photoMetaMap.get(ph.imageId);
      const originalUri = meta?.uri || thumbs[selectedPerson.id];
      const displayThumb =
        ph.imageId && Platform.OS === 'android'
          ? `content://com.app.gallery.thumb/${ph.imageId}`
          : meta?.thumbUri || originalUri;

      items.push({
        id: ph.imageId,
        uri: originalUri,
        thumbUri: displayThumb,
        dateTaken: meta?.dateTaken,
        location: meta?.location,
      });
    }

    return groupPhotosByDate(items, 3);
  }, [selectedPerson, photoMetaMap, thumbs]);

  const selectedAlbumSectionItems = useMemo(() => {
    if (!selectedAlbum) return [];
    const items: PhotoItem[] = selectedAlbum.photos.map(p => {
      const meta = photoMetaMap.get(p.id);
      return {
        id: p.id,
        uri: p.uri,
        thumbUri: p.thumbUri || (Platform.OS === 'android' ? `content://com.app.gallery.thumb/${p.id}` : p.uri),
        dateTaken: p.dateTaken ?? meta?.dateTaken,
        location: (p as any).location ?? meta?.location,
      };
    });
    return groupPhotosByDate(items, 3);
  }, [selectedAlbum, photoMetaMap]);

  // ---- Photo viewer (SCREEN 3): open, heart, share, delete ----------------
  const handlePhotoPress = useCallback(
    (it: PhotoItem) => {
      // Browse the list that is currently visible, so swiping left/right in
      // the viewer walks the same photos the user was looking at.
      let list: PhotoItem[] = normalizedPictures;
      if (selectedAlbum) {
        list = selectedAlbumSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []));
      } else if (selectedPerson) {
        list = selectedPersonSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []));
      }
      const photos = list.map(p => ({
        id: p.id,
        uri: p.uri,
        thumbUri: p.thumbUri,
        width: p.width,
        height: p.height,
        mediaType: p.mediaType,
        durationMs: p.durationMs,
      }));
      const idx = Math.max(0, photos.findIndex(p => p.id === it.id));
      setPreviewPhotos(photos);
      setPreviewIndex(idx);
    },
    [
      normalizedPictures,
      selectedAlbum,
      selectedAlbumSectionItems,
      selectedPerson,
      selectedPersonSectionItems,
    ]
  );

  const closePreview = useCallback(() => {
    setPreviewPhotos([]);
    setPreviewIndex(0);
  }, []);

  const getFacesForPhoto = useCallback(
    (photoId: number): ViewerFacePerson[] =>
      allPeople
        .filter(p => p.photos.some(ph => ph.imageId === photoId))
        .map(p => ({
          id: p.id,
          name: p.name,
          thumbUri: thumbs[p.id],
          person: p,
        })),
    [allPeople, thumbs]
  );

  const handleViewerOpenPerson = useCallback(
    (face: ViewerFacePerson) => {
      closePreview();
      setSelectedAlbum(null);
      setIsSearchActive(false);
      setActiveMainTab('people');
      setSelectedPerson(face.person as Person);
    },
    [closePreview]
  );

  const handleViewerLabelPerson = useCallback((face: ViewerFacePerson) => {
    handleOpenRename(face.person as Person);
  }, []);

  const handleShare = useCallback((photo: { id: number; uri: string }, mimeType?: string) => {
    const mime = mimeType || (/\.png($|\?)/i.test(photo.uri) ? 'image/png' : 'image/jpeg');
    GalleryNative.sharePhoto(mime, photo.uri).catch(e => console.warn('Share failed', e));
  }, []);

  const handleHeartToggle = useCallback((photo: { id: number }) => {
    setPhotoFavorites(prev => {
      const key = String(photo.id);
      const next = { ...prev, [key]: !prev[key] };
      GalleryNative.writeText('photo_favorites.json', JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const handleDelete = useCallback((photo: { id: number; uri: string }) => {
    setPendingDelete(photo);
  }, []);

  const renderPicturesItem = useCallback(
    ({ item }: { item: GallerySectionItem }) =>
      item.type === 'header' ? (
        <DateSectionHeader item={item} />
      ) : (
        <GalleryPhotoRow
          item={item}
          itemSize={picturesTileSize}
          gap={GRID_GAP}
          onPress={handlePhotoPress}
        />
      ),
    [picturesTileSize, handlePhotoPress]
  );

  const renderGalleryItem4 = useCallback(
    ({ item }: { item: GallerySectionItem }) =>
      item.type === 'header' ? (
        <DateSectionHeader item={item} />
      ) : (
        <GalleryPhotoRow
          item={item}
          itemSize={PICTURE_ITEM_SIZE_4}
          gap={GRID_GAP}
          onPress={handlePhotoPress}
        />
      ),
    [handlePhotoPress]
  );

  const renderGalleryItem3 = useCallback(
    ({ item }: { item: GallerySectionItem }) =>
      item.type === 'header' ? (
        <DateSectionHeader item={item} />
      ) : (
        <GalleryPhotoRow
          item={item}
          itemSize={PICTURE_ITEM_SIZE_3}
          gap={GRID_GAP}
          onPress={handlePhotoPress}
        />
      ),
    [handlePhotoPress]
  );

  const renderPersonItem = useCallback(
    ({ item }: { item: Person }) => (
      <PersonGridCard
        item={item}
        thumb={thumbs[item.id]}
        cardWidth={personCardWidth}
        cardHeight={personCardHeight}
        onSelect={setSelectedPerson}
        onRename={handleOpenRename}
      />
    ),
    [thumbs, personCardWidth, personCardHeight, handleOpenRename]
  );

  const ambiguousPair = useMemo(
    () => (state && !searchQuery ? findAmbiguousPair(state, allPeople) : null),
    [state, allPeople, searchQuery]
  );

  const handleResolvePersonMatch = useCallback(
    async (verdict: MergeVerdict) => {
      if (!ambiguousPair) return;
      if (Platform.OS === 'android') {
        await GalleryNative.resolvePersonMatchDb(
          ambiguousPair.a.id,
          ambiguousPair.b.id,
          verdict,
        );
        const freshPeople = await GalleryNative.getPeopleFromDb();
        setDbPeople(freshPeople);
        return;
      }
      if (!state) return;
      const next = await resolvePersonMatch(
        state,
        ambiguousPair.a,
        ambiguousPair.b,
        verdict
      );
      setState(next);
    },
    [state, ambiguousPair]
  );

  const picturesContentStyle = useMemo(
    () => [styles.picturesContent, { paddingTop: contentTopPadding }],
    [contentTopPadding]
  );

  const peopleGridContentStyle = useMemo(
    () => [styles.gridContent, { paddingTop: contentTopPadding }],
    [contentTopPadding]
  );

  const confirmDeletePhoto = useCallback(async () => {
    const photo = pendingDelete;
    if (!photo) return;
    setPendingDelete(null);
    try {
      const ok = await GalleryNative.deletePhoto(photo.id);
      if (!ok) return;
    } catch (e) {
      console.warn('Delete failed', e);
      return;
    }
    // Drop it from the grid, from favorites, and from the viewer list —
    // the viewer lands on the next photo (or closes when it was the last).
    setGalleryPhotos(prev => prev.filter(p => p.id !== photo.id));
    setPhotoFavorites(prev => {
      const key = String(photo.id);
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      GalleryNative.writeText('photo_favorites.json', JSON.stringify(next)).catch(() => {});
      return next;
    });
    const nextPreview = previewPhotos.filter(p => p.id !== photo.id);
    setPreviewPhotos(nextPreview);
    if (nextPreview.length === 0) {
      setPreviewIndex(0);
    } else {
      setPreviewIndex(i => Math.min(i, nextPreview.length - 1));
    }
  }, [pendingDelete, previewPhotos]);



  const isScanning = status.kind === 'scanning';

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent={true} />
      {/* ================= STRETCHY PULL-TO-REVEAL SECTION HEADER ================= */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.stretchyHeader,
          {
            height: heroHeight,
            paddingTop: topInset,
            opacity: headerOpacity,
            transform: [{ translateY: headerTranslateY }, { scale: headerScale }],
          },
        ]}
      >
        <View style={styles.stretchyHeaderRow}>
          <Text style={styles.stretchyHeaderTitle} numberOfLines={1}>
            {sectionTitle}
          </Text>
        </View>
      </Animated.View>

      {/* Main Viewport */}
      <View style={styles.mainViewport}>
        {/* ================= TAB 1: PICTURES ================= */}
        <View
          style={[styles.tabContainer, activeMainTab !== 'pictures' && styles.hiddenTab]}
          onTouchStart={e => {
            const t = e.nativeEvent.touches;
            if (t && t.length === 2) {
              pinchGridRef.current.active = true;
              pinchGridRef.current.startDist = Math.hypot(
                t[1].pageX - t[0].pageX,
                t[1].pageY - t[0].pageY
              );
              setIsPinchingGrid(true);
            }
          }}
          onTouchMove={e => {
            const t = e.nativeEvent.touches;
            if (!t || t.length < 2) return;
            const d = Math.hypot(t[1].pageX - t[0].pageX, t[1].pageY - t[0].pageY);
            if (!pinchGridRef.current.active || pinchGridRef.current.startDist <= 0) {
              pinchGridRef.current.active = true;
              pinchGridRef.current.startDist = d;
              setIsPinchingGrid(true);
              return;
            }
            const ratio = d / pinchGridRef.current.startDist;
            if (ratio > 1.2) {
              stepGridZoom(-1);
              pinchGridRef.current.startDist = d;
            } else if (ratio < 0.83) {
              stepGridZoom(1);
              pinchGridRef.current.startDist = d;
            }
          }}
          onTouchEnd={e => {
            if ((!e.nativeEvent.touches || e.nativeEvent.touches.length < 2) && pinchGridRef.current.active) {
              pinchGridRef.current.active = false;
              setIsPinchingGrid(false);
            }
          }}
          onTouchCancel={() => {
            if (pinchGridRef.current.active) {
              pinchGridRef.current.active = false;
              setIsPinchingGrid(false);
            }
          }}
          {...(Platform.OS === 'web'
            ? ({
                onWheel: (e: any) => {
                  if (!e?.ctrlKey) return;
                  e.preventDefault?.();
                  const now = Date.now();
                  if (now - pinchGridRef.current.wheelCooldown < 220) return;
                  if (Math.abs(e.deltaY) < 4) return;
                  pinchGridRef.current.wheelCooldown = now;
                  stepGridZoom(e.deltaY < 0 ? -1 : 1);
                },
              } as any)
            : {})}
        >
          <Animated.View style={{ flex: 1, opacity: gridPinchOpacity }}>
            <Animated.FlatList<GallerySectionItem>
              ref={picturesListRef}
              data={picturesSectionItems}
              keyExtractor={idKeyExtractor}
              getItemLayout={getPicturesItemLayout}
              showsVerticalScrollIndicator={false}
              scrollEnabled={!isPinchingGrid}
              onScroll={onPicturesScroll}
              onScrollBeginDrag={handlePicturesScrollStart}
              onMomentumScrollBegin={handlePicturesScrollStart}
              onScrollEndDrag={handlePicturesScrollEnd}
              onMomentumScrollEnd={handlePicturesScrollEnd}
              scrollEventThrottle={16}
              overScrollMode="always"
              contentContainerStyle={picturesContentStyle}
              initialNumToRender={12}
              maxToRenderPerBatch={8}
              windowSize={3}
              updateCellsBatchingPeriod={30}
              removeClippedSubviews={Platform.OS === 'android'}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                {status.kind === 'error' ? (
                  <>
                    <Text style={styles.emptyTitle}>Photo Access Needed</Text>
                    <Text style={styles.emptySubtitle}>{status.message}</Text>
                    <TouchableOpacity
                      style={styles.retryButton}
                      onPress={() => grant().then(ok => { if (ok) startGentleIndexing(); })}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.retryButtonText}>Grant Access</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <Text style={styles.emptyTitle}>
                      {searchQuery ? 'No Matching Photos' : 'No Photos'}
                    </Text>
                    <Text style={styles.emptySubtitle}>
                      {searchQuery
                        ? `No photos found matching "${searchQuery}".`
                        : 'Photos in your library will show up here.'}
                    </Text>
                  </>
                )}
              </View>
            }
            renderItem={renderPicturesItem}
          />
          </Animated.View>

          {picturesLayout.totalHeight > windowHeight * 1.25 && (
            <Animated.View
              style={[
                styles.scrubberTrack,
                {
                  top: topInset + 56,
                  bottom: Math.max(bottomInset, 12) + 84,
                  opacity: scrubberOpacity,
                },
              ]}
              pointerEvents="box-none"
            >
              {isScrubbing &&
                scrubberYearMarkers.map(m => (
                  <View
                    key={m.year}
                    pointerEvents="none"
                    style={[styles.scrubberYearPill, { top: m.top + 11 }]}
                  >
                    <Text style={styles.scrubberYearText} numberOfLines={1}>
                      {m.year}
                    </Text>
                  </View>
                ))}
              {isScrubbing && scrubberDate ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.scrubberDatePill,
                    scrubberYearMarkers.length > 0 && styles.scrubberDatePillOffset,
                    { transform: [{ translateY: scrubberY }] },
                  ]}
                >
                  <Text style={styles.scrubberDateText} numberOfLines={1}>
                    {scrubberDate}
                  </Text>
                </Animated.View>
              ) : null}
              <Animated.View
                style={[
                  styles.scrubberHandleWrap,
                  { transform: [{ translateY: scrubberY }] },
                ]}
                hitSlop={{ top: 14, bottom: 14, left: 16, right: 12 }}
                {...scrubberPan.panHandlers}
              >
                <View style={styles.scrubberThumb}>
                  <View style={styles.scrubberThumbBar} />
                </View>
              </Animated.View>
            </Animated.View>
          )}
        </View>

        {/* ================= TAB 2: PEOPLE ================= */}
        <View style={[styles.tabContainer, activeMainTab !== 'people' && styles.hiddenTab]}>
          {/* 3-Column People Grid */}
          <Animated.FlatList
            key="people-3"
            data={filteredPeople}
            numColumns={3}
            columnWrapperStyle={styles.peopleColumnWrapper}
            showsVerticalScrollIndicator={false}
            onScroll={onMainScroll}
            scrollEventThrottle={16}
            overScrollMode="always"
            keyExtractor={idKeyExtractor}
            contentContainerStyle={peopleGridContentStyle}
            ListHeaderComponent={
              ambiguousPair || favoritePeople.length > 0 ? (
                <View>
                  {ambiguousPair && (
                    <View style={styles.confirmBanner}>
                      <View style={styles.confirmBannerTop}>
                        <View style={styles.confirmAvatarsRow}>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={() => setSelectedPerson(ambiguousPair.a)}
                            style={styles.confirmAvatarWrap}
                          >
                            {thumbs[ambiguousPair.a.id] ? (
                              <Image
                                source={{ uri: thumbs[ambiguousPair.a.id] }}
                                style={styles.confirmAvatarImg}
                                fadeDuration={0}
                              />
                            ) : (
                              <View style={[styles.confirmAvatarImg, styles.avatarPlaceholder]}>
                                <Text style={styles.avatarInitial}>
                                  {ambiguousPair.a.name?.[0] || '?'}
                                </Text>
                              </View>
                            )}
                          </TouchableOpacity>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={() => setSelectedPerson(ambiguousPair.b)}
                            style={[styles.confirmAvatarWrap, styles.confirmAvatarSecond]}
                          >
                            {thumbs[ambiguousPair.b.id] ? (
                              <Image
                                source={{ uri: thumbs[ambiguousPair.b.id] }}
                                style={styles.confirmAvatarImg}
                                fadeDuration={0}
                              />
                            ) : (
                              <View style={[styles.confirmAvatarImg, styles.avatarPlaceholder]}>
                                <Text style={styles.avatarInitial}>
                                  {ambiguousPair.b.name?.[0] || '?'}
                                </Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        </View>
                        <View style={styles.confirmTextWrap}>
                          <Text style={styles.confirmTitle} numberOfLines={2}>
                            {ambiguousPair.a.name
                              ? `Same person as ${ambiguousPair.a.name}?`
                              : 'Are these the same person?'}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.confirmActionsRow}>
                        <TouchableOpacity
                          style={[styles.confirmBtn, styles.confirmBtnPrimary]}
                          activeOpacity={0.8}
                          onPress={() => void handleResolvePersonMatch('same')}
                        >
                          <Text style={styles.confirmBtnPrimaryText}>Yes</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.confirmBtn}
                          activeOpacity={0.8}
                          onPress={() => void handleResolvePersonMatch('different')}
                        >
                          <Text style={styles.confirmBtnText}>No</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.confirmBtn}
                          activeOpacity={0.8}
                          onPress={() => void handleResolvePersonMatch('unsure')}
                        >
                          <Text style={styles.confirmBtnMutedText}>Not sure</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {favoritePeople.length > 0 && (
                    <View style={styles.favoritesSection}>
                      <Text style={styles.sectionTitle}>Favorites</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.favoritesScroll}>
                        {favoritePeople.map(p => {
                          const thumb = thumbs[p.id];
                          return (
                            <TouchableOpacity
                              key={p.id}
                              style={styles.favoriteItem}
                              onPress={() => setSelectedPerson(p)}
                            >
                              <View style={styles.favoriteAvatarRing}>
                                {thumb ? (
                                  <Image source={{ uri: thumb }} style={styles.favoriteAvatar} fadeDuration={0} />
                                ) : (
                                  <View style={[styles.favoriteAvatar, styles.avatarPlaceholder]}>
                                    <Text style={styles.avatarInitial}>{p.name?.[0] || '?'}</Text>
                                  </View>
                                )}
                              </View>
                              <Text style={styles.favoriteName} numberOfLines={1}>
                                {p.name || 'Unnamed'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    </View>
                  )}
                </View>
              ) : null
            }
            initialNumToRender={15}
            maxToRenderPerBatch={12}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                {status.kind === 'error' ? (
                  <>
                    <Text style={styles.emptyTitle}>Photo Access Needed</Text>
                    <Text style={styles.emptySubtitle}>{status.message}</Text>
                    <TouchableOpacity
                      style={styles.retryButton}
                      onPress={() => grant().then(ok => { if (ok) startGentleIndexing(); })}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.retryButtonText}>Grant Access</Text>
                    </TouchableOpacity>
                  </>
                ) : searchQuery ? (
                  <>
                    <Text style={styles.emptyTitle}>No Results</Text>
                    <Text style={styles.emptySubtitle}>
                      Try searching for a different name.
                    </Text>
                  </>
                ) : (
                  <Text style={styles.emptySubtitle}>
                    Moments with friends and family will gather here automatically.
                  </Text>
                )}
              </View>
            }
            renderItem={renderPersonItem}
          />
        </View>

        {/* ================= TAB 3: ALBUMS ================= */}
        <View style={[styles.tabContainer, activeMainTab !== 'albums' && styles.hiddenTab]}>
          <Animated.ScrollView
            contentContainerStyle={[styles.albumsGrid, { paddingTop: contentTopPadding }]}
            onScroll={onMainScroll}
            scrollEventThrottle={16}
            overScrollMode="always"
            showsVerticalScrollIndicator={false}
          >
            {albumsContent && (
              <View style={styles.albumsRow}>
                {albumsContent.items.map(album => {
                  const albumIcon = (size: number, color: string) =>
                    album.iconType === 'camera' ? (
                      <IconCamera size={size} color={color} />
                    ) : album.iconType === 'star' ? (
                      <IconHeart size={size} color={colors.textPrimary} />
                    ) : album.iconType === 'groups' ? (
                      <IconPeople size={size} color={color} />
                    ) : album.iconType === 'solo' ? (
                      <IconPerson size={size} color={color} />
                    ) : (
                      <IconLandscape size={size} color={color} />
                    );
                  return (
                    <TouchableOpacity
                      key={album.id}
                      style={[
                        styles.albumCard,
                        { width: albumCardWidth },
                        album.count === 0 && styles.albumCardEmpty,
                      ]}
                      activeOpacity={0.85}
                      disabled={album.count === 0}
                      accessibilityRole="button"
                      accessibilityLabel={`${album.title}, ${album.count} photos`}
                      onPress={() =>
                        setSelectedAlbum({ id: album.id, title: album.title, photos: album.photos })
                      }
                    >
                      <View style={styles.albumCoverContainer}>
                        {album.cover ? (
                          <Image
                            source={{ uri: album.cover }}
                            style={styles.albumCoverImg}
                            fadeDuration={0}
                          />
                        ) : (
                          <View style={styles.albumCoverPlaceholder}>{albumIcon(30, colors.textMuted)}</View>
                        )}
                        <View style={styles.albumCardOverlay}>
                          <Text style={styles.albumCardTitle} numberOfLines={1}>
                            {album.title}
                          </Text>
                          <Text style={styles.albumCardCount} numberOfLines={1}>
                            {album.count}
                          </Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </Animated.ScrollView>
        </View>
      </View>

      {/* ================= FLOATING LIQUID GLASS NAVBAR ================= */}
      <Animated.View
        style={[
          styles.floatingNavWrapper,
          {
            bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, bottomInset + 12),
            opacity: navAnim,
            transform: [
              {
                translateY: navAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [100, 0],
                }),
              },
            ],
          },
        ]}
        pointerEvents={isInsideDetail ? 'none' : 'auto'}
      >
        <View style={styles.floatingNavRow}>
          <View style={styles.floatingNavDock}>
            <TouchableOpacity
              style={styles.dockItem}
              activeOpacity={0.7}
              onPress={() => handleTabPress('pictures')}
              accessibilityRole="tab"
              accessibilityLabel="Pictures"
              accessibilityState={{ selected: activeMainTab === 'pictures' && !menuOpen }}
            >
              <View style={[styles.dockIconPill, activeMainTab === 'pictures' && !menuOpen && styles.dockIconPillActive]}>
                <IconPictures
                  size={20}
                  color={activeMainTab === 'pictures' && !menuOpen ? colors.accent : colors.textMuted}
                  filled={activeMainTab === 'pictures' && !menuOpen}
                />
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.dockItem}
              activeOpacity={0.7}
              onPress={() => handleTabPress('people')}
              accessibilityRole="tab"
              accessibilityLabel="People"
              accessibilityState={{ selected: activeMainTab === 'people' && !menuOpen }}
            >
              <View style={[styles.dockIconPill, activeMainTab === 'people' && !menuOpen && styles.dockIconPillActive]}>
                <IconPeople
                  size={20}
                  color={activeMainTab === 'people' && !menuOpen ? colors.accent : colors.textMuted}
                  filled={activeMainTab === 'people' && !menuOpen}
                />
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.dockItem}
              activeOpacity={0.7}
              onPress={() => handleTabPress('albums')}
              accessibilityRole="tab"
              accessibilityLabel="Albums"
              accessibilityState={{ selected: activeMainTab === 'albums' && !menuOpen }}
            >
              <View style={[styles.dockIconPill, activeMainTab === 'albums' && !menuOpen && styles.dockIconPillActive]}>
                <IconAlbums
                  size={20}
                  color={activeMainTab === 'albums' && !menuOpen ? colors.accent : colors.textMuted}
                  filled={activeMainTab === 'albums' && !menuOpen}
                />
              </View>
            </TouchableOpacity>

            {/* Manage opens the options menu anchored above the bottom dock */}
            <TouchableOpacity
              style={styles.dockItem}
              activeOpacity={0.7}
              onPress={() => setMenuOpen(prev => !prev)}
              accessibilityRole="button"
              accessibilityLabel="Manage"
              accessibilityState={{ expanded: menuOpen }}
            >
              <View style={[styles.dockIconPill, menuOpen && styles.dockIconPillActive]}>
                <IconMenu
                  size={20}
                  color={menuOpen ? colors.accent : colors.textMuted}
                  filled={menuOpen}
                />
              </View>
            </TouchableOpacity>
          </View>

          {/* Detached floating Search button on the right */}
          <TouchableOpacity
            style={styles.floatingSearchCircle}
            activeOpacity={0.75}
            onPress={() => {
              setMenuOpen(false);
              handleOpenSearchScreen();
            }}
            accessibilityRole="button"
            accessibilityLabel="Search"
          >
            <IconSearch size={20} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* ================= MANAGE MENU (anchored above bottom navbar) ================= */}
      {menuOpen && !isInsideDetail && (
        <>
          <TouchableOpacity
            style={styles.menuBackdrop}
            activeOpacity={1}
            onPress={() => setMenuOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss manage menu"
          />
          <View
            style={[
              styles.manageMenuPanel,
              { bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, bottomInset + 12) + 62 },
              webGlass,
            ]}
          >
            <TouchableOpacity
              style={styles.overflowMenuItem}
              activeOpacity={0.75}
              onPress={() => {
                setMenuOpen(false);
                setSettingsOpen(true);
              }}
              accessibilityRole="menuitem"
              accessibilityLabel="Settings"
            >
              <Text style={styles.overflowMenuItemText}>Settings</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {/* ================= DEDICATED FULL-SCREEN SEARCH SCREEN ================= */}
      {isSearchActive && (
        <View style={[StyleSheet.absoluteFillObject, styles.searchScreenRoot, { zIndex: 110, paddingTop: topInset }]}>
          {/* Top Bar with Back Arrow */}
          <View style={styles.searchTopBar}>
            <TouchableOpacity
              style={styles.searchBackTouch}
              onPress={handleCloseSearchScreen}
              hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
              activeOpacity={0.7}
            >
              <IconBack size={26} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {/* Main Content Area */}
          {searchQuery.trim().length === 0 ? (
            /* Suggested + Recent Searches */
            <ScrollView
              style={styles.searchBodyScroll}
              contentContainerStyle={styles.searchBodyContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {/* Heading: You might be looking for */}
              <Text style={styles.searchSectionHeading}>You might be looking for</Text>
              <View style={styles.suggestedPillsWrap}>
                {suggestedTerms.map(term => (
                  <TouchableOpacity
                    key={term}
                    style={styles.suggestedPill}
                    activeOpacity={0.7}
                    onPress={() => handleSelectSearchTerm(term)}
                  >
                    <View style={styles.suggestedPillIconWrap}>{getSuggestionIcon(term)}</View>
                    <Text style={styles.suggestedPillText}>{term}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Heading: Recent searches + Clear all */}
              <View style={styles.recentSearchesHeaderRow}>
                <Text style={styles.searchSectionHeading}>Recent searches</Text>
                {recentSearches.length > 0 && (
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={clearAllRecentSearches}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.clearAllButtonText}>Clear all</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Recent searches list (unwrapped, plain query text) */}
              <View style={styles.recentSearchesContainer}>
                {recentSearches.length === 0 ? (
                  <View style={styles.recentEmptyContainer}>
                    <Text style={styles.recentEmptyText}>No recent searches</Text>
                  </View>
                ) : (
                  recentSearches.map((term, index) => {
                    const isLast = index === recentSearches.length - 1;
                    return (
                      <View
                        key={`${term}-${index}`}
                        style={[styles.recentSearchRow, !isLast && styles.recentSearchRowBorder]}
                      >
                        <TouchableOpacity
                          style={styles.recentSearchContentTouch}
                          activeOpacity={0.7}
                          onPress={() => handleSelectSearchTerm(term)}
                        >
                          <Text style={styles.recentSearchText} numberOfLines={1}>
                            {term}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.recentRemoveButton}
                          activeOpacity={0.7}
                          onPress={() => removeRecentSearch(term)}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                        >
                          <IconClose size={13} color={colors.textMuted} />
                        </TouchableOpacity>
                      </View>
                    );
                  })
                )}
              </View>
            </ScrollView>
          ) : (
            /* Search Results */
            <View style={styles.searchResultsContainer}>
              <FlatList<GallerySectionItem>
                data={picturesSectionItems}
                keyExtractor={item => item.id}
                contentContainerStyle={styles.searchResultsContent}
                initialNumToRender={20}
                maxToRenderPerBatch={20}
                windowSize={5}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                ListHeaderComponent={
                  filteredPeople.length > 0 ? (
                    <View style={styles.searchPeopleResultsWrap}>
                      <Text style={styles.searchResultsSubheading}>People ({filteredPeople.length})</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.searchPeopleScroll}
                        keyboardShouldPersistTaps="handled"
                      >
                        {filteredPeople.map(p => {
                          const thumb = thumbs[p.id];
                          return (
                            <TouchableOpacity
                              key={p.id}
                              style={styles.searchPersonCard}
                              activeOpacity={0.7}
                              onPress={() => setSelectedPerson(p)}
                            >
                              <View style={styles.searchPersonAvatarRing}>
                                {thumb ? (
                                  <Image source={{ uri: thumb }} style={styles.searchPersonAvatar} fadeDuration={0} />
                                ) : (
                                  <View style={[styles.searchPersonAvatar, styles.avatarPlaceholder]}>
                                    <Text style={styles.avatarInitial}>{p.name?.[0] || '?'}</Text>
                                  </View>
                                )}
                              </View>
                              <Text style={styles.searchPersonName} numberOfLines={1}>
                                {p.name || 'Unnamed'}
                              </Text>
                              <Text style={styles.searchPersonCount}>
                                {p.photos.length} {p.photos.length === 1 ? 'photo' : 'photos'}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                      {Array.isArray(filteredPictures) && filteredPictures.length > 0 && (
                        <Text style={[styles.searchResultsSubheading, { marginTop: 18, marginBottom: 8 }]}>
                          Photos ({filteredPictures.length})
                        </Text>
                      )}
                    </View>
                  ) : null
                }
                ListEmptyComponent={
                  filteredPeople.length === 0 ? (
                    <View style={styles.emptyContainer}>
                      <Text style={styles.emptyTitle}>No Matching Results</Text>
                      <Text style={styles.emptySubtitle}>
                        No photos or people found matching "{searchQuery}".
                      </Text>
                    </View>
                  ) : null
                }
                renderItem={renderGalleryItem4}
              />
            </View>
          )}

          {/* ================= FIXED BOTTOM SEARCH COMPOSER ================= */}
          <View
            style={[
              styles.bottomComposerWrapper,
              {
                paddingBottom: keyboardOffset > 0 ? keyboardOffset + 8 : Math.max(12, bottomInset + 8),
              },
            ]}
          >
              <View style={styles.chatComposerPill}>
                <View style={styles.composerLeadingIcon}>
                  <IconSearch size={16} color={colors.textMuted} />
                </View>
                <TextInput
                  ref={searchComposerInputRef}
                  style={styles.chatComposerTextInput}
                  placeholder="Search photos and people"
                  placeholderTextColor={colors.textMuted}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={() => {
                    if (searchQuery.trim()) {
                      addRecentSearch(searchQuery.trim());
                    }
                  }}
                  autoFocus={true}
                  returnKeyType="search"
                  selectionColor={colors.accent}
                  underlineColorAndroid="transparent"
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity
                    onPress={() => setSearchQuery('')}
                    style={styles.composerClearActionBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.7}
                  >
                    <IconClose size={11} color={colors.textMuted} />
                  </TouchableOpacity>
                )}
                {/* Submit only exists once there is a query — it saves the
                    term to recent searches. No dead controls otherwise. */}
                {searchQuery.trim().length > 0 && (
                  <TouchableOpacity
                    style={styles.composerSubmitBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Save search"
                    onPress={() => {
                      addRecentSearch(searchQuery.trim());
                      Keyboard.dismiss();
                    }}
                  >
                    <IconArrowUp size={15} color={colors.onAccent} strokeWidth={2.5} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
        </View>
      )}

      {/* ================= MODAL 1: Person Album Detail ================= */}
      {/* ================= SCREEN 1: Person Album Detail ================= */}
      {selectedPerson && (
        <View style={[StyleSheet.absoluteFillObject, styles.albumRoot, { zIndex: 120, paddingTop: topInset }]}>
          <View style={{ flex: 1 }}>
            <View style={styles.albumTopBar}>
              <TouchableOpacity
                style={styles.albumBackButton}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                onPress={() => setSelectedPerson(null)}
              >
                <IconBack size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <View style={styles.albumTopActions}>
                <TouchableOpacity
                  style={styles.samsungPillSecondary}
                  onPress={() => handleOpenRename(selectedPerson)}
                >
                  <Text style={styles.samsungPillSecondaryText}>
                    {selectedPerson.name ? 'Rename' : 'Add name'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.albumFavToggle}
                  onPress={() => toggleFavorite(selectedPerson.id)}
                >
                  <IconHeart
                    size={20}
                    color={favorites[selectedPerson.id] ? colors.danger : colors.textMuted}
                    filled={Boolean(favorites[selectedPerson.id])}
                  />
                </TouchableOpacity>
              </View>
            </View>

            <FlatList<GallerySectionItem>
              data={selectedPersonSectionItems}
              keyExtractor={idKeyExtractor}
              contentContainerStyle={styles.personaPhotosContent}
              initialNumToRender={15}
              maxToRenderPerBatch={12}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              ListHeaderComponent={
                <View style={styles.albumHero}>
                  <View style={styles.albumHeroAvatarContainer}>
                    {thumbs[selectedPerson.id] ? (
                      <Image source={{ uri: thumbs[selectedPerson.id] }} style={styles.albumHeroAvatar} />
                    ) : (
                      <View style={[styles.albumHeroAvatar, styles.avatarPlaceholder]}>
                        <Text style={styles.avatarInitialLarge}>
                          {selectedPerson.name ? selectedPerson.name.charAt(0).toUpperCase() : '?'}
                        </Text>
                      </View>
                    )}
                  </View>
                  <TouchableOpacity
                    onPress={() => handleOpenRename(selectedPerson)}
                    hitSlop={{ top: 8, bottom: 8, left: 16, right: 16 }}
                  >
                    <Text style={styles.albumHeroTitle} numberOfLines={1}>
                      {selectedPerson.name || 'Add name'}
                    </Text>
                  </TouchableOpacity>
                  <Text style={styles.albumHeroCount}>
                    {selectedPerson.photos.length} {selectedPerson.photos.length === 1 ? 'photo' : 'photos'}
                  </Text>
                </View>
              }
              renderItem={renderGalleryItem3}
            />
          </View>
        </View>
      )}

      {/* ================= SCREEN 2: Album Detail ================= */}
      {selectedAlbum && (
        <View style={[StyleSheet.absoluteFillObject, styles.albumRoot, { zIndex: 120, paddingTop: topInset }]}>
          <View style={{ flex: 1 }}>
            <View style={styles.albumTopBar}>
              <TouchableOpacity
                style={styles.albumBackButton}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                onPress={() => setSelectedAlbum(null)}
              >
                <IconBack size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.albumHeaderTitle} numberOfLines={1}>
                {selectedAlbum.title}
              </Text>
              <View style={{ width: 40 }} />
            </View>

            <FlatList<GallerySectionItem>
              data={selectedAlbumSectionItems}
              keyExtractor={idKeyExtractor}
              contentContainerStyle={styles.personaPhotosContent}
              initialNumToRender={15}
              maxToRenderPerBatch={12}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              renderItem={renderGalleryItem3}
            />
          </View>
        </View>
      )}

      {/* ================= SCREEN 3: Fullscreen Photo Viewer ================= */}
      {previewPhotos.length > 0 && (
        <View
          style={[
            StyleSheet.absoluteFillObject,
            { zIndex: 200, paddingTop: topInset, backgroundColor: colors.transparent },
          ]}
        >
          <React.Suspense fallback={null}>
            <PhotoViewer
              photos={previewPhotos}
              index={previewIndex}
              favorites={photoFavorites}
              onClose={closePreview}
              onShare={handleShare}
              onHeartToggle={handleHeartToggle}
              onDelete={handleDelete}
              onIndexChange={setPreviewIndex}
              getFacesForPhoto={getFacesForPhoto}
              onOpenPerson={handleViewerOpenPerson}
              onLabelPerson={handleViewerLabelPerson}
            />
          </React.Suspense>
        </View>
      )}

      {/* ============ Delete confirmation for the photo viewer ============ */}
      <Dialog
        visible={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        title="Delete photo?"
        message="This photo will be permanently removed from this device."
        actions={[
          { label: 'Cancel', variant: 'secondary', onPress: () => setPendingDelete(null) },
          {
            label: 'Delete',
            variant: 'destructive',
            onPress: () => {
              void confirmDeletePhoto();
            },
          },
        ]}
      />

      {/* ================= SCREEN: Add / Rename name ================= */}
      <Modal
        visible={!!editingPerson}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={closeNameScreen}
      >
        <View style={styles.nameScreenRoot}>
          <View style={[styles.nameScreenTopBar, { paddingTop: topInset + 6 }]}>
            <TouchableOpacity
              style={styles.nameScreenBackButton}
              hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={closeNameScreen}
            >
              <IconBack size={26} color={colors.textPrimary} />
            </TouchableOpacity>
            {editingPerson?.name && (
              <TouchableOpacity
                style={styles.nameScreenRemoveTop}
                activeOpacity={0.7}
                accessibilityRole="button"
                onPress={() => handleSaveRename('')}
              >
                <Text style={styles.nameScreenRemoveTopText}>Remove name</Text>
              </TouchableOpacity>
            )}
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.nameScreenBody}
            pointerEvents="box-none"
          >
            {/* The face, large — the whole point of the screen is to confirm who it is */}
            <View style={styles.nameScreenHeroWrap}>
              {nameHeroUri ? (
                <Image
                  source={{ uri: nameHeroUri }}
                  style={styles.nameScreenHero}
                  resizeMode="cover"
                  fadeDuration={0}
                />
              ) : (
                <View style={[styles.nameScreenHero, styles.avatarPlaceholder]}>
                  <Text style={styles.nameScreenHeroInitial}>
                    {editingPerson?.name
                      ? editingPerson.name.charAt(0).toUpperCase()
                      : '?'}
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.nameScreenHeadingBlock}>
              <Text style={styles.nameScreenTitle}>
                {editingPerson?.name ? 'Edit name' : 'Name this person'}
              </Text>
            </View>

            <View style={styles.nameScreenField}>
                <TextInput
                  style={styles.nameScreenInput}
                  autoFocus={true}
                  placeholder="Name"
                  placeholderTextColor={colors.textMuted}
                  value={nameDraft}
                  onChangeText={t => {
                    nameDraftRef.current = t;
                    setNameDraft(t);
                  }}
                  onSubmitEditing={() => handleSaveRename(nameDraftRef.current)}
                  returnKeyType="done"
                  blurOnSubmit={true}
                  autoCorrect={false}
                  autoCapitalize="words"
                  selectTextOnFocus={true}
                  maxLength={40}
                  accessibilityLabel="Person name"
                />
                {nameDraft.length > 0 && (
                  <TouchableOpacity
                    style={styles.nameScreenClearButton}
                    activeOpacity={0.7}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityLabel="Clear name"
                    onPress={() => {
                      nameDraftRef.current = '';
                      setNameDraft('');
                    }}
                  >
                    <IconClose size={13} color={colors.onLight} />
                  </TouchableOpacity>
                )}
              </View>

              {renameSuggestions.length > 0 && (
                <View style={styles.nameScreenSuggestions}>
                  <Text style={styles.nameScreenSuggestionsLabel}>In your library</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="always"
                    contentContainerStyle={styles.nameScreenSuggestionsRow}
                  >
                    {renameSuggestions.map(name => {
                      const active = nameDraft.trim().toLowerCase() === name.toLowerCase();
                      return (
                        <TouchableOpacity
                          key={name}
                          style={[styles.nameChip, active && styles.nameChipActive]}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => handlePickSuggestion(name)}
                        >
                          <Text
                            style={[styles.nameChipText, active && styles.nameChipTextActive]}
                            numberOfLines={1}
                          >
                            {name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              <View style={styles.nameScreenActions}>
                <TouchableOpacity
                  style={styles.nameScreenDiscardButton}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  onPress={closeNameScreen}
                >
                  <Text style={styles.nameScreenDiscardText}>Discard</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.nameScreenSaveButton,
                    nameDraft.trim() === (editingPerson?.name ?? '') && styles.nameScreenSaveButtonIdle,
                  ]}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  onPress={() => handleSaveRename(nameDraftRef.current)}
                >
                  <Text style={styles.nameScreenSaveText}>Save</Text>
                </TouchableOpacity>
              </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* ================= SETTINGS SHEET (opened from the three-dot menu) ================= */}
      {settingsOpen && (
        <Modal
          visible={settingsOpen}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setSettingsOpen(false)}
        >
          <TouchableOpacity
            style={styles.settingsSheetBackground}
            activeOpacity={1}
            onPress={() => setSettingsOpen(false)}
            hitSlop={{ top: 40, bottom: 40, left: 40, right: 40 }}
          >
            <View style={styles.settingsSheet}>
              <View style={styles.settingsSheetHeader}>
                <Text style={styles.settingsSheetTitle}>Settings</Text>
                <TouchableOpacity
                  style={styles.settingsSheetClose}
                  activeOpacity={0.8}
                  onPress={() => setSettingsOpen(false)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel="Close settings"
                >
                  <IconClose size={20} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>

              {/* Library summary + the handful of actions that actually do
                  something. Collections live on the Albums tab, so this sheet
                  only holds real settings — no dead rows. */}
              <View style={styles.settingsSheetSection}>
                <View style={styles.menuRow}>
                  <Text style={styles.menuRowLabel}>Photos on this device</Text>
                  <Text style={styles.menuRowValue}>
                    {albumsContent?.allDisplayImages.length ?? 0}
                  </Text>
                </View>
                {unnamedPeopleCount > 0 && (
                  <>
                    <View style={styles.menuRowDivider} />
                    <TouchableOpacity
                      style={styles.menuRow}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel={`Review ${unnamedPeopleCount} unnamed people`}
                      onPress={() => {
                        setSettingsOpen(false);
                        setSearchQuery('unnamed');
                        handleOpenSearchScreen();
                      }}
                    >
                      <Text style={styles.menuRowLabel}>Review unnamed people</Text>
                      <View style={styles.settingsSheetRowTrailing}>
                        <Text style={styles.menuRowValue}>{unnamedPeopleCount}</Text>
                        <Text style={styles.menuRowChevron}>›</Text>
                      </View>
                    </TouchableOpacity>
                  </>
                )}
                {recentSearches.length > 0 && (
                  <>
                    <View style={styles.menuRowDivider} />
                    <TouchableOpacity
                      style={styles.menuRow}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel="Clear recent searches"
                      onPress={clearAllRecentSearches}
                    >
                      <Text style={styles.menuRowLabel}>Clear recent searches</Text>
                      <Text style={styles.settingsSheetAction}>Clear</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>

              <View style={styles.settingsSheetSection}>
                <View style={styles.menuRow}>
                  <Text style={styles.menuRowLabel}>Version</Text>
                  <Text style={styles.menuRowValue}>1.0</Text>
                </View>
                <View style={styles.menuRowDivider} />
                <View style={styles.menuRow}>
                  <Text style={styles.menuRowLabel}>Privacy</Text>
                  <Text style={styles.menuRowValue}>100% on-device private</Text>
                </View>
              </View>

              <View style={styles.settingsSheetFooter}>
                <Text style={styles.settingsSheetFooterText}>All on-device · Private</Text>
              </View>
            </View>
          </TouchableOpacity>
        </Modal>
      )}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <GalleryMain />
    </SafeAreaProvider>
  );
}

function pad(b: [number, number, number, number]): [number, number, number, number] {
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const size = Math.max(w, h);
  // 1.5x size gives ideal portrait margin inside the circular avatar,
  // framing the entire head including hair, forehead, and chin.
  const cropSize = Math.max(32, size * 1.5);
  const half = cropSize / 2;
  const cx = (b[0] + b[2]) / 2;
  // Natural portrait center: 45% down the face box (bridge of nose / eyes)
  const cy = b[1] + h * 0.45;
  return [cx - half, cy - half, cx + half, cy + half];
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg, // Pure Samsung AMOLED Black
  },
  mainViewport: {
    flex: 1,
  },
  tabContainer: {
    flex: 1,
  },
  hiddenTab: {
    display: 'none',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  stretchyHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'transparent',
    zIndex: 30,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stretchyHeaderRow: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  stretchyHeaderTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.display,
    fontWeight: '700',
    letterSpacing: -0.6,
    textAlign: 'center',
  },
  // Tap-outside layer behind the overflow menu. It sits above the content and
  // the dock (zIndex 999) so the first stray tap dismisses the menu instead of
  // switching tabs underneath it.
  menuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    backgroundColor: colors.transparent,
  },
  // Menu panel anchored above the Manage button in the bottom navbar.
  manageMenuPanel: {
    position: 'absolute',
    right: spacing.xl,
    zIndex: 1001,
    minWidth: 180,
    paddingVertical: 6,
    paddingHorizontal: 6,
    backgroundColor: colors.surfaceGlassHeavy,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    overflow: 'hidden',
  },
  overflowMenuItem: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    minWidth: 150,
  },
  overflowMenuItemText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  searchScreenRoot: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  searchTopBar: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 4,
  },
  searchBackTouch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.overlaySubtle,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchBodyScroll: {
    flex: 1,
  },
  searchBodyContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 130,
  },
  searchSectionHeading: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: '600',
    letterSpacing: -0.3,
    marginBottom: 12,
  },
  suggestedPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 26,
  },
  suggestedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 5,
  },
  suggestedPillIconWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  suggestedPillText: {
    color: colors.textSecondary,
    fontSize: typography.fontSize.sm,
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  recentSearchesHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  clearAllButtonText: {
    color: colors.accent,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
  recentSearchesContainer: {},
  recentSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
  },
  recentSearchRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.overlaySubtle,
  },
  recentSearchContentTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  recentItemThumbContainer: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.overlaySubtle,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  recentItemThumbImg: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  recentSearchText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: '400',
    flex: 1,
  },
  recentRemoveButton: {
    width: 28,
    height: 28,
    justifyContent: 'center',
    alignItems: 'center',
  },
  recentEmptyContainer: {
    paddingVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recentEmptyText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
  },
  searchResultsContainer: {
    flex: 1,
  },
  searchResultsContent: {
    paddingBottom: 130,
  },
  searchPeopleResultsWrap: {
    paddingTop: 8,
    marginBottom: 12,
  },
  searchResultsSubheading: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: '700',
    letterSpacing: -0.3,
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  searchPeopleScroll: {
    paddingHorizontal: 20,
    gap: 14,
  },
  searchPersonCard: {
    alignItems: 'center',
    width: 72,
  },
  searchPersonAvatarRing: {
    width: 60,
    height: 60,
    borderRadius: 30,
    padding: 2,
    backgroundColor: colors.border,
    marginBottom: 6,
  },
  searchPersonAvatar: {
    // Explicit square (ring is 60 with 2px padding -> 56 content box). Using a
    // percentage here let the image inherit the source aspect ratio (ellipse)
    // when `height: '100%'` could not resolve, so keep it pinned.
    width: 56,
    height: 56,
    borderRadius: 28,
    overflow: 'hidden',
  },
  searchPersonName: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: '600',
    textAlign: 'center',
    width: 72,
  },
  searchPersonCount: {
    color: colors.textMuted,
    fontSize: typography.fontSize.xs,
    marginTop: 2,
  },
  bottomComposerWrapper: {
    paddingHorizontal: 14,
    paddingTop: 8,
    backgroundColor: colors.bg,
  },
  chatComposerPill: {
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
    shadowColor: colors.bg,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  composerLeadingIcon: {
    marginRight: 9,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatComposerTextInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: typography.fontSize.base,
    fontWeight: '400',
    paddingVertical: 0,
    height: 44,
    marginRight: 6,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as any) : {}),
  },
  composerClearActionBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 6,
  },
  composerSubmitBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBarAppBadge: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  iconButton: {
    padding: 6,
  },
  heroHeader: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 14,
    backgroundColor: colors.bg,
  },
  oneUiHeading: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.display,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  favoritesSection: {
    marginBottom: 16,
  },
  confirmBanner: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginHorizontal: spacing.xs,
    marginBottom: spacing.md,
    gap: spacing.sm + 2,
  },
  confirmBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  confirmAvatarsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  confirmAvatarWrap: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.surface,
    backgroundColor: colors.surfaceInset,
  },
  confirmAvatarSecond: {
    marginLeft: -10,
  },
  confirmAvatarImg: {
    width: '100%',
    height: '100%',
  },
  confirmTextWrap: {
    flex: 1,
  },
  confirmTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  confirmActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  confirmBtn: {
    flex: 1,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceInset,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnPrimary: {
    backgroundColor: colors.accent,
  },
  confirmBtnPrimaryText: {
    color: colors.bg,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  confirmBtnText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.medium,
  },
  confirmBtnMutedText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.medium,
  },
  sectionTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.base,
    fontWeight: '700',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  favoritesScroll: {
    paddingHorizontal: 20,
    gap: 14,
  },
  favoriteItem: {
    alignItems: 'center',
    width: 68,
  },
  favoriteAvatarRing: {
    width: 66,
    height: 66,
    borderRadius: 33,
    padding: 2,
    borderWidth: 3,
    borderColor: colors.accent,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
    shadowColor: colors.accentBorder,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 10,
  },
  favoriteAvatar: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignSelf: 'center',
  },
  favoriteName: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xs,
    fontWeight: '500',
    textAlign: 'center',
  },
  gridContent: {
    paddingHorizontal: 12,
    paddingBottom: 110,
  },
  peopleColumnWrapper: {
    gap: 10,
    marginBottom: 10,
  },
  personGridItem: {
    alignItems: 'center',
  },
  avatarContainer: {
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  personAvatar: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  avatarPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  avatarInitial: {
    color: colors.accent,
    fontSize: typography.fontSize.display,
    fontWeight: '700',
  },
  personAvatarInitial: {
    fontSize: typography.fontSize.xl,
  },
  favoriteButton: {
    position: 'absolute',
    top: -2,
    right: -2,
    padding: 4,
  },
  personCardOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.transparent,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personNameText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: '600',
    textAlign: 'center',
    maxWidth: '100%',
  },
  picturesContent: {
    paddingBottom: 110,
  },
  scrubberTrack: {
    position: 'absolute',
    left: 0,
    right: 2,
    alignItems: 'flex-end',
    zIndex: 50,
  },
  scrubberHandleWrap: {
    width: 44,
    height: 42,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  scrubberThumb: {
    width: 20,
    height: 40,
    borderRadius: 10,
    backgroundColor: colors.surfaceGlass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrubberThumbBar: {
    width: 3,
    height: 16,
    borderRadius: 2,
    backgroundColor: colors.textMuted,
  },
  scrubberDatePill: {
    position: 'absolute',
    top: 7,
    right: 30,
    backgroundColor: colors.surfaceGlassHeavy,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    zIndex: 60,
  },
  scrubberDatePillOffset: {
    right: 84,
  },
  scrubberDateText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  scrubberYearPill: {
    position: 'absolute',
    right: 28,
    backgroundColor: colors.surfaceGlass,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  scrubberYearText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.semibold,
  },
  picturesRow: {
    gap: 1.5,
    marginBottom: 1.5,
  },
  pictureItem: {
    flex: 1,
    aspectRatio: 1,
  },
  pictureImage: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  videoBadge: {
    position: 'absolute',
    left: spacing.xs + 2,
    bottom: spacing.xs + 2,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.overlayScrim,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 2,
    borderRadius: radii.xs,
    gap: 4,
  },
  videoPlayTri: {
    width: 0,
    height: 0,
    borderTopWidth: 4,
    borderBottomWidth: 4,
    borderLeftWidth: 7,
    borderTopColor: colors.transparent,
    borderBottomColor: colors.transparent,
    borderLeftColor: colors.textPrimary,
  },
  videoDurationText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.semibold,
    fontVariant: ['tabular-nums'],
  },
  albumsGrid: {
    padding: 16,
    paddingBottom: 110,
  },
  albumsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  albumCard: {
    marginBottom: 4,
  },
  albumCoverContainer: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    position: 'relative',
  },
  albumCoverImg: {
    width: '100%',
    height: '100%',
  },
  albumCoverPlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  albumCardOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.transparent,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumCardTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: '600',
    textAlign: 'center',
  },
  albumCardCount: {
    color: colors.textSecondary,
    fontSize: typography.fontSize.xs,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    marginTop: 2,
  },
  // Empty collections stay visible but clearly inert instead of opening a
  // blank album.
  albumCardEmpty: {
    opacity: 0.4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  menuRowLabel: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.base,
    fontWeight: '500',
  },
  menuRowValue: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
  },
  menuRowChevron: {
    color: colors.textMuted,
    fontSize: typography.fontSize.lg,
    fontWeight: '300',
  },
  menuRowDivider: {
    height: 1,
    backgroundColor: colors.surfaceInset,
  },
  /* Floating Liquid Glass Navigation Dock (iOS 18 style) */
  floatingNavWrapper: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 28 : 20,
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 999,
    elevation: 25,
  },
  floatingNavRow: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  floatingNavDock: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceGlass,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    elevation: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(20px) saturate(180%)' } as any) : {}),
  },
  floatingSearchCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surfaceGlass,
    borderWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(20px) saturate(180%)' } as any) : {}),
  },
  dockItem: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockIconPill: {
    width: 48,
    height: 34,
    borderRadius: 17,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockIconPillActive: {
    backgroundColor: colors.overlaySubtle,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 80,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: '700',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
    textAlign: 'center',
    lineHeight: 18,
  },
  albumRoot: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  albumTopBar: {
    height: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  albumBackButton: {
    padding: 8,
  },
  albumHeaderTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: '700',
  },
  albumTopActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  samsungPillSecondary: {
    backgroundColor: colors.surfaceInset,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  samsungPillSecondaryText: {
    color: colors.accent,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
  albumFavToggle: {
    padding: 6,
  },
  albumHero: {
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: colors.surface,
    marginBottom: 6,
  },
  albumHeroAvatarContainer: {
    marginBottom: 10,
  },
  albumHeroAvatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: colors.borderStrong,
    shadowColor: colors.bg,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 12,
  },
  avatarInitialLarge: {
    color: colors.accent,
    fontSize: typography.fontSize.display,
    fontWeight: '700',
  },
  albumHeroTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xl,
    fontWeight: '700',
    marginBottom: 3,
  },
  albumHeroCount: {
    color: colors.textMuted,
    fontSize: typography.fontSize.md,
    fontWeight: '500',
    marginTop: 3,
  },
  personaPhotosContent: {
    paddingBottom: 40,
  },
  galleryRow: {
    flexDirection: 'row',
  },
  dateSectionHeader: {
    height: 48,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
    justifyContent: 'center',
  },
  dateSectionTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.base,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  dateSectionSubtitle: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: '400',
    marginTop: 2,
    letterSpacing: -0.1,
  },
  albumPhotosGrid: {
    padding: 1,
    paddingBottom: 24,
  },
  albumPhotoItem: {
    flex: 1 / 3,
    aspectRatio: 1,
    padding: 1,
  },
  albumPhotoImg: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  // ---- Name screen (add / rename) ----
  nameScreenRoot: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  nameScreenTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  nameScreenBackButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.overlaySubtle,
    justifyContent: 'center',
    alignItems: 'center',
  },
  nameScreenRemoveTop: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.overlaySubtle,
  },
  nameScreenRemoveTopText: {
    color: colors.danger,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
  nameScreenBody: {
    flex: 1,
    paddingHorizontal: 24,
    paddingBottom: 24,
    justifyContent: 'space-between',
  },
  nameScreenHeroWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  nameScreenHero: {
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    shadowColor: colors.bg,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  nameScreenHeroInitial: {
    color: colors.accent,
    fontSize: typography.fontSize.display,
    fontWeight: '700',
  },
  nameScreenHeadingBlock: {
    alignItems: 'center',
    marginBottom: 16,
  },
  nameScreenTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xl,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  nameScreenField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: 18,
    paddingRight: 10,
    marginBottom: 18,
  },
  nameScreenInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    paddingVertical: 15,
    // Keeps the clear button from crowding the caret on both platforms.
    paddingRight: 4,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  nameScreenClearButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameScreenSuggestions: {
    marginBottom: 18,
  },
  nameScreenSuggestionsLabel: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
    textAlign: 'center',
  },
  nameScreenSuggestionsRow: {
    gap: 8,
    paddingRight: 4,
    justifyContent: 'center',
  },
  nameChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.overlaySubtle,
    borderWidth: 1,
    borderColor: colors.border,
    maxWidth: 160,
  },
  nameChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  nameChipText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
  nameChipTextActive: {
    color: colors.onLight,
  },
  nameScreenActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  nameScreenDiscardButton: {
    paddingHorizontal: 22,
    paddingVertical: 15,
    borderRadius: 999,
    backgroundColor: colors.overlaySubtle,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  nameScreenDiscardText: {
    color: colors.textSecondary,
    fontSize: typography.fontSize.base,
    fontWeight: '600',
  },
  nameScreenSaveButton: {
    flex: 1,
    backgroundColor: colors.accent,
    paddingVertical: 15,
    borderRadius: 999,
    alignItems: 'center',
  },
  nameScreenSaveButtonIdle: {
    backgroundColor: colors.accentBorder,
  },
  nameScreenSaveText: {
    color: colors.onAccent,
    fontSize: typography.fontSize.base,
    fontWeight: '700',
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: colors.bg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenCloseButton: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceGlass,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenImg: {
    width: '100%',
    height: '100%',
  },
  fullscreenBottomBar: {
    position: 'absolute',
    bottom: 30,
    left: 20,
    right: 20,
    backgroundColor: colors.surfaceGlass,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.surfaceInset,
    alignItems: 'center',
  },
  fullscreenPeopleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  settingsSheet: {
    position: 'absolute',
    top: 120,
    left: 20,
    right: 20,
    bottom: 120,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: colors.bg,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 14,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  },
  settingsSheetBackground: {
    flex: 1,
    backgroundColor: colors.overlayScrim,
    justifyContent: 'flex-end',
  },
  settingsSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  settingsSheetTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xl,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  settingsSheetClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settingsSheetSection: {
    padding: 16,
    paddingTop: 8,
    gap: 4,
  },
  settingsSheetRowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  settingsSheetAction: {
    color: colors.accent,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
  settingsSheetFooter: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: colors.overlaySubtle,
    alignItems: 'center',
  },
  settingsSheetFooterText: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: '500',
  },
  fullscreenPersonChip: {
    backgroundColor: colors.accent,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  fullscreenPersonChipText: {
    color: colors.onAccent,
    fontSize: typography.fontSize.sm,
    fontWeight: '600',
  },
  fullscreenDate: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: colors.accent,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
  },
  retryButtonText: {
    color: colors.onAccent,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
  },
});