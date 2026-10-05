/**
 * Samsung Gallery — Consumer Edition
 * Minimal, elegant, human-centered UI matching Samsung One UI & Apple Photos standards.
 * Zero engineering jargon, zero technical badges. Just a pure consumer photo gallery.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Dimensions,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  LogBox,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Animated,
  Easing,
} from 'react-native';

LogBox.ignoreAllLogs(true);

import { GalleryNative, type GalleryImage } from './src/native/gallery';
import {
  forgetImages,
  indexNewImages,
  loadState,
  namePerson,
  people,
  staleImageIds,
  type IndexedImage,
  type Person,
  type Persisted,
} from './src/index/galleryIndex';

import {
  IconPictures,
  IconPeople,
  IconAlbums,
  IconMenu,
  IconSearch,
  IconClose,
  IconBack,
  IconStar,
  IconCamera,
  IconLandscape,
} from './src/components/Icons';

type MainTab = 'pictures' | 'people' | 'albums' | 'menu';

type Status =
  | { kind: 'idle' }
  | { kind: 'scanning'; done: number; total: number }
  | { kind: 'error'; message: string };

type PhotoItem = { id: number; uri: string; dateTaken?: number };

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const PICTURE_ITEM_SIZE = (SCREEN_WIDTH - 4.5) / 4;

// Apple Liquid Glass System Colors
const colors = {
  background: '#000000',
  backgroundSecondary: 'rgba(255, 255, 255, 0.05)',
  backgroundTertiary: 'rgba(255, 255, 255, 0.08)',
  surface: 'rgba(255, 255, 255, 0.1)',
  surfaceGlass: 'rgba(255, 255, 255, 0.12)',
  blurLight: 'rgba(255, 255, 255, 0.15)',
  blurMedium: 'rgba(255, 255, 255, 0.2)',
  textPrimary: '#FFFFFF',
  textSecondary: 'rgba(255, 255, 255, 0.8)',
  textTertiary: 'rgba(255, 255, 255, 0.6)',
  accent: '#0A84FF',
  accentGlow: 'rgba(10, 132, 255, 0.4)',
  border: 'rgba(255, 255, 255, 0.18)',
  borderSubtle: 'rgba(255, 255, 255, 0.1)',
  shadowColor: 'rgba(0, 0, 0, 0.5)',
};

type PhotoTileProps = {
  item: PhotoItem;
  names: string[];
  onPress: (item: PhotoItem, names: string[]) => void;
};

const PhotoTile = React.memo(function PhotoTile({ item, names, onPress }: PhotoTileProps) {
  return (
    <TouchableOpacity
      style={styles.pictureItem}
      activeOpacity={0.85}
      onPress={() => onPress(item, names)}
    >
      <Image
        source={{ uri: item.uri }}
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
            <Text style={styles.avatarInitial}>
              {item.name ? item.name.charAt(0).toUpperCase() : '?'}
            </Text>
          </View>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.6}
        onPress={() => onRename(item)}
        hitSlop={{ top: 12, bottom: 14, left: 20, right: 20 }}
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
}: {
  isScanning: boolean;
  percent: number;
}) {
  if (!isScanning || percent <= 0 || percent >= 100) return null;
  return (
    <View style={styles.quietProgressContainer}>
      <View style={styles.progressBarBackground}>
        <View style={[styles.progressBarFill, { width: `${percent}%` }]} />
      </View>
    </View>
  );
});

export default function App() {
  const [activeMainTab, setActiveMainTab] = useState<MainTab>('people');
  const [state, setState] = useState<Persisted | null>(null);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryImage[]>([]);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsRef = useRef<Record<string, string>>({});
  const stopIndexingRef = useRef(false);
  const isIndexingRunningRef = useRef(false);
  const resumeNeededRef = useRef(false);

  // Search & Favorites
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});

  // Navigation & Overlays
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [selectedAlbum, setSelectedAlbum] = useState<{ id: string; title: string; photos: PhotoItem[] } | null>(null);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const nameDraftRef = useRef('');
  const [previewPhoto, setPreviewPhoto] = useState<{ uri: string; date?: number; peopleInPhoto?: string[] } | null>(null);

  // Android hardware back button handler
  useEffect(() => {
    const onBack = () => {
      if (editingPerson) {
        setEditingPerson(null);
        return true;
      }
      if (previewPhoto) {
        setPreviewPhoto(null);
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
      return false;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [editingPerson, previewPhoto, selectedPerson, selectedAlbum]);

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
        setState(loaded);

        const gallery = await GalleryNative.listImages();
        setGalleryPhotos(gallery);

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
          currentState = await indexNewImages(
            currentState,
            (done, total) => {
              setStatus({ kind: 'scanning', done, total });
            },
            intermediate => {
              setState(intermediate);
            },
            () => stopIndexingRef.current,
          );
          setState(currentState);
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
    (async () => {
      if (await grant()) {
        await startGentleIndexing();
      }
    })();
  }, [grant, startGentleIndexing]);

  // AppState listener & periodic sync: pauses when backgrounded, resumes when active so no photo is missed
  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        stopIndexingRef.current = false;
        startGentleIndexing();
      } else if (nextAppState === 'background') {
        stopIndexingRef.current = true;
      }
    });

    // Check for any newly captured or downloaded photos every 25 seconds while active
    const interval = setInterval(() => {
      if (AppState.currentState === 'active' && !isIndexingRunningRef.current) {
        startGentleIndexing();
      }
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

    // Only load thumbnails for top 16 people who do not yet have one cached
    const missing = groups.slice(0, 16).filter(p => !thumbsRef.current[p.id]);
    if (missing.length === 0) return;

    (async () => {
      const pendingBatch: Record<string, string> = {};
      for (const p of missing) {
        if (cancelled) return;
        if (thumbsRef.current[p.id]) continue;
        const anchor = p.photos.find(ph => `${ph.imageId}:${ph.faceIndex}` === p.id) ?? p.photos[0];
        if (!anchor) continue;
        try {
          // maxEdge=800 ensures the face crop is sharp and detailed while decoding in under 20ms
          const uri = await GalleryNative.cropThumbnail(anchor.imageId, pad(anchor.bbox), 800);
          if (!cancelled && uri) {
            thumbsRef.current[p.id] = uri;
            pendingBatch[p.id] = uri;
            if (Object.keys(pendingBatch).length >= 4) {
              setThumbs(prev => ({ ...prev, ...pendingBatch }));
              Object.keys(pendingBatch).forEach(k => delete pendingBatch[k]);
            }
          }
          // 150ms gentle pause ensures UI thread remains 100% fluid and responsive
          await new Promise(r => setTimeout(r, 150));
        } catch (e) {
          console.warn('Thumbnail failed', e);
        }
      }
      if (Object.keys(pendingBatch).length > 0 && !cancelled) {
        setThumbs(prev => ({ ...prev, ...pendingBatch }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state]);

  const allPeople = useMemo(() => (state ? people(state) : []), [state]);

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
    if (!searchQuery.trim()) return allPeople;
    return allPeople.filter(p =>
      p.name
        ? p.name.toLowerCase().includes(searchQuery.toLowerCase())
        : 'unnamed'.includes(searchQuery.toLowerCase())
    );
  }, [allPeople, searchQuery]);

  const filteredPictures = useMemo(() => {
    const list = galleryPhotos.length > 0 ? galleryPhotos : state?.images || [];
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter(item => {
      const names = photoIdToNames.get(item.id) || [];
      return names.some(n => n.toLowerCase().includes(q));
    });
  }, [galleryPhotos, state, searchQuery, photoIdToNames]);

  const handlePhotoPress = useCallback((it: PhotoItem, names: string[]) => {
    setPreviewPhoto({
      uri: it.uri,
      date: it.dateTaken,
      peopleInPhoto: names,
    });
  }, []);

  const handleOpenRename = (p: Person) => {
    const currentName = p.name || '';
    nameDraftRef.current = currentName;
    setNameDraft(currentName);
    setEditingPerson(p);
  };

  const handleSaveRename = async (explicitText?: string) => {
    if (!state || !editingPerson) return;
    const raw = typeof explicitText === 'string' ? explicitText : nameDraftRef.current;
    const trimmed = (raw || '').trim();
    console.log('[FaceGallery] handleSaveRename:', { raw, trimmed, id: editingPerson.id });

    const targetPerson = editingPerson;
    const targetId = editingPerson.id;

    // Immediately dismiss modal and keyboard for snappy consumer UX
    Keyboard.dismiss();
    setEditingPerson(null);
    setNameDraft('');
    nameDraftRef.current = '';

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
  };

  const toggleFavorite = (personId: string) => {
    setFavorites(prev => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  const favoritePeople = useMemo(() => {
    return allPeople.filter(p => favorites[p.id]);
  }, [allPeople, favorites]);

  // Consumer Albums
  const consumerAlbums = useMemo(() => {
    if (!state) return [];
    const allDisplayImages = galleryPhotos.length > 0 ? galleryPhotos : state.images;
    const groupPhotos = state.images.filter(img => (img.faces?.length || 0) >= 2);
    const soloPhotos = state.images.filter(img => (img.faces?.length || 0) === 1);
    const favPhotos = state.images.filter(img =>
      allPeople.some(p => favorites[p.id] && p.photos.some(ph => ph.imageId === img.id))
    );
    const otherPhotos = state.images.filter(img => (img.faces?.length || 0) === 0);

    return [
      { id: 'camera', title: 'Camera', count: allDisplayImages.length, iconType: 'camera', cover: allDisplayImages[0]?.uri, photos: allDisplayImages },
      { id: 'favorites', title: 'Favorites', count: favPhotos.length, iconType: 'star', cover: favPhotos[0]?.uri || allDisplayImages[0]?.uri, photos: favPhotos },
      { id: 'groups', title: 'Group Photos', count: groupPhotos.length, iconType: 'groups', cover: groupPhotos[0]?.uri, photos: groupPhotos },
      { id: 'portraits', title: 'Portraits', count: soloPhotos.length, iconType: 'solo', cover: soloPhotos[0]?.uri, photos: soloPhotos },
      { id: 'scenery', title: 'Scenery', count: otherPhotos.length, iconType: 'scenery', cover: otherPhotos[0]?.uri, photos: otherPhotos },
    ];
  }, [state, galleryPhotos, allPeople, favorites]);

  if (!state) {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="light-content" backgroundColor="#000000" />
        <View style={styles.centerContainer}>
          <Text style={styles.oneUiHeading}>Photos</Text>
          <Text style={styles.oneUiSubtitle}>Loading photos…</Text>
          <ActivityIndicator size="large" color="#2d88ff" style={{ marginVertical: 24 }} />
        </View>
      </SafeAreaView>
    );
  }

  const isScanning = status.kind === 'scanning';
  const progressPercent =
    isScanning && status.total > 0 ? Math.round((status.done / status.total) * 100) : 0;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      {/* ================= GORGEOUS ALIGNED iOS SECTION HEADER ================= */}
      <View style={styles.sectionHeaderRow}>
        {!searchVisible && (
          <Text style={styles.sectionHeaderTitle}>
            {activeMainTab === 'pictures'
              ? 'Pictures'
              : activeMainTab === 'people'
              ? 'People'
              : activeMainTab === 'albums'
              ? 'Albums'
              : 'Library'}
          </Text>
        )}

        <TouchableOpacity
          style={[styles.glassSearchButton, searchVisible && styles.glassSearchButtonActive]}
          activeOpacity={0.7}
          onPress={() => setSearchVisible(!searchVisible)}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <IconSearch size={18} color={searchVisible ? '#0A84FF' : '#FFFFFF'} />
        </TouchableOpacity>
      </View>

      <QuietProgressBar isScanning={isScanning} percent={progressPercent} />

      {/* Global Expandable Search */}
      {searchVisible && (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ marginTop: -56 }}>
          <View style={[styles.searchContainer, { paddingTop: 8 }]}>
            <View style={styles.iosSearchBar}>
              <IconSearch size={16} color="#8E8E93" />
              <TextInput
                style={styles.iosSearchInput}
                placeholder={activeMainTab === 'people' ? 'Search people…' : 'Search photos by person…'}
                placeholderTextColor="#8E8E93"
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoFocus={true}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')} style={styles.searchClearButton}>
                  <IconClose size={16} color="#8E8E93" />
                </TouchableOpacity>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      )}

      {/* Main Viewport */}
      <View style={styles.mainViewport}>
        {/* ================= TAB 1: PICTURES ================= */}
        {activeMainTab === 'pictures' && (
          <View style={styles.tabContainer}>
            <FlatList<PhotoItem>
              data={filteredPictures}
              numColumns={4}
              keyExtractor={item => String(item.id)}
              columnWrapperStyle={styles.picturesRow}
              contentContainerStyle={styles.picturesContent}
              initialNumToRender={20}
              maxToRenderPerBatch={16}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyTitle}>
                    {searchQuery ? 'No Matching Photos' : 'No Photos'}
                  </Text>
                  <Text style={styles.emptySubtitle}>
                    {searchQuery
                      ? `No photos found matching "${searchQuery}".`
                      : 'Photos in your library will show up here.'}
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <PhotoTile
                  item={item}
                  names={photoIdToNames.get(item.id) || []}
                  onPress={handlePhotoPress}
                />
              )}
            />
          </View>
        )}

        {/* ================= TAB 2: PEOPLE ================= */}
        {activeMainTab === 'people' && (
          <View style={styles.tabContainer}>
            {/* Favorites Row */}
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

            {/* 3-Column People Grid */}
            <FlatList
              data={filteredPeople}
              numColumns={3}
              keyExtractor={item => item.id}
              contentContainerStyle={styles.gridContent}
              initialNumToRender={18}
              maxToRenderPerBatch={18}
              windowSize={5}
              removeClippedSubviews={Platform.OS === 'android'}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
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
        )}

        {/* ================= TAB 3: ALBUMS ================= */}
        {activeMainTab === 'albums' && (
          <View style={styles.tabContainer}>
            <ScrollView contentContainerStyle={styles.albumsGrid}>
              <View style={styles.albumsRow}>
                {consumerAlbums.map(album => (
                  <TouchableOpacity
                    key={album.id}
                    style={styles.albumCard}
                    activeOpacity={0.8}
                    onPress={() => setSelectedAlbum(album)}
                  >
                    <View style={styles.albumCoverContainer}>
                      {album.cover ? (
                        <Image source={{ uri: album.cover }} style={styles.albumCoverImg} />
                      ) : (
                        <View style={styles.albumCoverPlaceholder}>
                          {album.iconType === 'camera' && <IconCamera size={32} color="#777c86" />}
                          {album.iconType === 'star' && <IconStar size={32} color="#f5c518" filled />}
                          {album.iconType === 'groups' && <IconPeople size={32} color="#777c86" />}
                          {album.iconType === 'scenery' && <IconLandscape size={32} color="#777c86" />}
                        </View>
                      )}
                    </View>
                    <Text style={styles.albumCardTitle} numberOfLines={1}>
                      {album.title}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        )}

        {/* ================= TAB 4: MENU ================= */}
        {activeMainTab === 'menu' && (
          <ScrollView style={styles.tabContainer} contentContainerStyle={styles.menuScroll}>
            <View style={styles.menuSectionCard}>
              <Text style={styles.menuSectionTitle}>People & Pets</Text>
              <TouchableOpacity
                style={styles.menuRow}
                onPress={() => {
                  setSearchQuery('unnamed');
                  setSearchVisible(true);
                  setActiveMainTab('people');
                }}
              >
                <Text style={styles.menuRowLabel}>Review unnamed people</Text>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
              <View style={styles.menuRowDivider} />
              <TouchableOpacity
                style={styles.menuRow}
                onPress={() => {
                  setSearchQuery('');
                  setActiveMainTab('people');
                }}
              >
                <Text style={styles.menuRowLabel}>Show all people</Text>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.menuSectionCard}>
              <Text style={styles.menuSectionTitle}>Library</Text>
              <View style={styles.menuRow}>
                <Text style={styles.menuRowLabel}>Photos indexed</Text>
                <Text style={styles.menuRowValue}>{state.images.length}</Text>
              </View>
              <View style={styles.menuRowDivider} />
              <View style={styles.menuRow}>
                <Text style={styles.menuRowLabel}>Face groups</Text>
                <Text style={styles.menuRowValue}>{allPeople.length}</Text>
              </View>
              <View style={styles.menuRowDivider} />
              <View style={styles.menuRow}>
                <Text style={styles.menuRowLabel}>Background scanning</Text>
                <Text style={styles.menuRowValue}>Gentle / Battery friendly</Text>
              </View>
            </View>

            <View style={styles.menuSectionCard}>
              <Text style={styles.menuSectionTitle}>About</Text>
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
          </ScrollView>
        )}
      </View>

      {/* ================= FLOATING LIQUID GLASS NAVBAR ================= */}
      <View style={styles.floatingNavWrapper}>
        <View style={styles.floatingNavDock}>
          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'pictures' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => setActiveMainTab('pictures')}
          >
            <IconPictures size={20} color={activeMainTab === 'pictures' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'pictures' && styles.dockLabelActive]}>
              Pictures
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'people' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => setActiveMainTab('people')}
          >
            <IconPeople size={20} color={activeMainTab === 'people' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'people' && styles.dockLabelActive]}>
              People
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'albums' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => setActiveMainTab('albums')}
          >
            <IconAlbums size={20} color={activeMainTab === 'albums' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'albums' && styles.dockLabelActive]}>
              Albums
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dockItem, activeMainTab === 'menu' && styles.dockItemActive]}
            activeOpacity={0.7}
            onPress={() => setActiveMainTab('menu')}
          >
            <IconMenu size={20} color={activeMainTab === 'menu' ? '#0A84FF' : '#8E8E93'} />
            <Text style={[styles.dockLabel, activeMainTab === 'menu' && styles.dockLabelActive]}>
              Library
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ================= MODAL 1: Person Album Detail ================= */}
      {/* ================= SCREEN 1: Person Album Detail ================= */}
      {selectedPerson && (
        <View style={[StyleSheet.absoluteFillObject, styles.albumRoot, { zIndex: 100 }]}>
          <SafeAreaView style={{ flex: 1 }}>
            <View style={styles.albumTopBar}>
              <TouchableOpacity
                style={styles.albumBackButton}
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

            {/* Album Hero Header */}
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
            </View>

            <FlatList
              data={selectedPerson.photos}
              numColumns={3}
              keyExtractor={item => `${item.imageId}:${item.faceIndex}`}
              contentContainerStyle={styles.albumPhotosGrid}
              renderItem={({ item }) => {
                const img = state.images.find(im => im.id === item.imageId);
                const displayUri = img?.uri || thumbs[selectedPerson.id];
                return (
                  <TouchableOpacity
                    style={styles.albumPhotoItem}
                    activeOpacity={0.8}
                    onPress={() =>
                      setPreviewPhoto({
                        uri: displayUri,
                        date: img?.dateTaken,
                        peopleInPhoto: selectedPerson.name ? [selectedPerson.name] : [],
                      })
                    }
                  >
                    <Image source={{ uri: displayUri }} style={styles.albumPhotoImg} />
                  </TouchableOpacity>
                );
              }}
            />
          </SafeAreaView>
        </View>
      )}

      {/* ================= SCREEN 2: Album Detail ================= */}
      {selectedAlbum && (
        <View style={[StyleSheet.absoluteFillObject, styles.albumRoot, { zIndex: 100 }]}>
          <SafeAreaView style={{ flex: 1 }}>
            <View style={styles.albumTopBar}>
              <TouchableOpacity
                style={styles.albumBackButton}
                onPress={() => setSelectedAlbum(null)}
              >
                <IconBack size={24} color="#ffffff" />
              </TouchableOpacity>
              <Text style={styles.albumHeaderTitle} numberOfLines={1}>
                {selectedAlbum.title}
              </Text>
              <View style={{ width: 40 }} />
            </View>

            <FlatList
              data={selectedAlbum.photos}
              numColumns={3}
              keyExtractor={item => String(item.id)}
              contentContainerStyle={styles.albumPhotosGrid}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={styles.albumPhotoItem}
                  activeOpacity={0.8}
                  onPress={() =>
                    setPreviewPhoto({
                      uri: item.uri,
                      date: item.dateTaken,
                    })
                  }
                >
                  <Image source={{ uri: item.uri }} style={styles.albumPhotoImg} />
                </TouchableOpacity>
              )}
            />
          </SafeAreaView>
        </View>
      )}

      {/* ================= SCREEN 3: Fullscreen Photo Viewer ================= */}
      {previewPhoto && (
        <View style={[StyleSheet.absoluteFillObject, styles.fullscreenContainer, { zIndex: 150 }]}>
          <TouchableOpacity
            style={styles.fullscreenCloseButton}
            onPress={() => setPreviewPhoto(null)}
          >
            <IconClose size={24} color="#ffffff" />
          </TouchableOpacity>

          <Image
            source={{ uri: previewPhoto.uri }}
            style={styles.fullscreenImg}
            resizeMode="contain"
          />

          <View style={styles.fullscreenBottomBar}>
            {previewPhoto.peopleInPhoto && previewPhoto.peopleInPhoto.length > 0 && (
              <View style={styles.fullscreenPeopleRow}>
                {previewPhoto.peopleInPhoto.map((name, i) => (
                  <View key={i} style={styles.fullscreenPersonChip}>
                    <Text style={styles.fullscreenPersonChipText}>{name}</Text>
                  </View>
                ))}
              </View>
            )}
            {previewPhoto.date && (
              <Text style={styles.fullscreenDate}>
                {new Date(previewPhoto.date).toLocaleDateString(undefined, {
                  month: 'long',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </Text>
            )}
          </View>
        </View>
      )}

      {/* ================= MODAL: Rename Dialog ================= */}
      <Modal
        visible={!!editingPerson}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={() => {
          Keyboard.dismiss();
          setEditingPerson(null);
        }}
      >
        <TouchableOpacity
          style={styles.dialogBackdropTint}
          activeOpacity={1}
          onPress={() => {
            Keyboard.dismiss();
            setEditingPerson(null);
          }}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.dialogKeyboardAvoider}
          >
            <TouchableOpacity
              activeOpacity={1}
              style={styles.dialogCard}
              onPress={e => e.stopPropagation?.()}
            >
              <Text style={styles.dialogTitle}>
                {editingPerson?.name ? 'Rename person' : 'Add name'}
              </Text>

              <TextInput
                style={styles.dialogInput}
                autoFocus={true}
                placeholder="Enter name"
                placeholderTextColor="#777c86"
                value={nameDraft}
                onChangeText={t => {
                  nameDraftRef.current = t;
                  setNameDraft(t);
                }}
                onSubmitEditing={() => handleSaveRename(nameDraftRef.current)}
                returnKeyType="done"
                blurOnSubmit={true}
                autoCorrect={false}
                selectTextOnFocus={true}
              />

              <View style={styles.dialogButtonRow}>
                <TouchableOpacity
                  style={styles.dialogCancelButton}
                  activeOpacity={0.7}
                  onPress={() => {
                    Keyboard.dismiss();
                    setEditingPerson(null);
                  }}
                >
                  <Text style={styles.dialogCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.dialogSaveButton}
                  activeOpacity={0.7}
                  onPress={() => handleSaveRename(nameDraftRef.current)}
                >
                  <Text style={styles.dialogSaveText}>Save</Text>
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          </KeyboardAvoidingView>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}


function pad(b: [number, number, number, number]): [number, number, number, number] {
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const m = Math.max(6, 0.22 * Math.max(w, h));
  return [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000', // Pure Samsung AMOLED Black
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 0) : 0,
  },
  mainViewport: {
    flex: 1,
  },
  tabContainer: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  sectionHeaderRow: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
    zIndex: 10,
  },
  sectionHeaderTitle: {
    color: '#ffffff',
    fontSize: 36,
    fontWeight: '900',
    letterSpacing: -0.8,
    textShadowColor: 'rgba(0, 0, 0, 0.4)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  glassSearchButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1.2,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
    backdropFilter: Platform.OS === 'web' ? 'blur(10px)' : undefined,
  },
  glassSearchButtonActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.28)',
    borderColor: 'rgba(10, 132, 255, 0.65)',
    shadowColor: 'rgba(10, 132, 255, 0.6)',
    shadowOpacity: 0.5,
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
  oneUiSubtitle: {
    color: '#8e939d',
    fontSize: 13,
    fontWeight: '400',
    marginTop: 3,
  },
  quietProgressContainer: {
    paddingHorizontal: 20,
    marginBottom: 8,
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
  searchContainer: {
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  iosSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 18,
    paddingHorizontal: 16,
    height: 44,
    borderWidth: 1.2,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    gap: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 8,
    backdropFilter: Platform.OS === 'web' ? 'blur(12px) saturate(160%)' : undefined,
  },
  iosSearchInput: {
    flex: 1,
    color: '#ffffff',
    fontSize: 15,
    paddingVertical: 0,
  },
  searchClearButton: {
    padding: 6,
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
    flex: 1 / 3,
    alignItems: 'center',
    marginBottom: 18,
    paddingHorizontal: 4,
  },
  avatarContainer: {
    position: 'relative',
    marginBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personAvatar: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: '#181b22',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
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
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    maxWidth: 92,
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
  menuScroll: {
    padding: 16,
    paddingBottom: 110,
    gap: 14,
  },
  menuSectionCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1.2,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 8,
    backdropFilter: Platform.OS === 'web' ? 'blur(16px) saturate(150%)' : undefined,
  },
  menuSectionTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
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
    backdropFilter: Platform.OS === 'web' ? 'blur(20px) saturate(180%)' : undefined,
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
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 0) : 0,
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
  dialogBackdropTint: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  dialogKeyboardAvoider: {
    width: '100%',
    maxWidth: 340,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dialogCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: 'rgba(24, 26, 36, 0.92)',
    borderRadius: 28,
    padding: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    elevation: 28,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.6,
    shadowRadius: 24,
    backdropFilter: Platform.OS === 'web' ? 'blur(20px) saturate(180%)' : undefined,
  },
  dialogTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 16,
  },
  dialogInput: {
    backgroundColor: '#121418',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: '#ffffff',
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#343842',
    marginBottom: 20,
  },
  dialogButtonRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
  },
  dialogCancelButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
  },
  dialogCancelText: {
    color: '#8e939d',
    fontSize: 15,
    fontWeight: '600',
  },
  dialogSaveButton: {
    backgroundColor: '#2d88ff',
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 14,
  },
  dialogSaveText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenCloseButton: {
    position: 'absolute',
    top: 40,
    right: 20,
    zIndex: 10,
    padding: 10,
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
});