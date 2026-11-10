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
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Animated,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
  initialWindowMetrics,
} from 'react-native-safe-area-context';

import { GalleryNative, type GalleryImage, type DecodedImage } from './src/native/gallery';
import PhotoViewer from './src/components/PhotoViewer';
import {
  ensureClusters,
  forgetImages,
  indexNewImages,
  invalidateClusterCache,
  loadState,
  maybeReclusterExact,
  namePerson,
  people,
  staleImageIds,
  type Person,
  type Persisted,
} from './src/index/galleryIndex';

import {
  IconPictures,
  IconPeople,
  IconPerson,
  IconAlbums,
  IconSearch,
  IconMoreVertical,
  IconClose,
  IconBack,
  IconStar,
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
  dateTaken?: number;
  location?: string;
};

type GallerySectionHeaderItem = {
  type: 'header';
  id: string;
  title: string;
  subtitle?: string;
  count: number;
};

type GallerySectionRowItem = {
  type: 'row';
  id: string;
  photos: PhotoItem[];
  columns: number;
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

function groupPhotosByDate(photos: PhotoItem[], columns: number): GallerySectionItem[] {
  if (!photos || photos.length === 0) return [];

  // Sort photos newest first by dateTaken.
  // If dateTaken is missing or equal, sort by id descending.
  const sorted = [...photos].sort((a, b) => {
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
        key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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

      const isToday = yr === nowYear && mo === nowMonth && dt === nowDate;
      const isYesterday = yr === yestYear && mo === yestMonth && dt === yestDate;
      const isCurrentYear = yr === nowYear;

      if (isToday) {
        title = 'Today';
        subtitle = undefined;
      } else if (isYesterday) {
        title = 'Yesterday';
        subtitle = undefined;
      } else if (isCurrentYear) {
        title = `${dayName}, ${dt} ${MONTH_NAMES[mo]}`;
        subtitle = undefined;
      } else {
        title = `${dt} ${MONTH_NAMES[mo]} ${yr}`;
        subtitle = undefined;
      }
    }

    // Add Section Header
    result.push({
      type: 'header',
      id: `sec_hdr_${g.key}`,
      title,
      subtitle,
      count: g.photos.length,
    });

    // Chunk photos into rows
    for (let i = 0; i < g.photos.length; i += columns) {
      result.push({
        type: 'row',
        id: `sec_row_${g.key}_${i}`,
        photos: g.photos.slice(i, i + columns),
        columns,
      });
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
      {item.photos.map(photo => (
        <TouchableOpacity
          key={photo.id}
          style={{ width: itemSize, height: itemSize }}
          activeOpacity={0.85}
          onPress={() => onPress(photo)}
        >
          <Image
            source={{ uri: photo.thumbUri || photo.uri }}
            style={styles.pictureImage}
            fadeDuration={0}
            resizeMethod="scale"
          />
        </TouchableOpacity>
      ))}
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
        resizeMethod="scale"
      />
    </TouchableOpacity>
  );
});

type PersonGridCardProps = {
  item: Person;
  thumb?: string;
  onSelect: (p: Person) => void;
  onRename: (p: Person) => void;
};

const PersonGridCard = React.memo(function PersonGridCard({
  item,
  thumb,
  onSelect,
  onRename,
}: PersonGridCardProps) {
  return (
    <View style={styles.personGridItem}>
      <TouchableOpacity
        style={styles.avatarContainer}
        activeOpacity={0.8}
        onPress={() => onSelect(item)}
      >
        {thumb ? (
          <Image source={{ uri: thumb }} style={styles.personAvatar} fadeDuration={0} />
        ) : (
          <View style={[styles.personAvatar, styles.avatarPlaceholder]}>
            <Text style={[styles.avatarInitial, styles.personAvatarInitial]}>
              {item.name ? item.name.charAt(0).toUpperCase() : '?'}
            </Text>
          </View>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.6}
        onPress={() => onRename(item)}
        hitSlop={{ top: 4, bottom: 8, left: 12, right: 12 }}
        style={styles.personNameTouch}
      >
        <Text
          style={[styles.personNameText, !item.name && styles.personNameAddText]}
          numberOfLines={1}
        >
          {item.name || 'Add name'}
        </Text>
      </TouchableOpacity>
    </View>
  );
});

const QuietProgressBar = React.memo(function QuietProgressBar({
  isScanning,
  percent,
  top = 0,
}: {
  isScanning: boolean;
  percent: number;
  top?: number;
}) {
  if (!isScanning || percent <= 0 || percent >= 100) return null;
  return (
    <View style={[styles.quietProgressContainer, { top }]}>
      <View style={styles.progressBarBackground}>
        <View style={[styles.progressBarFill, { width: `${percent}%` }]} />
      </View>
    </View>
  );
});

function GalleryMain() {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? (StatusBar.currentHeight || 44) : 0
  );
  const bottomInset = insets.bottom;
  const contentTopPadding = topInset + 56;

  const [activeMainTab, setActiveMainTab] = useState<MainTab>('pictures');
  const searchOriginTabRef = useRef<MainTab>('pictures');
  const [state, setState] = useState<Persisted>({ images: [], labels: {} });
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
  const revealDistance = 132;
  const headerHeight = topInset + 60;
  const headerTranslateY = scrollY.interpolate({
    inputRange: [-revealDistance, 0],
    outputRange: [0, -headerHeight],
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const headerOpacity = scrollY.interpolate({
    inputRange: [-revealDistance * 0.6, 0],
    outputRange: [1, 0],
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const onMainScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
        useNativeDriver: false,
      }),
    [scrollY]
  );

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

        const loaded = await loadState();
        // Same images array we already hold => keep the current state object so
        // an idle 25 s tick does not identity-churn every grid memo (a full
        // 6000-photo section rebuild) for nothing.
        setState(prev => (prev.images === loaded.images ? prev : loaded));

        const gallery = await GalleryNative.listImages();
        setGalleryPhotos(prev => (sameGallery(prev, gallery) ? prev : gallery));

        const stale = staleImageIds(loaded, gallery);
        let currentState = loaded;
        if (stale.length > 0) {
          currentState = await forgetImages(loaded, stale);
          setState(currentState);
        }

        // Check how many photos need indexing (newest first)
        const known = new Set(currentState.images.map(i => i.id));
        const pendingPhotos = gallery.filter(g => !known.has(g.id));

        if (pendingPhotos.length > 0) {
          setStatus({ kind: 'scanning', done: 0, total: pendingPhotos.length });
          lastProgressAtRef.current = Date.now();
          currentState = await indexNewImages(
            currentState,
            (done, total) => {
              // Progress bar updates at most ~3x/second (always on the first
              // and last photo); per-photo updates were pure render churn.
              const now = Date.now();
              if (done === 1 || done === total || now - lastProgressAtRef.current >= 300) {
                lastProgressAtRef.current = now;
                setStatus({ kind: 'scanning', done, total });
              }
            },
            intermediate => {
              setState(intermediate);
            },
            () => stopIndexingRef.current,
          );
          setState(currentState);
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
    // 1. Instantly load gallery photos from MediaStore for zero-delay Pictures launch
    GalleryNative.listImages()
      .then(photos => {
        if (Array.isArray(photos) && photos.length > 0) {
          setGalleryPhotos(prev => (sameGallery(prev, photos) ? prev : photos));
        }
      })
      .catch(e => console.warn('Fast photo listing error', e));

    (async () => {
      try {
        const initial = await loadState();
        if (initial && initial.images.length > 0) {
          // Normally the persisted clusters were stored with these images and
          // this is a no-op. If the app was killed mid-pass they were not, so
          // cluster here — time-sliced — instead of letting the first People
          // render block the UI for seconds.
          const warmed = await ensureClusters(initial);
          setState(warmed);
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
        if (!isIndexingRunningRef.current) {
          void startGentleIndexing();
        }
      } else if (nextAppState === 'background') {
        stopIndexingRef.current = true;
      }
    });

    // Walk new/changed photos every 25s while the app is foregrounded, but
    // only index what we have not seen yet. This is O(ns) per album just to
    // decide there is nothing new to do, instead of re-listing and
    // re-clustering the whole library on every tick.
    const interval = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      if (isIndexingRunningRef.current) return;
      void startGentleIndexing();
    }, 25000);

    return () => {
      stopIndexingRef.current = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [startGentleIndexing]);

  // Load avatar thumbnails gently without clogging the JS bridge or freezing UI
  useEffect(() => {
    if (!state) return;
    const groups = people(state);
    let cancelled = false;

    // Load thumbnails for people who do not yet have one cached
    const missing = groups.filter(p => !thumbsRef.current[p.id]);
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
          await new Promise(r => setTimeout(r, 16));
        } catch (e) {
          console.warn('Thumbnail failed', e);
        }
      }
      if (Object.keys(pendingBatch).length > 0) {
        setThumbs(prev => ({ ...prev, ...pendingBatch }));
        GalleryNative.writeText('thumbs.json', JSON.stringify(thumbsRef.current)).catch(() => {});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state]);

  // The person clusters only change when the index changes (photos added,
  // faces removed, or a label saved). `people()` is now O(1) when the array
  // of images is identical, so re-running it on every unrelated redraw is
  // pure wasted work. Keep a stable reference so this memo doesn't tear
  // down and rebuild the People list on every `setState` from the indexer
  // or the thumbnail loader.
  const allPeople = useMemo(() => (state ? people(state) : []), [state]);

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
    const favPhotos = state.images.filter(img => favImageIds.has(img.id));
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
    if (allPeople.some(p => !p.name) && !suggestions.includes('unnamed')) {
      suggestions.push('unnamed');
    }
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
      if (lower === 'favorites') return <IconStar size={11} color="#f5c518" filled />;
      if (lower === 'camera') return <IconCamera size={11} color="#8E8E93" />;
      if (lower === 'portraits') return <IconPerson size={11} color="#8E8E93" />;
      if (lower === 'group photos') return <IconPeople size={11} color="#8E8E93" />;
      if (lower === 'scenery') return <IconLandscape size={11} color="#8E8E93" />;
      if (lower === 'unnamed' || person) return <IconPerson size={11} color="#8E8E93" />;
      return <IconSearch size={10} color="#8E8E93" />;
    },
    [allPeople, thumbs]
  );

  const getRecentItemThumb = useCallback(
    (term: string) => {
      const lower = term.toLowerCase().trim();
      const person = allPeople.find(p => p.name && p.name.toLowerCase() === lower);
      if (person && thumbs[person.id]) {
        return { uri: thumbs[person.id], icon: null };
      }
      if (lower === 'favorites') {
        return { uri: null, icon: <IconStar size={15} color="#f5c518" filled /> };
      }
      if (lower === 'portraits' || person) {
        return { uri: null, icon: <IconPerson size={15} color="#8E8E93" /> };
      }
      if (lower.includes('group')) {
        return { uri: null, icon: <IconPeople size={15} color="#8E8E93" /> };
      }
      if (lower === 'camera') {
        return { uri: null, icon: <IconCamera size={15} color="#8E8E93" /> };
      }
      if (lower === 'scenery') {
        return { uri: null, icon: <IconLandscape size={15} color="#8E8E93" /> };
      }
      return { uri: null, icon: <IconSearch size={15} color="#8E8E93" /> };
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
      const next = await namePerson(state, targetId, trimmed, targetPerson);
      setState(next);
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
    return items.map(item => {
      const meta = photoMetaMap.get(item.id);
      return {
        id: item.id,
        uri: item.uri,
        thumbUri: (item as any).thumbUri || (Platform.OS === 'android' ? `content://com.app.gallery.thumb/${item.id}` : item.uri),
        dateTaken: item.dateTaken || meta?.dateTaken,
        location: (item as any).location || meta?.location,
      };
    });
  }, [filteredPictures, photoMetaMap]);

  const picturesSectionItems = useMemo(() => {
    return groupPhotosByDate(normalizedPictures, 4);
  }, [normalizedPictures]);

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
      const photos = list.map(p => ({ id: p.id, uri: p.uri, thumbUri: p.thumbUri }));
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
  const progressPercent =
    isScanning && status.total > 0 ? Math.round((status.done / status.total) * 100) : 0;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent={true} />
      {/* ================= STRETCHY PULL-TO-REVEAL SECTION HEADER ================= */}
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.stretchyHeader,
          {
            height: headerHeight,
            paddingTop: topInset,
            opacity: headerOpacity,
            transform: [{ translateY: headerTranslateY }],
          },
        ]}
      >
        <View style={styles.stretchyHeaderRow}>
          <Text style={styles.stretchyHeaderTitle} numberOfLines={1}>
            {sectionTitle}
          </Text>
        </View>
      </Animated.View>

      <QuietProgressBar isScanning={isScanning} percent={progressPercent} top={topInset + 4} />

      {/* ================= TOP-RIGHT THREE-DOT MENU ================= */}
      {previewPhotos.length === 0 && !selectedPerson && !selectedAlbum && !isSearchActive && (
        <>
          {/* Tap-outside layer. It sits above the content and the dock so the
              menu closes on the first stray tap instead of lingering. */}
          {menuOpen && (
            <TouchableOpacity
              style={styles.menuBackdrop}
              activeOpacity={1}
              onPress={() => setMenuOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss menu"
            />
          )}
          <View style={[styles.overflowMenuWrap, { top: topInset + 6 }]} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.glassIconButton}
              activeOpacity={0.7}
              onPress={() => setMenuOpen(prev => !prev)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="More options"
              accessibilityState={{ expanded: menuOpen }}
            >
              <IconMoreVertical size={20} color="#FFFFFF" />
            </TouchableOpacity>

            {/* Dropdown anchored below the icon. */}
            {menuOpen && (
              <View style={styles.overflowMenuPanel}>
                <TouchableOpacity
                  style={styles.overflowMenuItem}
                  activeOpacity={0.9}
                  onPress={() => {
                    setMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="menuitem"
                  accessibilityLabel="Settings"
                >
                  <Text style={styles.overflowMenuItemText}>Settings</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </>
      )}

      {/* Main Viewport */}
      <View style={styles.mainViewport}>
        {/* ================= TAB 1: PICTURES ================= */}
        <View style={[styles.tabContainer, activeMainTab !== 'pictures' && styles.hiddenTab]}>
          <FlatList<GallerySectionItem>
            data={picturesSectionItems}
            keyExtractor={item => item.id}
            onScroll={onMainScroll}
            scrollEventThrottle={16}
            overScrollMode="always"
            contentContainerStyle={[styles.picturesContent, { paddingTop: contentTopPadding }]}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
            windowSize={5}
            updateCellsBatchingPeriod={40}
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
            renderItem={({ item }) => {
              if (item.type === 'header') {
                return <DateSectionHeader item={item} />;
              }
              return (
                <GalleryPhotoRow
                  item={item}
                  itemSize={PICTURE_ITEM_SIZE_4}
                  gap={GRID_GAP}
                  onPress={handlePhotoPress}
                />
              );
            }}
          />
        </View>

        {/* ================= TAB 2: PEOPLE ================= */}
        <View style={[styles.tabContainer, activeMainTab !== 'people' && styles.hiddenTab]}>
          {/* Favorites Row */}
          {favoritePeople.length > 0 && (
            <View style={[styles.favoritesSection, { paddingTop: contentTopPadding }]}>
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

          {/* 4-Column People Grid */}
          <FlatList
            data={filteredPeople}
            numColumns={4}
            onScroll={onMainScroll}
            scrollEventThrottle={16}
            overScrollMode="always"
            keyExtractor={item => item.id}
            contentContainerStyle={[
              styles.gridContent,
              { paddingTop: favoritePeople.length > 0 ? 12 : contentTopPadding },
            ]}
            initialNumToRender={20}
            maxToRenderPerBatch={20}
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
                ) : (
                  <>
                    <Text style={styles.emptyTitle}>
                      {isScanning ? 'Updating…' : 'No People Found'}
                    </Text>
                    <Text style={styles.emptySubtitle}>
                      {isScanning
                        ? 'Finding and organizing people in your photos.'
                        : searchQuery
                        ? 'No one matches your search.'
                        : 'People will appear here automatically.'}
                    </Text>
                  </>
                )}
              </View>
            }
            renderItem={({ item }) => (
              <PersonGridCard
                item={item}
                thumb={thumbs[item.id]}
                onSelect={setSelectedPerson}
                onRename={handleOpenRename}
              />
            )}
          />
        </View>

        {/* ================= TAB 3: ALBUMS ================= */}
        <View style={[styles.tabContainer, activeMainTab !== 'albums' && styles.hiddenTab]}>
          <ScrollView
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
                      <IconStar size={size} color="#f5c518" filled />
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
                      style={[styles.albumCard, album.count === 0 && styles.albumCardEmpty]}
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
                          <View style={styles.albumCoverPlaceholder}>{albumIcon(30, '#8E8E93')}</View>
                        )}
                      </View>
                      <Text style={styles.albumCardTitle} numberOfLines={1}>
                        {album.title}
                      </Text>
                      <Text style={styles.albumCardCount}>
                        {album.count} {album.count === 1 ? 'photo' : 'photos'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </ScrollView>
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
        <View style={styles.floatingNavDock}>
          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'pictures' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => handleTabPress('pictures')}
          >
            <IconPictures size={20} color={activeMainTab === 'pictures' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'pictures' && styles.dockLabelActive]}>
              Pictures
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'people' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => handleTabPress('people')}
          >
            <IconPeople size={20} color={activeMainTab === 'people' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'people' && styles.dockLabelActive]}>
              People
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'albums' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => handleTabPress('albums')}
          >
            <IconAlbums size={20} color={activeMainTab === 'albums' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'albums' && styles.dockLabelActive]}>
              Albums
            </Text>
          </TouchableOpacity>

          {/* Search is an action, not a tab: it opens the full-screen search
              and returns to whichever tab the user was on. */}
          <TouchableOpacity
            style={styles.dockItem}
            activeOpacity={0.7}
            onPress={handleOpenSearchScreen}
            accessibilityRole="button"
            accessibilityLabel="Search"
          >
            <IconSearch size={20} color="#8E8E93" />
            <Text style={styles.dockLabel}>Search</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>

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
              <IconBack size={26} color="#ffffff" />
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

              {/* Rounded dark container for recent searches */}
              <View style={styles.recentSearchesContainer}>
                {recentSearches.length === 0 ? (
                  <View style={styles.recentEmptyContainer}>
                    <Text style={styles.recentEmptyText}>No recent searches</Text>
                  </View>
                ) : (
                  recentSearches.map((term, index) => {
                    const thumb = getRecentItemThumb(term);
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
                          <View style={styles.recentItemThumbContainer}>
                            {thumb.uri ? (
                              <Image source={{ uri: thumb.uri }} style={styles.recentItemThumbImg} fadeDuration={0} />
                            ) : (
                              thumb.icon
                            )}
                          </View>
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
                          <IconClose size={13} color="#8E8E93" />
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
                renderItem={({ item }) => {
                  if (item.type === 'header') {
                    return <DateSectionHeader item={item} />;
                  }
                  return (
                    <GalleryPhotoRow
                      item={item}
                      itemSize={PICTURE_ITEM_SIZE_4}
                      gap={GRID_GAP}
                      onPress={handlePhotoPress}
                    />
                  );
                }}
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
                  <IconSearch size={16} color="#8E8E93" />
                </View>
                <TextInput
                  ref={searchComposerInputRef}
                  style={styles.chatComposerTextInput}
                  placeholder="Search photos and people"
                  placeholderTextColor="#8E8E93"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={() => {
                    if (searchQuery.trim()) {
                      addRecentSearch(searchQuery.trim());
                    }
                  }}
                  autoFocus={true}
                  returnKeyType="search"
                  selectionColor="#0A84FF"
                  underlineColorAndroid="transparent"
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity
                    onPress={() => setSearchQuery('')}
                    style={styles.composerClearActionBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    activeOpacity={0.7}
                  >
                    <IconClose size={11} color="#8E8E93" />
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
                    <IconArrowUp size={15} color="#ffffff" strokeWidth={2.5} />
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
                <IconBack size={24} color="#ffffff" />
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
                  <IconStar size={20} color="#f5c518" filled={favorites[selectedPerson.id]} />
                </TouchableOpacity>
              </View>
            </View>

            <FlatList<GallerySectionItem>
              data={selectedPersonSectionItems}
              keyExtractor={item => item.id}
              contentContainerStyle={styles.personaPhotosContent}
              initialNumToRender={18}
              maxToRenderPerBatch={18}
              windowSize={5}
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
              renderItem={({ item }) => {
                if (item.type === 'header') {
                  return <DateSectionHeader item={item} />;
                }
                return (
                  <GalleryPhotoRow
                    item={item}
                    itemSize={PICTURE_ITEM_SIZE_3}
                    gap={GRID_GAP}
                    onPress={handlePhotoPress}
                  />
                );
              }}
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
                <IconBack size={24} color="#ffffff" />
              </TouchableOpacity>
              <Text style={styles.albumHeaderTitle} numberOfLines={1}>
                {selectedAlbum.title}
              </Text>
              <View style={{ width: 40 }} />
            </View>

            <FlatList<GallerySectionItem>
              data={selectedAlbumSectionItems}
              keyExtractor={item => item.id}
              contentContainerStyle={styles.personaPhotosContent}
              initialNumToRender={18}
              maxToRenderPerBatch={18}
              windowSize={5}
              renderItem={({ item }) => {
                if (item.type === 'header') {
                  return <DateSectionHeader item={item} />;
                }
                return (
                  <GalleryPhotoRow
                    item={item}
                    itemSize={PICTURE_ITEM_SIZE_3}
                    gap={GRID_GAP}
                    onPress={handlePhotoPress}
                  />
                );
              }}
            />
          </View>
        </View>
      )}

      {/* ================= SCREEN 3: Fullscreen Photo Viewer ================= */}
      {previewPhotos.length > 0 && (
        <View
          style={[
            StyleSheet.absoluteFillObject,
            styles.fullscreenContainer,
            { zIndex: 200, paddingTop: topInset },
          ]}
        >
          <PhotoViewer
            photos={previewPhotos}
            index={previewIndex}
            favorites={photoFavorites}
            onClose={closePreview}
            onShare={handleShare}
            onHeartToggle={handleHeartToggle}
            onDelete={handleDelete}
            onIndexChange={setPreviewIndex}
          />
        </View>
      )}

      {/* ============ Delete confirmation for the photo viewer ============ */}
      <Modal
        visible={!!pendingDelete}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={() => setPendingDelete(null)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Delete photo?</Text>
            <Text style={styles.confirmBody}>
              This photo will be permanently removed from this device.
            </Text>
            <View style={styles.confirmRow}>
              <TouchableOpacity
                style={styles.confirmButton}
                activeOpacity={0.7}
                onPress={() => setPendingDelete(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.confirmButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmButton, styles.confirmButtonDanger]}
                activeOpacity={0.7}
                onPress={() => {
                  void confirmDeletePhoto();
                }}
                accessibilityRole="button"
                accessibilityLabel="Delete"
              >
                <Text style={[styles.confirmButtonText, styles.confirmButtonTextDanger]}>
                  Delete
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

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
              <IconBack size={26} color="#ffffff" />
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
                  placeholderTextColor="#6e7480"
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
                    <IconClose size={13} color="#0b0c10" />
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
                  <IconClose size={20} color="#FFFFFF" />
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
    backgroundColor: '#000000', // Pure Samsung AMOLED Black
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
    justifyContent: 'flex-end',
  },
  stretchyHeaderRow: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  stretchyHeaderTitle: {
    color: '#ffffff',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.7,
    textShadowColor: 'rgba(0, 0, 0, 0.4)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  // Tap-outside layer behind the overflow menu. It sits above the content and
  // the dock (zIndex 999) so the first stray tap dismisses the menu instead of
  // switching tabs underneath it.
  menuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 1000,
    backgroundColor: 'transparent',
  },
  overflowMenuWrap: {
    position: 'absolute',
    right: 16,
    zIndex: 1001,
    alignItems: 'flex-end',
  },
  // Round glass icon button used by the top-right three-dot menu.
  glassIconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(20, 22, 32, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 10,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  },
  // Dropdown anchored under the three-dot button.
  overflowMenuPanel: {
    position: 'absolute',
    top: 52,
    right: 0,
    minWidth: 170,
    paddingVertical: 6,
    paddingHorizontal: 6,
    backgroundColor: 'rgba(20, 22, 32, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 12,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  },
  overflowMenuItem: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    minWidth: 150,
  },
  overflowMenuItemText: {
    color: '#ffffff',
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  searchScreenRoot: {
    flex: 1,
    backgroundColor: '#000000',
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
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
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
    color: '#ffffff',
    fontSize: 17,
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
    backgroundColor: '#1C1C1E',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 16,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    gap: 5,
  },
  suggestedPillIconWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  suggestedPillText: {
    color: '#E5E5EA',
    fontSize: 12.5,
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
    color: '#0A84FF',
    fontSize: 14,
    fontWeight: '600',
  },
  recentSearchesContainer: {
    backgroundColor: '#1C1C1E',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
  },
  recentSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    height: 48,
  },
  recentSearchRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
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
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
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
    color: '#ffffff',
    fontSize: 14.5,
    fontWeight: '400',
    marginLeft: 12,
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
    color: '#8E8E93',
    fontSize: 13.5,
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
    color: '#ffffff',
    fontSize: 17,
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
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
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
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    width: 72,
  },
  searchPersonCount: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 2,
  },
  bottomComposerWrapper: {
    paddingHorizontal: 14,
    paddingTop: 8,
    backgroundColor: '#000000',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.10)',
  },
  chatComposerPill: {
    height: 48,
    borderRadius: 24,
    backgroundColor: '#1C1C1E',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
    shadowColor: '#000000',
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
    color: '#ffffff',
    fontSize: 15.5,
    fontWeight: '400',
    paddingVertical: 0,
    height: 44,
    marginRight: 6,
  },
  composerClearActionBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 6,
  },
  composerSubmitBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#0A84FF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBarAppBadge: {
    color: '#8e939d',
    fontSize: 13,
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
    backgroundColor: '#000000',
  },
  oneUiHeading: {
    color: '#ffffff',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  quietProgressContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 998,
  },
  progressBarBackground: {
    height: 2,
    backgroundColor: '#1f2228',
    borderRadius: 1,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#0A84FF',
  },
  favoritesSection: {
    marginBottom: 16,
  },
  sectionTitle: {
    color: '#ffffff',
    fontSize: 16,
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
    borderColor: 'rgba(10, 132, 255, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
    shadowColor: 'rgba(10, 132, 255, 0.6)',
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
    borderColor: 'rgba(255, 255, 255, 0.2)',
    alignSelf: 'center',
  },
  favoriteName: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '500',
    textAlign: 'center',
  },
  gridContent: {
    paddingHorizontal: 10,
    paddingBottom: 110,
  },
  personGridItem: {
    flex: 1 / 4,
    alignItems: 'center',
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  avatarContainer: {
    position: 'relative',
    marginBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personAvatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#181b22',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 6,
    alignSelf: 'center',
  },
  avatarPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#181b22',
  },
  avatarInitial: {
    color: '#2d88ff',
    fontSize: 30,
    fontWeight: '700',
  },
  personAvatarInitial: {
    fontSize: 24,
  },
  favoriteButton: {
    position: 'absolute',
    top: -2,
    right: -2,
    padding: 4,
  },
  personNameTouch: {
    paddingVertical: 2,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  personNameText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    maxWidth: 80,
  },
  personNameAddText: {
    color: '#2d88ff',
    fontWeight: '500',
  },
  picturesContent: {
    paddingBottom: 110,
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
    backgroundColor: '#181b22',
  },
  albumsGrid: {
    padding: 16,
    paddingBottom: 110,
  },
  albumsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  albumCard: {
    width: '47%',
    marginBottom: 8,
  },
  albumCoverContainer: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: '#181b22',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 10,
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
  albumCardTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  albumCardCount: {
    color: '#8E8E93',
    fontSize: 12.5,
    fontWeight: '500',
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
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '500',
  },
  menuRowValue: {
    color: '#8e939d',
    fontSize: 14,
  },
  menuRowChevron: {
    color: '#8e939d',
    fontSize: 18,
    fontWeight: '300',
  },
  menuRowDivider: {
    height: 1,
    backgroundColor: '#262a34',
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
  floatingNavDock: {
    width: '100%',
    maxWidth: 420,
    height: 68,
    borderRadius: 36,
    backgroundColor: 'rgba(20, 22, 32, 0.85)',
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.7,
    shadowRadius: 32,
    elevation: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(20px) saturate(180%)' } as any) : {}),
  },
  dockItem: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    paddingVertical: 4,
    marginHorizontal: 2,
  },
  dockItemActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.24)',
    borderWidth: 1.2,
    borderColor: 'rgba(10, 132, 255, 0.6)',
    shadowColor: 'rgba(10, 132, 255, 0.5)',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
  },
  dockLabel: {
    fontSize: 10.5,
    color: '#8E8E93',
    marginTop: 2.5,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
  dockLabelActive: {
    color: '#FFFFFF',
    fontWeight: '700',
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 80,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: '#ffffff',
    fontSize: 19,
    fontWeight: '700',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#8e939d',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  albumRoot: {
    flex: 1,
    backgroundColor: '#000000',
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
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  albumTopActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  samsungPillSecondary: {
    backgroundColor: '#1f232d',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  samsungPillSecondaryText: {
    color: '#2d88ff',
    fontSize: 13,
    fontWeight: '600',
  },
  albumFavToggle: {
    padding: 6,
  },
  albumHero: {
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: '#181b22',
    marginBottom: 6,
  },
  albumHeroAvatarContainer: {
    marginBottom: 10,
  },
  albumHeroAvatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: '#181b22',
    borderWidth: 3,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 12,
  },
  avatarInitialLarge: {
    color: '#2d88ff',
    fontSize: 38,
    fontWeight: '700',
  },
  albumHeroTitle: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 3,
  },
  albumHeroCount: {
    color: '#8E8E93',
    fontSize: 13,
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
    paddingHorizontal: 16,
    paddingTop: 26,
    paddingBottom: 10,
    justifyContent: 'center',
  },
  dateSectionTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  dateSectionSubtitle: {
    color: '#8E8E93',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 2.5,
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
    backgroundColor: '#181b22',
  },
  // ---- Name screen (add / rename) ----
  nameScreenRoot: {
    flex: 1,
    backgroundColor: '#000000',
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
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  nameScreenRemoveTop: {
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  nameScreenRemoveTopText: {
    color: '#ff5f57',
    fontSize: 14,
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
    backgroundColor: '#12141a',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  nameScreenHeroInitial: {
    color: '#2d88ff',
    fontSize: 44,
    fontWeight: '700',
  },
  nameScreenHeadingBlock: {
    alignItems: 'center',
    marginBottom: 16,
  },
  nameScreenTitle: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  nameScreenField: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#12141a',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#343842',
    paddingLeft: 18,
    paddingRight: 10,
    marginBottom: 18,
  },
  nameScreenInput: {
    flex: 1,
    color: '#ffffff',
    fontSize: 17,
    paddingVertical: 15,
    // Keeps the clear button from crowding the caret on both platforms.
    paddingRight: 4,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  nameScreenClearButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameScreenSuggestions: {
    marginBottom: 18,
  },
  nameScreenSuggestionsLabel: {
    color: '#8e939d',
    fontSize: 12,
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
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    maxWidth: 160,
  },
  nameChipActive: {
    backgroundColor: '#2d88ff',
    borderColor: '#2d88ff',
  },
  nameChipText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  nameChipTextActive: {
    color: '#0b0c10',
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
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
  },
  nameScreenDiscardText: {
    color: '#e6e8ec',
    fontSize: 16,
    fontWeight: '600',
  },
  nameScreenSaveButton: {
    flex: 1,
    backgroundColor: '#2d88ff',
    paddingVertical: 15,
    borderRadius: 999,
    alignItems: 'center',
  },
  nameScreenSaveButtonIdle: {
    backgroundColor: 'rgba(45, 136, 255, 0.4)',
  },
  nameScreenSaveText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: '#000000',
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
    backgroundColor: 'rgba(30, 32, 38, 0.75)',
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
    backgroundColor: 'rgba(24, 27, 34, 0.85)',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#262a34',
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
    backgroundColor: '#12141a',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 14,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  },
  settingsSheetBackground: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  settingsSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 18,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.12)',
  },
  settingsSheetTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  settingsSheetClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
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
    color: '#0A84FF',
    fontSize: 14,
    fontWeight: '600',
  },
  settingsSheetFooter: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
  },
  settingsSheetFooterText: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '500',
  },
  fullscreenPersonChip: {
    backgroundColor: '#2d88ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  fullscreenPersonChipText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  fullscreenDate: {
    color: '#8e939d',
    fontSize: 12,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: '#0A84FF',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#1C1C1E',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 14,
  },
  confirmTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  confirmBody: {
    color: '#8e939d',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  confirmRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  confirmButton: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  confirmButtonDanger: {
    backgroundColor: 'rgba(255, 49, 0, 0.92)',
  },
  confirmButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  confirmButtonTextDanger: {
    color: '#ffffff',
  },
});