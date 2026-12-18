/**
 * Samsung Gallery — Consumer Edition
 * Minimal, elegant, human-centered UI matching Samsung One UI & Apple Photos standards.
 * Zero engineering jargon, zero technical badges. Just a pure consumer photo gallery.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { version as APP_VERSION } from './package.json';
import {
  AppState,
  BackHandler,
  Dimensions,
  FlatList,
  Image,
  Keyboard,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
  Animated,
  Linking,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
  initialWindowMetrics,
} from 'react-native-safe-area-context';

import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { GalleryNative, type GalleryImage } from './src/native/gallery';
import { facesIn, detectPets, detectObjects, detectExpression, detectScene, encodeClipImage, encodeClipText, CLIP_MODEL_ID, releaseSessions } from './src/ml/ort';
import { parseSearchQuery } from './src/index/smartSearch';
import { type ViewerFacePerson } from './src/components/MediaViewer';
import { ZoomableMediaGrid } from './src/components/ZoomableMediaGrid';
import {
  SharedElement,
  type SharedRect,
  measureElementRect,
  runWithViewTransition,
  useSharedCardTransition,
} from './src/components/SharedTransition';
const MediaViewer = React.lazy(() => import('./src/components/MediaViewer'));
const idKeyExtractor = (item: { id: string }) => item.id;
import { colors, motion, radii, spacing, typography, webGlass } from './src/theme/tokens';
import {
  ensureClusters,
  findAmbiguousPair,
  forgetImages,
  indexNewImages,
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
  IconVideo,
  IconClock,
  IconDelete,
  IconShare,
  IconCopy,
  IconPencil,
  IconSparkles,
  IconSettings,
  IconMoreVertical,
  IconGlobe,
  IconGitHub,
  IconInstagram,
  IconLinkedIn,
  IconMail,
} from './src/components/Icons';
import { EmptyStateIllustration } from './src/components/EmptyStateIllustration';
import { UpdateModal } from './src/components/UpdateModal';
import { AppUpdaterBridge } from './src/updater/updater';
import type { DownloadProgress, UpdateCheckResult, UpdatePhase } from './src/updater/types';
import { shouldPromptForUpdate } from './src/updater/version';

type MainTab = 'pictures' | 'people' | 'albums';

type Status =
  | { kind: 'idle' }
  | { kind: 'scanning'; done: number; total: number }
  | { kind: 'error'; message: string };

type MediaItem = {
  id: number;
  uri: string;
  thumbUri?: string;
  width?: number;
  height?: number;
  dateTaken?: number;
  location?: string;
  mediaType?: 'image' | 'video';
  durationMs?: number;
  burstCount?: number;
  burstItems?: MediaItem[];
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
  photos: MediaItem[];
  columns: number;
  rowHeight?: number;
  tileWidths?: number[];
};

type GallerySectionItem = GallerySectionHeaderItem | GallerySectionRowItem;

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const GRID_GAP = 1.5;
const PICTURE_ITEM_SIZE_4 = (SCREEN_WIDTH - GRID_GAP * 3) / 4;

const DAY_NAMES = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'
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
    return `${SHORT_MONTH_NAMES[mo]} ${yr}`;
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
        ? `${ws.getDate()} – ${we.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]}`
        : `${ws.getDate()} – ${we.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} ${ws.getFullYear()}`;
    }
    return ws.getFullYear() === nowYear
      ? `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]}`
      : `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]} ${ws.getFullYear()}`;
  }
  return yr === nowYear
    ? `${dt} ${SHORT_MONTH_NAMES[mo]}`
    : `${dt} ${SHORT_MONTH_NAMES[mo]} ${yr}`;
}

function openExternalUrl(url: string) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (url.startsWith('mailto:')) {
      window.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return;
  }
  Linking.openURL(url).catch(() => {});
}

// Exact integer column-width distribution (mirrors SpannableGridLayoutManager.calculateCellBorders)
// so adjacent grid tiles flush cleanly with zero sub-pixel gaps or 1px overflow.
function computeExactColumnWidths(totalW: number, count: number, gap: number): number[] {
  const avail = Math.max(count, Math.floor(totalW) - gap * (count - 1));
  const base = Math.floor(avail / count);
  const rem = avail % count;
  const widths = new Array<number>(count);
  let acc = 0;
  for (let k = 0; k < count; k++) {
    acc += rem;
    if (acc > 0 && count - acc < rem) {
      widths[k] = base + 1;
      acc -= count;
    } else {
      widths[k] = base;
    }
  }
  return widths;
}

function groupMediaByDate(
  photos: MediaItem[],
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
    photos: MediaItem[];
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
        title = yr === nowYear ? SHORT_MONTH_NAMES[mo] : `${SHORT_MONTH_NAMES[mo]} ${yr}`;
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
          title = `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} – ${we.getDate()} ${SHORT_MONTH_NAMES[we.getMonth()]}`;
        } else {
          title = `${ws.getDate()} ${SHORT_MONTH_NAMES[ws.getMonth()]} ${ws.getFullYear()}`;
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
          title = `${dayName.slice(0, 3)}, ${dt} ${SHORT_MONTH_NAMES[mo]}`;
        } else {
          title = `${dt} ${SHORT_MONTH_NAMES[mo]} ${yr}`;
        }
      }
    }

    // Populate section subtitle from the group's dominant location/bucket.
    if (!subtitle && granularity !== 'year') {
      const counts = new Map<string, number>();
      for (const ph of g.photos) {
        const loc = ph.location?.trim();
        if (loc) counts.set(loc, (counts.get(loc) || 0) + 1);
      }
      let bestLoc: string | undefined;
      let bestCnt = 0;
      for (const [loc, cnt] of counts.entries()) {
        if (cnt > bestCnt) {
          bestCnt = cnt;
          bestLoc = loc;
        }
      }
      if (bestLoc) subtitle = bestLoc;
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

    // Group consecutive burst / multi-shot images (same bucket, <= 1.5s apart)
    // into a single cover tile without picking a subjective "best shot".
    const displayPhotos: MediaItem[] = [];
    if (granularity === 'day' && g.photos.length > 1) {
      let i = 0;
      while (i < g.photos.length) {
        const first = g.photos[i];
        if (first.mediaType === 'video' || !first.dateTaken) {
          displayPhotos.push(first);
          i++;
          continue;
        }
        const stack: MediaItem[] = [first];
        let j = i + 1;
        while (j < g.photos.length) {
          const prev = g.photos[j - 1];
          const cur = g.photos[j];
          if (
            cur.mediaType === 'video' ||
            !cur.dateTaken ||
            !prev.dateTaken ||
            (cur.location || '') !== (first.location || '') ||
            Math.abs(prev.dateTaken - cur.dateTaken) > 2500
          ) {
            break;
          }
          stack.push(cur);
          j++;
        }
        let best = first;
        if (stack.length > 1) {
          for (const candidate of stack) {
            const cPx = (candidate.width ?? 0) * (candidate.height ?? 0);
            const bPx = (best.width ?? 0) * (best.height ?? 0);
            if (cPx > bPx) best = candidate;
          }
        }
        displayPhotos.push(
          stack.length > 1 ? { ...best, burstCount: stack.length, burstItems: stack } : first
        );
        i = j;
      }
    } else {
      displayPhotos.push(...g.photos);
    }

    // Justified row packing for zoomed-in modes (< 4 cols):
    // when adding item `i` overflows `containerWidth`, compare shrinkHeight vs expandHeight.
    if (columns < 4 && containerWidth > 0) {
      const baseHeight =
        columns === 2
          ? Math.round(containerWidth * 0.56)
          : Math.round(containerWidth * 0.34);
      const minRowHeight = Math.round(baseHeight * 0.62);
      const maxRowHeight = Math.round(baseHeight * 1.48);
      const maxPerRow = columns === 2 ? 3 : 4;

      const getAr = (ph: MediaItem) =>
        ph.width && ph.height && ph.width > 0 && ph.height > 0
          ? Math.max(0.45, Math.min(2.4, ph.width / ph.height))
          : 1;

      const rawRows: { start: number; photos: MediaItem[]; ars: number[]; height: number; isTrailingSingle: boolean }[] = [];
      let i = 0;
      while (i < displayPhotos.length) {
        const rowPhotos: MediaItem[] = [];
        const rowArs: number[] = [];
        let sumAr = 0;
        const rowStart = i;

        while (i < displayPhotos.length) {
          const ph = displayPhotos[i];
          const ar = getAr(ph);
          const nextCount = rowPhotos.length + 1;
          const nextSumAr = sumAr + ar;
          const availWith = containerWidth - GRID_GAP * (nextCount - 1);
          const shrinkH = availWith / nextSumAr;

          if (rowPhotos.length === 0) {
            rowPhotos.push(ph);
            rowArs.push(ar);
            sumAr = nextSumAr;
            i++;
            continue;
          }

          if (shrinkH >= baseHeight && nextCount < maxPerRow) {
            rowPhotos.push(ph);
            rowArs.push(ar);
            sumAr = nextSumAr;
            i++;
            continue;
          }

          const availWithout = containerWidth - GRID_GAP * (rowPhotos.length - 1);
          const expandH = availWithout / sumAr;
          const shrinkCloser =
            shrinkH >= minRowHeight &&
            nextCount <= maxPerRow &&
            Math.abs(shrinkH - baseHeight) < Math.abs(expandH - baseHeight);

          if (shrinkCloser) {
            rowPhotos.push(ph);
            rowArs.push(ar);
            sumAr = nextSumAr;
            i++;
          }
          break;
        }

        const availW = containerWidth - GRID_GAP * (rowPhotos.length - 1);
        const rawH = Math.round(availW / Math.max(0.01, sumAr));
        const isLast = i >= displayPhotos.length;
        const isTrailingSingle = isLast && rowPhotos.length === 1;
        const rowHeight = Math.max(
          minRowHeight,
          Math.min(isTrailingSingle ? baseHeight : maxRowHeight, rawH)
        );
        rawRows.push({ start: rowStart, photos: rowPhotos, ars: rowArs, height: rowHeight, isTrailingSingle });
      }

      for (const r of rawRows) {
        const availW = Math.floor(containerWidth) - GRID_GAP * (r.photos.length - 1);
        const totalAr = r.ars.reduce((acc, v) => acc + v, 0);
        const tileWidths: number[] = [];
        if (r.isTrailingSingle) {
          tileWidths.push(Math.min(availW, Math.max(40, Math.round(r.height * r.ars[0]))));
        } else {
          let usedW = 0;
          for (let k = 0; k < r.photos.length; k++) {
            const isLastTile = k === r.photos.length - 1;
            const w = isLastTile
              ? Math.max(40, availW - usedW)
              : Math.max(40, Math.floor((availW * r.ars[k]) / totalAr));
            tileWidths.push(w);
            usedW += w;
          }
        }
        result.push({
          type: 'row',
          id: `sec_row_${g.key}_${r.start}`,
          photos: r.photos,
          columns,
          rowHeight: r.height,
          tileWidths,
        });
      }
    } else {
      const exactRowWidths =
        containerWidth > 0 ? computeExactColumnWidths(containerWidth, columns, GRID_GAP) : undefined;
      const exactRowHeight = exactRowWidths ? exactRowWidths[0] : undefined;
      for (let i = 0; i < displayPhotos.length; i += columns) {
        const slice = displayPhotos.slice(i, i + columns);
        result.push({
          type: 'row',
          id: `sec_row_${g.key}_${i}`,
          photos: slice,
          columns,
          rowHeight: exactRowHeight,
          tileWidths: exactRowWidths ? exactRowWidths.slice(0, slice.length) : undefined,
        });
      }
    }
  }

  return result;
}

/**
 * Cheap structural comparison of two MediaStore listings. The background sync
 * re-lists the whole gallery every 25 s; when nothing changed we keep the old
 * array identity so `filteredPictures` / `groupMediaByDate` / the FlatList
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
  compact = false,
}: {
  item: GallerySectionHeaderItem;
  compact?: boolean;
}) {
  return (
    <View style={[styles.dateSectionHeader, compact && styles.dateSectionHeaderCompact]}>
      <Text
        style={[styles.dateSectionTitle, compact && styles.dateSectionTitleCompact]}
        numberOfLines={1}
      >
        {item.title}
      </Text>
      {!compact && item.subtitle ? (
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

type GalleryMediaRowProps = {
  item: GallerySectionRowItem;
  itemSize: number;
  gap: number;
  onPress: (p: MediaItem, rect?: SharedRect | null) => void;
  onLongPress?: (p: MediaItem) => void;
  multiSelectActive?: boolean;
  selectedIds?: Set<number>;
};

const GalleryMediaRow = React.memo(function GalleryMediaRow({
  item,
  itemSize,
  gap,
  onPress,
  onLongPress,
  multiSelectActive = false,
  selectedIds,
}: GalleryMediaRowProps) {
  return (
    <View style={[styles.galleryRow, { gap, marginBottom: gap }]}>
      {item.photos.map((photo, idx) => {
        const tileWidth = item.tileWidths?.[idx] ?? itemSize;
        const tileHeight = item.rowHeight ?? itemSize;
        const isSelected = multiSelectActive && Boolean(selectedIds?.has(photo.id));
        return (
          <TouchableOpacity
            key={photo.id}
            style={{ width: tileWidth, height: tileHeight }}
            activeOpacity={0.85}
            onLongPress={() => onLongPress?.(photo)}
            delayLongPress={260}
            onPress={async e => {
              if (multiSelectActive) {
                onPress(photo, null);
                return;
              }
              const rect = await measureElementRect(e?.currentTarget, 0);
              onPress(photo, rect);
            }}
          >
            <Image
              source={{ uri: photo.thumbUri || photo.uri }}
              style={[styles.pictureImage, isSelected && styles.pictureImageSelected]}
              fadeDuration={0}
              resizeMode="cover"
            />
            {photo.mediaType === 'video' && item.columns < 8 && (
              <View style={styles.videoBadge}>
                <View style={styles.videoPlayTri} />
                <Text style={styles.videoDurationText}>
                  {formatVideoDuration(photo.durationMs)}
                </Text>
              </View>
            )}
            {multiSelectActive && (
              <View style={[styles.selectCheckCircle, isSelected && styles.selectCheckCircleActive]}>
                {isSelected ? <Text style={styles.selectCheckMark}>✓</Text> : null}
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
});

type PersonGridCardProps = {
  item: Person;
  thumb?: string;
  fallbackThumb?: string;
  cardWidth: number;
  cardHeight: number;
  selected?: boolean;
  selectionActive?: boolean;
  onSelect: (p: Person, rect?: SharedRect | null) => void;
  onLongPress?: (p: Person) => void;
  onThumbError?: (p: Person) => void;
};

const PersonGridCard = React.memo(function PersonGridCard({
  item,
  thumb,
  fallbackThumb,
  cardWidth,
  cardHeight,
  selected,
  selectionActive,
  onSelect,
  onLongPress,
  onThumbError,
}: PersonGridCardProps) {
  const cardRef = useRef<any>(null);
  const [failedUris, setFailedUris] = useState<Record<string, true>>({});
  const primaryThumb = thumb && !failedUris[thumb] ? thumb : undefined;
  const effectiveThumb = primaryThumb || (fallbackThumb && !failedUris[fallbackThumb] ? fallbackThumb : undefined);
  return (
    <View style={[styles.personGridItem, { width: cardWidth }]}>
      <SharedElement name={`person-card-${item.id}`}>
        <TouchableOpacity
          ref={cardRef}
          style={[
            styles.avatarContainer,
            { width: cardWidth, height: cardHeight },
            selected && { borderWidth: 2, borderColor: colors.accent },
          ]}
          activeOpacity={0.8}
          onLongPress={() => onLongPress?.(item)}
          delayLongPress={280}
          onPress={async e => {
            if (selectionActive) {
              onSelect(item, null);
              return;
            }
            const rect = await measureElementRect(e?.currentTarget || cardRef.current, 16);
            onSelect(item, rect);
          }}
        >
          {effectiveThumb ? (
            <Image
              source={{ uri: effectiveThumb }}
              style={styles.personAvatar}
              resizeMode="cover"
              fadeDuration={0}
              onError={() => {
                setFailedUris(prev => (prev[effectiveThumb] ? prev : { ...prev, [effectiveThumb]: true }));
                if (effectiveThumb === thumb) {
                  onThumbError?.(item);
                }
              }}
            />
          ) : (
            <View style={[styles.personAvatar, styles.avatarPlaceholder]}>
              <Text style={[styles.avatarInitial, styles.personAvatarInitial]}>
                {item.name ? item.name.charAt(0).toUpperCase() : '?'}
              </Text>
            </View>
          )}
          {item.name ? (
            <View style={styles.personCardOverlay} pointerEvents="none">
              <Text style={styles.personNameText} numberOfLines={1}>
                {item.name}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>
      </SharedElement>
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
  const [petImageIds, setPetImageIds] = useState<number[]>([]);
  const [eventCollections, setEventCollections] = useState<Array<{ id: number; title: string; mediaIds: number[] }>>([]);
  const [duplicateMediaIds, setDuplicateMediaIds] = useState<number[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    GalleryNative.getPetsFromDb()
      .then(rows => {
        if (Array.isArray(rows) && rows.length > 0) {
          setPetImageIds(Array.from(new Set(rows.map((r: any) => Number(r.imageId)).filter(Boolean))));
        }
      })
      .catch(() => {});
    GalleryNative.buildEventCollectionsDb()
      .then(() => GalleryNative.getCollectionsDb())
      .then(cols => {
        if (Array.isArray(cols)) setEventCollections(cols);
      })
      .catch(() => {});
    GalleryNative.getHiddenMediaIdsDb()
      .then(ids => {
        if (Array.isArray(ids) && ids.length > 0) setHiddenIds(new Set(ids));
      })
      .catch(() => {});
    GalleryNative.getDuplicateGroupsDb()
      .then(groups => {
        if (Array.isArray(groups)) {
          setDuplicateMediaIds(Array.from(new Set(groups.flatMap(g => g.mediaIds || []))));
        }
      })
      .catch(() => {});
  }, []);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryImage[]>([]);

  // Full-screen photo viewer (SCREEN 3): the list being browsed + position.
  const [previewPhotos, setPreviewPhotos] = useState<
    { id: number; uri: string; thumbUri?: string }[]
  >([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewSourceRect, setPreviewSourceRect] = useState<SharedRect | null>(null);
  // Per-photo favorite heart in the viewer, persisted separately from person
  // favorites (keyed by photo id as a string so JSON round-trips unchanged).
  const [photoFavorites, setPhotoFavorites] = useState<Record<string, boolean>>({});
  const [trashedPhotos, setTrashedPhotos] = useState<MediaItem[]>([]);
  const [recycleBinOpen, setRecycleBinOpen] = useState(false);

  // Overflow menu in the top-right corner. One anchored dropdown panel with a
  // single Settings entry; tapping anywhere outside dismisses it.
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsRef = useRef<Record<string, string>>({});
  const refreshingThumbsRef = useRef<Set<string>>(new Set());
  const stopIndexingRef = useRef(false);
  const isIndexingRunningRef = useRef(false);
  const resumeNeededRef = useRef(false);
  const galleryPhotosRef = useRef<GalleryImage[]>([]);
  const lastMediaFingerprintRef = useRef<string | null>(null);
  const isScrollingRef = useRef(false);
  const deferredAiStateRef = useRef<Persisted | null>(null);
  const deferredDbPeopleRef = useRef<Person[] | null>(null);
  // Throttle for the scanning indicator: one setState per photo over a
  // 6000-photo pass is hundreds of renders a minute of pure progress-bar churn.
  const lastProgressAtRef = useRef(0);

  // Search & Favorites
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [personSearchBarOpen, setPersonSearchBarOpen] = useState(false);
  const [personSearchDraft, setPersonSearchDraft] = useState('');
  const [personSearchPills, setPersonSearchPills] = useState<string[]>([]);
  const [obsMatchesByTerm, setObsMatchesByTerm] = useState<Record<string, Set<number>>>({});
  const [clipMatchIds, setClipMatchIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    const q = (personSearchPills.length > 0 ? personSearchPills.join(' ') : searchQuery).trim();
    if (Platform.OS !== 'android' || q.length < 2) {
      setObsMatchesByTerm(prev => (Object.keys(prev).length === 0 ? prev : {}));
      setClipMatchIds(prev => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const { tokenGroups } = parseSearchQuery(q);
    const uniqueTerms = Array.from(new Set(tokenGroups.flat())).filter(t => t.length >= 2);
    let cancelled = false;
    if (uniqueTerms.length > 0) {
      Promise.all(
        uniqueTerms.map(async term => {
          const ids = await GalleryNative.searchObservationsDb(term).catch(() => []);
          return [term, new Set(Array.isArray(ids) ? ids : [])] as const;
        })
      )
        .then(entries => {
          if (cancelled) return;
          const next: Record<string, Set<number>> = {};
          for (const [term, set] of entries) next[term] = set;
          setObsMatchesByTerm(next);
        })
        .catch(() => {});
    } else {
      setObsMatchesByTerm(prev => (Object.keys(prev).length === 0 ? prev : {}));
    }

    // P1 (Immich-inspired): On-device CLIP semantic search
    if (personSearchPills.length === 0 && q.length >= 3) {
      encodeClipText(q)
        .then(async vec => {
          if (cancelled || !vec) return;
          const hits = await GalleryNative.searchMediaByEmbeddingDb(CLIP_MODEL_ID, vec, 120, 0.22).catch(() => []);
          if (cancelled) return;
          setClipMatchIds(new Set(hits.map(h => h.mediastoreId)));
        })
        .catch(() => {});
    } else {
      setClipMatchIds(prev => (prev.size === 0 ? prev : new Set()));
    }
    return () => {
      cancelled = true;
    };
  }, [searchQuery, personSearchPills]);
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [licensesOpen, setLicensesOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<UpdatePhase>('available');
  const [updateProgress, setUpdateProgress] = useState<DownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [manualUpdateStatus, setManualUpdateStatus] = useState<string | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [inAppUpdatesEnabled, setInAppUpdatesEnabled] = useState(false);
  const downloadedApkPathRef = useRef<string | null>(null);
  const skippedVersionRef = useRef<number>(0);
  const pendingEnableUpdatesRef = useRef(false);

  const persistUpdaterPrefs = useCallback(async (patch: Record<string, unknown>) => {
    try {
      const raw = await GalleryNative.readText('updater_prefs.json').catch(() => null);
      const prev = raw ? JSON.parse(raw) : {};
      await GalleryNative.writeText('updater_prefs.json', JSON.stringify({ ...prev, ...patch }));
    } catch {
      // Ignore prefs write failure.
    }
  }, []);

  const handleToggleInAppUpdates = useCallback(
    async (next: boolean) => {
      if (!AppUpdaterBridge.isSupported) {
        setInAppUpdatesEnabled(next);
        setManualUpdateStatus(next ? 'Enabled for preview (Android only)' : null);
        return;
      }
      if (!next) {
        setInAppUpdatesEnabled(false);
        await persistUpdaterPrefs({ inAppUpdatesEnabled: false });
        return;
      }
      const allowed = await AppUpdaterBridge.canInstallPackages().catch(() => false);
      if (allowed) {
        setInAppUpdatesEnabled(true);
        await persistUpdaterPrefs({ inAppUpdatesEnabled: true });
      } else {
        pendingEnableUpdatesRef.current = true;
        await AppUpdaterBridge.openInstallPermissionSettings().catch(() => {
          pendingEnableUpdatesRef.current = false;
        });
      }
    },
    [persistUpdaterPrefs]
  );

  const runUpdateCheck = useCallback(async (isManual: boolean) => {
    if (!AppUpdaterBridge.isSupported) {
      if (isManual) setManualUpdateStatus('Available on Android builds');
      return;
    }
    if (isCheckingUpdate) return;
    if (isManual) {
      setIsCheckingUpdate(true);
      setManualUpdateStatus('Checking…');
    }
    try {
      const prefsRaw = await GalleryNative.readText('updater_prefs.json').catch(() => null);
      const prefs = prefsRaw ? JSON.parse(prefsRaw) : {};
      const now = Date.now();
      const lastCheckAt = typeof prefs?.lastCheckAt === 'number' ? prefs.lastCheckAt : 0;
      const skipped = typeof prefs?.skippedVersionCode === 'number' ? prefs.skippedVersionCode : 0;
      const enabled = Boolean(prefs?.inAppUpdatesEnabled);
      skippedVersionRef.current = skipped;

      if (!isManual && (!enabled || now - lastCheckAt < 24 * 60 * 60 * 1000)) {
        return;
      }

      const res = await AppUpdaterBridge.checkForUpdate();
      await persistUpdaterPrefs({ lastCheckAt: now });

      if (shouldPromptForUpdate(res, skipped, isManual)) {
        setUpdateInfo(res);
        setUpdatePhase('available');
        setUpdateProgress(null);
        setUpdateError(null);
        setUpdateModalOpen(true);
        if (isManual) setManualUpdateStatus(`Version ${res.latestVersionName} available`);
      } else if (isManual) {
        setManualUpdateStatus('You’re up to date');
      }
    } catch (e: any) {
      if (isManual) {
        setManualUpdateStatus(e?.message || 'Could not check for updates');
      }
    } finally {
      if (isManual) setIsCheckingUpdate(false);
    }
  }, [isCheckingUpdate, persistUpdaterPrefs]);

  const launchDownloadedInstall = useCallback(async (apkPath: string, versionCode: number) => {
    const canInstall = await AppUpdaterBridge.canInstallPackages();
    if (!canInstall) {
      setUpdatePhase('permission_required');
      return;
    }
    setUpdatePhase('installing');
    try {
      const outcome = await AppUpdaterBridge.installApk(apkPath, versionCode);
      if (outcome === 'cancelled') {
        setUpdatePhase('available');
      } else if (outcome === 'failed') {
        setUpdateError('Installation did not complete. Please try again.');
        setUpdatePhase('error');
      } else {
        setUpdateModalOpen(false);
      }
    } catch (e: any) {
      setUpdateError(e?.message || 'Could not launch installer.');
      setUpdatePhase('error');
    }
  }, []);

  const handleDownloadAndInstall = useCallback(async () => {
    if (!updateInfo) return;
    setUpdatePhase('downloading');
    setUpdateProgress({ downloadedBytes: 0, totalBytes: updateInfo.apkSizeBytes, progress: 0 });
    setUpdateError(null);
    try {
      const apkPath = await AppUpdaterBridge.downloadUpdate(updateInfo, p => setUpdateProgress(p));
      downloadedApkPathRef.current = apkPath;
      await launchDownloadedInstall(apkPath, updateInfo.latestVersionCode);
    } catch (e: any) {
      const msg = e?.message || 'Download failed.';
      if (msg.toLowerCase().includes('cancel')) {
        setUpdatePhase('available');
      } else {
        setUpdateError(msg);
        setUpdatePhase('error');
      }
    }
  }, [updateInfo, launchDownloadedInstall]);

  const handleSkipUpdateVersion = useCallback(async () => {
    if (!updateInfo) return;
    skippedVersionRef.current = updateInfo.latestVersionCode;
    try {
      const prefsRaw = await GalleryNative.readText('updater_prefs.json').catch(() => null);
      const prefs = prefsRaw ? JSON.parse(prefsRaw) : {};
      await GalleryNative.writeText(
        'updater_prefs.json',
        JSON.stringify({ ...prefs, skippedVersionCode: updateInfo.latestVersionCode })
      );
    } catch {
      // Ignore prefs write failure.
    }
    setUpdateModalOpen(false);
  }, [updateInfo]);

  useEffect(() => {
    if (!AppUpdaterBridge.isSupported) return;
    let cancelled = false;
    GalleryNative.readText('updater_prefs.json')
      .then(async raw => {
        if (cancelled) return;
        const prefs = raw ? JSON.parse(raw) : {};
        const enabled = Boolean(prefs?.inAppUpdatesEnabled);
        if (enabled) {
          const allowed = await AppUpdaterBridge.canInstallPackages().catch(() => false);
          if (!cancelled) setInAppUpdatesEnabled(allowed);
        }
      })
      .catch(() => {});
    AppUpdaterBridge.getCurrentAppInfo()
      .then(info => {
        if (cancelled || !info) return;
        if (info.justUpdated) {
          AppUpdaterBridge.cleanupUpdateCache().catch(() => {});
        }
      })
      .catch(() => {});
    const timer = setTimeout(() => {
      if (!cancelled && AppState.currentState === 'active') {
        void runUpdateCheck(false);
      }
    }, 5000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [runUpdateCheck]);

  useEffect(() => {
    if (!AppUpdaterBridge.isSupported) return;
    const sub = AppState.addEventListener('change', async next => {
      if (next !== 'active') return;
      if (pendingEnableUpdatesRef.current) {
        pendingEnableUpdatesRef.current = false;
        const allowed = await AppUpdaterBridge.canInstallPackages().catch(() => false);
        setInAppUpdatesEnabled(allowed);
        await persistUpdaterPrefs({ inAppUpdatesEnabled: allowed });
      }
      if (updatePhase === 'permission_required' && updateInfo && downloadedApkPathRef.current) {
        void launchDownloadedInstall(downloadedApkPathRef.current, updateInfo.latestVersionCode);
      }
    });
    return () => sub.remove();
  }, [updatePhase, updateInfo, launchDownloadedInstall, persistUpdaterPrefs]);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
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
    if (Platform.OS === 'web') {
      const vv = typeof window !== 'undefined' ? window.visualViewport : undefined;
      if (!vv) return;
      const updateWebKeyboard = () => {
        const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        // Ignore minor browser-chrome / zoom changes; soft keyboards are > 80px.
        setKeyboardOffset(offset > 80 ? offset : 0);
      };
      updateWebKeyboard();
      vv.addEventListener('resize', updateWebKeyboard);
      vv.addEventListener('scroll', updateWebKeyboard);
      return () => {
        vv.removeEventListener('resize', updateWebKeyboard);
        vv.removeEventListener('scroll', updateWebKeyboard);
      };
    }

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
  const [personSourceRect, setPersonSourceRect] = useState<SharedRect | null>(null);
  const [personHeaderHeight, setPersonHeaderHeight] = useState(0);
  const [personMenuOpen, setPersonMenuOpen] = useState(false);
  const [mergePickerOpen, setMergePickerOpen] = useState(false);
  const [mergeSearchDraft, setMergeSearchDraft] = useState('');
  const [personMergeHistory, setPersonMergeHistory] = useState<
    Array<{ id: number; sourceUid: string; sourceName?: string; faceCount: number; mergedAtMs: number }>
  >([]);
  const [unmergePickerOpen, setUnmergePickerOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [multiSelectActive, setMultiSelectActive] = useState(false);
  const [selectedMediaIds, setSelectedMediaIds] = useState<Set<number>>(() => new Set());
  const [multiSelectMoreOpen, setMultiSelectMoreOpen] = useState(false);
  const [slideshowIndex, setSlideshowIndex] = useState(0);
  const slideCrossfade = useRef(new Animated.Value(0)).current;

  // Double-buffered 2-layer crossfade (mirrors SearchCreatureSlideshow2 mSlidePages[2]).
  useEffect(() => {
    if (!selectedPerson) {
      setSlideshowIndex(0);
      setPersonMenuOpen(false);
      setMergePickerOpen(false);
      setUnmergePickerOpen(false);
      setPersonSearchBarOpen(false);
      setPersonSearchDraft('');
      setPersonSearchPills([]);
      slideCrossfade.setValue(0);
      return;
    }
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active' || previewPhotos.length > 0 || personSearchPills.length > 0) {
        return;
      }
      setSlideshowIndex(prev => {
        const next = prev + 1;
        const toValue = next % 2 === 1 ? 1 : 0;
        Animated.timing(slideCrossfade, {
          toValue,
          duration: 550,
          useNativeDriver: true,
        }).start();
        return next;
      });
    }, 3400);
    return () => clearInterval(timer);
  }, [selectedPerson, slideCrossfade, previewPhotos.length, personSearchPills.length]);
  const [selectedAlbum, setSelectedAlbum] = useState<{ id: string; title: string; photos: MediaItem[] } | null>(null);
  const [albumSourceRect, setAlbumSourceRect] = useState<SharedRect | null>(null);
  const [, setMenuTriggerRect] = useState<SharedRect | null>(null);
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
    previewPhotos.length > 0 ||
      selectedPerson ||
      selectedAlbum ||
      isSearchActive ||
      recycleBinOpen ||
      settingsOpen
  );

  // Pinch-to-zoom grid state shared across Pictures, Person detail, and Album detail:
  // 2 (editorial collage), 3 (compact collage), 4 (default), 6 (weekly), 8 (monthly), 12 (yearly).
  const { width: winWidth } = useWindowDimensions();
  const [gridZoomIndex, setGridZoomIndex] = useState<number>(2);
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
  const picturesGranularityLabel =
    picturesGranularity === 'day'
      ? 'Day'
      : picturesGranularity === 'week'
      ? 'Week'
      : picturesGranularity === 'month'
      ? 'Month'
      : 'Year';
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
            duration: motion.duration.fast,
            easing: motion.easing.easeOut,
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
      duration: isInsideDetail ? motion.duration.base : motion.duration.medium,
      easing: isInsideDetail ? motion.easing.easeIn : motion.easing.easeOut,
      useNativeDriver: true,
    }).start();
  }, [isInsideDetail, navAnim]);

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
      if (multiSelectActive) {
        setMultiSelectActive(false);
        setSelectedMediaIds(new Set());
        setMultiSelectMoreOpen(false);
        return true;
      }
      if (licensesOpen) {
        setLicensesOpen(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (recycleBinOpen) {
        setRecycleBinOpen(false);
        return true;
      }
      if (selectedPerson) {
        if (personSearchPills.length > 0) {
          setPersonSearchPills([]);
          setPersonSearchDraft('');
          return true;
        }
        if (personSearchBarOpen) {
          setPersonSearchBarOpen(false);
          Keyboard.dismiss();
          return true;
        }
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
    personSearchPills.length,
    personSearchBarOpen,
    selectedAlbum,
    recycleBinOpen,
    multiSelectActive,
    settingsOpen,
    licensesOpen,
    isSearchActive,
    menuOpen,
    handleCloseSearchScreen,
    closeNameScreen,
  ]);

  const reloadInFlightRef = useRef<Promise<void> | null>(null);
  const reloadDeviceMedia = useCallback(async () => {
    if (reloadInFlightRef.current) return reloadInFlightRef.current;
    const task = (async () => {
      try {
        const first = await GalleryNative.listImagesPage(100, 0);
        if (Array.isArray(first.items) && first.items.length > 0) {
          galleryPhotosRef.current = first.items;
          setGalleryPhotos(prev => (sameGallery(prev, first.items) ? prev : first.items));
          GalleryNative.writeText('gallery_cache.json', JSON.stringify(first.items.slice(0, 120))).catch(() => {});
        }
        if (first.hasMore) {
          await new Promise(r => setTimeout(r, 250));
          const all = await GalleryNative.listImages();
          if (Array.isArray(all) && all.length > 0) {
            galleryPhotosRef.current = all;
            setGalleryPhotos(prev => (sameGallery(prev, all) ? prev : all));
          }
        }
        try {
          lastMediaFingerprintRef.current = await GalleryNative.getMediaFingerprint();
        } catch {
          // Ignore fingerprint error.
        }
        if (Platform.OS === 'android') {
          await GalleryNative.syncMedia().catch(() => {});
          const ppl = await GalleryNative.getPeopleFromDb().catch(() => []);
          if (Array.isArray(ppl) && ppl.length > 0) setDbPeople(ppl);
        }
      } catch (e) {
        console.warn('reloadDeviceMedia error', e);
      } finally {
        reloadInFlightRef.current = null;
      }
    })();
    reloadInFlightRef.current = task;
    return task;
  }, []);

  const grant = useCallback(async () => {
    if (Platform.OS === 'web') return true;
    if (Platform.OS !== 'android') {
      setStatus({ kind: 'error', message: 'Supported on Android and Web.' });
      return false;
    }
    const granted = await GalleryNative.requestPermission();
    if (!granted) {
      setStatus({ kind: 'error', message: 'Turn on access to see your photos and videos.' });
      return false;
    }
    setStatus(prev => (prev.kind === 'error' ? { kind: 'idle' } : prev));
    if (galleryPhotosRef.current.length === 0) {
      await reloadDeviceMedia();
    }
    return true;
  }, [reloadDeviceMedia]);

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
                let faces: Awaited<ReturnType<typeof facesIn>> = [];
                if ((g as any).mediaType === 'video') {
                  const frames = await GalleryNative.extractVideoFrames(g.id, 1, 60, 640);
                  let videoClipSaved = false;
                  for (const frame of frames) {
                    while (isScrollingRef.current && !stopIndexingRef.current) {
                      await new Promise(r => setTimeout(r, 120));
                    }
                    if (stopIndexingRef.current) break;
                    const bin = atob(frame.rgbaBase64);
                    const rgba = new Uint8Array(bin.length);
                    for (let k = 0; k < bin.length; k++) rgba[k] = bin.charCodeAt(k);
                    if (!videoClipSaved) {
                      videoClipSaved = true;
                      const clipVec = await encodeClipImage(rgba, frame.width, frame.height).catch(() => null);
                      if (clipVec) {
                        await GalleryNative.saveMediaEmbeddingDb(g.id, CLIP_MODEL_ID, clipVec).catch(() => {});
                      }
                    }
                    const frameFaces = await facesIn(rgba, frame.width, frame.height);
                    for (const ff of frameFaces) {
                      // Deduplicate nearly identical face embeddings within the same video
                      const isDup = faces.some(existing => {
                        let dot = 0;
                        for (let d = 0; d < ff.embedding.length; d++) {
                          dot += ff.embedding[d] * existing.embedding[d];
                        }
                        return dot >= 0.85;
                      });
                      if (!isDup) faces.push(ff);
                    }
                    await new Promise(r => setTimeout(r, 16));
                  }
                } else {
                  const { rgba, width, height } = await GalleryNative.decodeImage(g.id);
                  faces = await facesIn(rgba, width, height);
                  if (faces.length > 0) {
                    const topFace = faces[0];
                    const expr = await detectExpression(rgba, width, height, topFace.bbox).catch(() => null);
                    if (expr) {
                      await GalleryNative.saveObservationDb(g.id, 'expression', 'expr_v1', expr.label, expr.confidence).catch(() => {});
                    }
                  }
                  if (faces.length === 0) {
                    const pets = await detectPets(rgba, width, height);
                    if (pets.length > 0) {
                      await GalleryNative.savePetObservationsDb(g.id, JSON.stringify(pets)).catch(() => {});
                      setPetImageIds(prev => (prev.includes(g.id) ? prev : [...prev, g.id]));
                    } else {
                      const ocrText = await GalleryNative.extractTextFromMedia(g.id).catch(() => '');
                      if (ocrText && ocrText.length >= 20) {
                        await GalleryNative.saveObservationDb(g.id, 'doc_type', 'scene_doc_v1', 'Documents', 0.85).catch(() => {});
                      }
                    }
                    const objs = await detectObjects(rgba, width, height).catch(() => []);
                    for (const obj of objs) {
                      await GalleryNative.saveObservationDb(g.id, 'object', 'pet_det_v1', obj.label, obj.score).catch(() => {});
                    }
                    if ((g.uri || '').toLowerCase().includes('screenshot')) {
                      await GalleryNative.saveObservationDb(g.id, 'scene', 'scene_doc_v1', 'Screenshots', 0.95).catch(() => {});
                    } else {
                      const scene = await detectScene(rgba, width, height).catch(() => null);
                      if (scene) {
                        await GalleryNative.saveObservationDb(g.id, 'scene', 'scene_doc_v1', scene.label, scene.confidence).catch(() => {});
                      }
                    }
                    await GalleryNative.computeDHashDb(g.id).catch(() => '');
                    void GalleryNative.getMetadata(g.id).catch(() => {});
                  }
                  const clipVec = await encodeClipImage(rgba, width, height).catch(() => null);
                  if (clipVec) {
                    await GalleryNative.saveMediaEmbeddingDb(g.id, CLIP_MODEL_ID, clipVec).catch(() => {});
                  }
                }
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

                if (newFacesSinceCluster >= 6 || (processed % 15 === 0 && newFacesSinceCluster > 0)) {
                  newFacesSinceCluster = 0;
                  await GalleryNative.clusterFromDb(THRESHOLD);
                  const freshPeople = await GalleryNative.getPeopleFromDb();
                  if (isScrollingRef.current) {
                    deferredDbPeopleRef.current = freshPeople;
                  } else {
                    deferredDbPeopleRef.current = null;
                    setDbPeople(freshPeople);
                  }
                }

                let pauseMs = processed % 25 === 0 ? 600 : 80;
                if (processed % 25 === 0) {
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
      if (!cancelled) {
        await reloadDeviceMedia();
      }
    })();

    (async () => {
      try {
        if (Platform.OS === 'android') {
          await GalleryNative.syncMedia();
          let ppl = await GalleryNative.getPeopleFromDb();
          if (!cancelled && ppl.length > 0) setDbPeople(ppl);
          if (ppl.length === 0) {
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
            const valid: Record<string, string> = {};
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === 'string' && !v.includes('/cache/face_thumbs/')) {
                valid[k] = v;
              }
            }
            thumbsRef.current = { ...valid, ...thumbsRef.current };
            setThumbs(prev => ({ ...valid, ...prev }));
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
        const rawTrash = await GalleryNative.readText('trash_items.json');
        if (rawTrash) {
          const parsed = JSON.parse(rawTrash);
          if (Array.isArray(parsed)) {
            setTrashedPhotos(parsed);
          }
        }
      } catch (e) {
        console.warn('Failed to load trash_items.json', e);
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
  }, [grant, reloadDeviceMedia, startGentleIndexing]);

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
        if (isIndexingRunningRef.current) {
          resumeNeededRef.current = true;
        } else if (previewPhotos.length === 0) {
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

  const allPeople = useMemo(() => {
    const base = Platform.OS === 'android' ? (dbPeople ?? []) : state ? people(state) : [];
    if (trashedPhotos.length === 0) return base;
    const trashedSet = new Set(trashedPhotos.map(p => p.id));
    return base
      .map(p => ({ ...p, photos: p.photos.filter(ph => !trashedSet.has(ph.imageId)) }))
      .filter(p => p.photos.length > 0);
  }, [dbPeople, state, trashedPhotos]);

  const refreshPersonThumb = useCallback(async (person: Person) => {
    if (refreshingThumbsRef.current.has(person.id)) return;
    const anchor = person.photos.find(ph => `${ph.imageId}:${ph.faceIndex}` === person.id) ?? person.photos[0];
    if (!anchor) return;
    refreshingThumbsRef.current.add(person.id);
    try {
      const uri = await GalleryNative.cropThumbnail(anchor.imageId, pad(anchor.bbox), 480);
      if (uri) {
        thumbsRef.current[person.id] = uri;
        setThumbs(prev => ({ ...prev, [person.id]: uri }));
        GalleryNative.writeText('thumbs.json', JSON.stringify(thumbsRef.current)).catch(() => {});
      }
    } catch {
      // Keep fallback placeholder if re-crop fails
    } finally {
      refreshingThumbsRef.current.delete(person.id);
    }
  }, []);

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
        const candidates = [anchor, ...p.photos.filter(ph => ph !== anchor).slice(0, 2)];
        let uri: string | null = null;
        for (const cand of candidates) {
          try {
            uri = await GalleryNative.cropThumbnail(cand.imageId, pad(cand.bbox), 480);
            if (uri) break;
          } catch {
            // Try next candidate
          }
        }
        if (!uri) {
          const meta = photoMetaMap.get(anchor.imageId);
          uri = meta?.thumbUri || meta?.uri || null;
        }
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allPeople]);

  const filteredPeople = useMemo(() => {
    const matched = searchQuery.trim()
      ? allPeople.filter(p =>
          p.name
            ? p.name.toLowerCase().includes(searchQuery.toLowerCase())
            : 'unnamed'.includes(searchQuery.toLowerCase())
        )
      : allPeople.filter(p => Boolean(p.name) || p.photos.length >= 10);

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
    photos: MediaItem[];
  };

  const trashedIds = useMemo(
    () => new Set(trashedPhotos.map(p => p.id)),
    [trashedPhotos],
  );

  const albumsContent = useMemo(() => {
    if (!state) return null;
    const rawImages = galleryPhotos.length > 0 ? galleryPhotos : state.images;
    const allDisplayImages = rawImages.filter(img => !trashedIds.has(img.id));
    const groupPhotos = state.images.filter(img => !trashedIds.has(img.id) && (img.faces?.length || 0) >= 2);
    const soloPhotos = state.images.filter(img => !trashedIds.has(img.id) && (img.faces?.length || 0) === 1);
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
    const otherPhotos = state.images.filter(img => !trashedIds.has(img.id) && (img.faces?.length || 0) === 0);
    const coverUri = (img?: { id: number; uri: string; thumbUri?: string }) =>
      img?.thumbUri || (img?.id && Platform.OS === 'android' ? `content://com.app.gallery.thumb/${img.id}` : img?.uri);

    // Group photos by their MediaStore bucket_name (stored in `location`),
    // automatically creating albums for Camera, Screenshots, Download, Instagram,
    // WhatsApp Images/Video/Documents, Telegram, InShot, ChatGPT, etc.
    const bucketMap = new Map<string, MediaItem[]>();
    for (const img of allDisplayImages) {
      const bucket = ((img as any).location as string | undefined)?.trim() || 'Camera';
      const list = bucketMap.get(bucket);
      if (list) list.push(img);
      else bucketMap.set(bucket, [img]);
    }

    const items: AlbumItem[] = [];
    if (duplicateMediaIds.length > 0) {
      const dupSet = new Set(duplicateMediaIds);
      const dupPhotos = allDisplayImages.filter(img => dupSet.has(img.id));
      if (dupPhotos.length > 0) {
        items.push({
          id: 'duplicates',
          title: 'Duplicates',
          count: dupPhotos.length,
          iconType: 'scenery',
          cover: coverUri(dupPhotos[0]),
          photos: dupPhotos,
        });
      }
    }
    for (const col of eventCollections.slice(0, 5)) {
      const colSet = new Set(col.mediaIds);
      const colPhotos = allDisplayImages.filter(img => colSet.has(img.id));
      if (colPhotos.length >= 4) {
        items.push({
          id: `event:${col.id}`,
          title: col.title,
          count: colPhotos.length,
          iconType: 'scenery',
          cover: coverUri(colPhotos[0]),
          photos: colPhotos,
        });
      }
    }
    if (petImageIds.length > 0) {
      const petSet = new Set(petImageIds);
      const petPhotos = allDisplayImages.filter(img => petSet.has(img.id));
      if (petPhotos.length > 0) {
        items.push({
          id: 'animals',
          title: 'Animals',
          count: petPhotos.length,
          iconType: 'scenery',
          cover: coverUri(petPhotos[0]),
          photos: petPhotos,
        });
      }
    }
    const cameraPhotos = bucketMap.get('Camera');
    if (cameraPhotos && cameraPhotos.length > 0) {
      items.push({
        id: 'bucket:Camera',
        title: 'Camera',
        count: cameraPhotos.length,
        iconType: 'camera',
        cover: coverUri(cameraPhotos[0]),
        photos: cameraPhotos,
      });
      bucketMap.delete('Camera');
    }

    if (favPhotos.length > 0) {
      items.push({
        id: 'favorites',
        title: 'Favorites',
        count: favPhotos.length,
        iconType: 'star',
        cover: coverUri(favPhotos[0]),
        photos: favPhotos,
      });
    }

    const sortedBuckets = [...bucketMap.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [bucketName, photos] of sortedBuckets) {
      items.push({
        id: `bucket:${bucketName}`,
        title: bucketName,
        count: photos.length,
        iconType: 'camera',
        cover: coverUri(photos[0]),
        photos,
      });
    }

    if (groupPhotos.length > 0) {
      items.push({ id: 'groups', title: 'Group Photos', count: groupPhotos.length, iconType: 'groups', cover: coverUri(groupPhotos[0]), photos: groupPhotos });
    }
    if (soloPhotos.length > 0) {
      items.push({ id: 'portraits', title: 'Portraits', count: soloPhotos.length, iconType: 'solo', cover: coverUri(soloPhotos[0]), photos: soloPhotos });
    }
    if (otherPhotos.length > 0) {
      items.push({ id: 'scenery', title: 'Scenery', count: otherPhotos.length, iconType: 'scenery', cover: coverUri(otherPhotos[0]), photos: otherPhotos });
    }

    return { items, allDisplayImages, groupPhotos, soloPhotos, favPhotos, otherPhotos };
  }, [state, galleryPhotos, allPeople, favorites, photoFavorites, trashedIds, petImageIds, eventCollections, duplicateMediaIds]);

  const filterMediaByQuery = useCallback(
    (list: MediaItem[], rawQuery: string): MediaItem[] => {
      const q = rawQuery.toLowerCase().trim();
      if (!q) return list;
      if (q === 'unnamed') {
        const unnamedFaceImageIds = new Set<number>();
        for (const p of allPeople) {
          if (!p.name) {
            for (const ph of p.photos) unnamedFaceImageIds.add(ph.imageId);
          }
        }
        return list.filter(item => unnamedFaceImageIds.has(item.id));
      }
      if (q === 'videos' || q === 'video') {
        return list.filter(item => item.mediaType === 'video');
      }
      if (q === 'recent' || q === 'recents') {
        return [...list].sort((a, b) => (b.dateTaken ?? 0) - (a.dateTaken ?? 0)).slice(0, 120);
      }
      if (q === 'favorites' || q === 'favorite') {
        return list.filter(item => Boolean(favorites[String(item.id)]));
      }
      if (q === 'camera') {
        return list.filter(item => (item.uri || '').toLowerCase().includes('dcim/camera'));
      }
      if (q === 'group photos' || q === 'portraits' || q === 'scenery') {
        const faceCountByImage = new Map<number, number>();
        for (const p of allPeople) {
          for (const ph of p.photos) {
            faceCountByImage.set(ph.imageId, (faceCountByImage.get(ph.imageId) || 0) + 1);
          }
        }
        if (q === 'group photos') return list.filter(item => (faceCountByImage.get(item.id) || 0) >= 2);
        if (q === 'portraits') return list.filter(item => (faceCountByImage.get(item.id) || 0) === 1);
        return list.filter(item => (faceCountByImage.get(item.id) || 0) === 0);
      }
      const { dateRange, tokenGroups, mediaTypeFilter } = parseSearchQuery(q);
      if (!dateRange && !mediaTypeFilter && tokenGroups.length === 0) return [];
      return list.filter(item => {
        if (mediaTypeFilter && (item.mediaType ?? 'image') !== mediaTypeFilter) return false;
        if (dateRange) {
          const dt = item.dateTaken ?? 0;
          if (dt < dateRange.startMs || dt > dateRange.endMs) return false;
        }
        if (clipMatchIds.has(item.id)) return true;
        const names = photoIdToNames.get(item.id) || [];
        const loc = (item.location || '').toLowerCase();
        for (const group of tokenGroups) {
          const groupMatched = group.some(term => {
            if (names.some(n => n.toLowerCase().includes(term))) return true;
            if (loc.length > 0 && loc.includes(term)) return true;
            const obsSet = obsMatchesByTerm[term];
            return Boolean(obsSet && obsSet.has(item.id));
          });
          if (!groupMatched) return false;
        }
        return true;
      });
    },
    [allPeople, favorites, photoIdToNames, obsMatchesByTerm, clipMatchIds]
  );

  const filteredPictures = useMemo<
    | MediaItem[]
    | GallerySectionRowItem
    | AlbumItem
    | null
  >(() => {
    const list = (galleryPhotos.length > 0 ? galleryPhotos : state?.images || []) as MediaItem[];
    if (!searchQuery.trim()) return list;
    const matches = filterMediaByQuery(list, searchQuery);
    if (matches.length > 0) return matches;
    const q = searchQuery.toLowerCase().trim();
    const matchingAlbum = albumsContent?.items.find(
      a => a.title.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
    );
    if (matchingAlbum) return matchingAlbum;
    return null;
  }, [galleryPhotos, state, searchQuery, filterMediaByQuery, albumsContent]);

  const suggestedTerms = useMemo(() => {
    const suggestions: string[] = [];
    const named = allPeople.filter(p => !!p.name).map(p => p.name as string);
    named.slice(0, 4).forEach(n => {
      if (!suggestions.includes(n)) suggestions.push(n);
    });
    const categories = ['Videos', 'Favorites', 'Recent', 'Portraits', 'Group Photos', 'Camera'];
    categories.forEach(c => {
      if (!suggestions.includes(c)) suggestions.push(c);
    });
    return suggestions.slice(0, 8);
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
      if (lower === 'videos') return <IconVideo size={11} color={colors.textPrimary} />;
      if (lower === 'recent') return <IconClock size={11} color={colors.textPrimary} />;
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

  const [coverPickerPerson, setCoverPickerPerson] = useState<Person | null>(null);
  const [coverPickerSelected, setCoverPickerSelected] = useState<string | null>(null);

  const handleOpenCoverPicker = (p: Person) => {
    setCoverPickerSelected(null);
    setCoverPickerPerson(p);
    // Lazily crop individual face thumbnails for the cover picker grid
    (async () => {
      const batch: Record<string, string> = {};
      for (const ph of p.photos.slice(0, 32)) {
        const k = `${ph.imageId}:${ph.faceIndex}`;
        if (thumbsRef.current[k]) continue;
        try {
          const uri = await GalleryNative.cropThumbnail(ph.imageId, pad(ph.bbox), 240);
          if (uri) {
            thumbsRef.current[k] = uri;
            batch[k] = uri;
          }
        } catch {
          // Fallback handled by photoMetaMap in render
        }
      }
      if (Object.keys(batch).length > 0) {
        setThumbs(prev => ({ ...prev, ...batch }));
      }
    })();
  };

  const handleApplyCoverPicker = () => {
    if (!coverPickerPerson) return;
    const targetId = coverPickerPerson.id;
    const chosenKey = coverPickerSelected;
    if (!chosenKey) {
      const autoPhoto = coverPickerPerson.photos[0];
      const autoKey = autoPhoto ? `${autoPhoto.imageId}:${autoPhoto.faceIndex}` : null;
      const autoMeta = autoPhoto ? photoMetaMap.get(autoPhoto.imageId) : undefined;
      const autoUri = (autoKey && thumbs[autoKey]) || thumbs[targetId] || autoMeta?.thumbUri || autoMeta?.uri;
      if (autoUri) {
        setThumbs(prev => ({ ...prev, [targetId]: autoUri }));
        setNameHeroUri(autoUri);
      }
    } else {
      const imgId = Number(chosenKey.split(':')[0]);
      const chosenMeta = photoMetaMap.get(imgId);
      const chosenUri = thumbs[chosenKey] || chosenMeta?.thumbUri || chosenMeta?.uri;
      if (chosenUri) {
        setThumbs(prev => ({ ...prev, [targetId]: chosenUri }));
        setNameHeroUri(chosenUri);
      }
    }
    setCoverPickerPerson(null);
  };

  const handleOpenRename = (p: Person) => {
    const currentName = p.name || '';
    nameDraftRef.current = currentName;
    setNameDraft(currentName);
    setEditingPerson(p);
  };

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
    if (savingLabel || (!trimmed && !editingPerson.name)) return;

    const targetPerson = editingPerson;
    const targetId = editingPerson.id;

    // Immediately dismiss screen and keyboard for snappy consumer UX.
    closeNameScreen();

    setSavingLabel(true);
    try {
      const existingMatch = trimmed
        ? allPeople.find(
            p => p.id !== targetId && p.name && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
          )
        : undefined;

      if (existingMatch) {
        setSavingLabel(false);
        setConfirmDialog({
          title: `Merge into ${existingMatch.name}?`,
          message: `A group named "${existingMatch.name}" already exists. Combine all ${targetPerson.photos.length} items into it? You can unmerge later.`,
          confirmLabel: 'Merge',
          onConfirm: async () => {
            if (Platform.OS === 'android') {
              await GalleryNative.resolvePersonMatchDb(existingMatch.id, targetId, 'same');
              const freshPeople = await GalleryNative.getPeopleFromDb();
              setDbPeople(freshPeople);
            } else if (state) {
              const next = await resolvePersonMatch(state, existingMatch, targetPerson, 'same');
              setState(next);
            }
          },
        });
        return;
      }

      if (Platform.OS === 'android') {
        await GalleryNative.setPersonNameDb(targetId, trimmed);
        const freshPeople = await GalleryNative.getPeopleFromDb();
        setDbPeople(freshPeople);
      } else if (state) {
        const next = await namePerson(state, targetId, trimmed, targetPerson);
        setState(next);
      }
      if (multiSelectActive) {
        setMultiSelectActive(false);
        setSelectedMediaIds(new Set());
        setMultiSelectMoreOpen(false);
        return true;
      }
      if (licensesOpen) {
        setLicensesOpen(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (recycleBinOpen) {
        setRecycleBinOpen(false);
        return true;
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

  const photoMetaMap = useMemo(() => {
    const map = new Map<
      number,
      {
        dateTaken?: number;
        uri: string;
        thumbUri?: string;
        location?: string;
        width?: number;
        height?: number;
        mediaType?: 'image' | 'video';
        durationMs?: number;
      }
    >();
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
        width: g.width,
        height: g.height,
        mediaType: g.mediaType,
        durationMs: g.durationMs,
      });
    }
    return map;
  }, [state?.images, galleryPhotos]);

  const normalizedPictures = useMemo<MediaItem[]>(() => {
    const flatten = (item: MediaItem | GallerySectionRowItem | AlbumItem | null | MediaItem[]): MediaItem[] => {
      if (item === null || item === undefined) return [];
      if (Array.isArray(item)) return item;
      if ('photos' in item) return item.photos || [];
      return [item as MediaItem];
    };
    const items = flatten(filteredPictures).filter(p => !trashedIds.has(p.id) && !hiddenIds.has(p.id));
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
  }, [filteredPictures, trashedIds, hiddenIds]);

  const picturesSectionItems = useMemo(() => {
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return groupMediaByDate(normalizedPictures, picturesColumns, picturesGranularity, w, true);
  }, [normalizedPictures, picturesColumns, picturesGranularity, winWidth]);

  const formatPicturesScrubberDate = useCallback(
    (ts: number | undefined, fallbackTitle: string) =>
      formatScrubberLabel(ts, fallbackTitle, picturesGranularity),
    [picturesGranularity]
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
    const pendingDb = deferredDbPeopleRef.current;
    if (pendingDb) {
      deferredDbPeopleRef.current = null;
      setDbPeople(pendingDb);
    }
  }, []);

  const selectedPersonMediaItems = useMemo(() => {
    if (!selectedPerson) return [];
    const seenIds = new Set<number>();
    const items: MediaItem[] = [];

    for (const ph of selectedPerson.photos) {
      if (seenIds.has(ph.imageId)) continue;
      seenIds.add(ph.imageId);

      const meta = photoMetaMap.get(ph.imageId);
      const originalUri = meta?.uri || thumbs[selectedPerson.id];
      const displayThumb =
        ph.imageId && Platform.OS === 'android'
          ? `content://in.kulesika.doop.thumb/${ph.imageId}`
          : meta?.thumbUri || originalUri;

      items.push({
        id: ph.imageId,
        uri: originalUri,
        thumbUri: displayThumb,
        width: meta?.width,
        height: meta?.height,
        dateTaken: meta?.dateTaken,
        location: meta?.location,
        mediaType: meta?.mediaType,
        durationMs: meta?.durationMs,
      });
    }

    items.sort((a, b) => {
      const da = a.dateTaken || 0;
      const db = b.dateTaken || 0;
      if (db !== da) return db - da;
      return b.id - a.id;
    });
    return items;
  }, [selectedPerson, photoMetaMap, thumbs]);

  const selectedPersonSectionItems = useMemo(() => {
    if (selectedPersonMediaItems.length === 0) return [];
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return groupMediaByDate(selectedPersonMediaItems, picturesColumns, picturesGranularity, w, true);
  }, [selectedPersonMediaItems, picturesColumns, picturesGranularity, winWidth]);

  const personSearchSectionItems = useMemo(() => {
    if (!selectedPerson || personSearchPills.length === 0) return [];
    let matches = selectedPersonMediaItems;
    for (const pill of personSearchPills) {
      matches = filterMediaByQuery(matches, pill);
    }
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return groupMediaByDate(matches, picturesColumns, picturesGranularity, w, true);
  }, [selectedPerson, personSearchPills, selectedPersonMediaItems, filterMediaByQuery, picturesColumns, picturesGranularity, winWidth]);

  const selectedAlbumSectionItems = useMemo(() => {
    if (!selectedAlbum) return [];
    const items: MediaItem[] = selectedAlbum.photos.map(p => {
      const meta = photoMetaMap.get(p.id);
      return {
        id: p.id,
        uri: p.uri,
        thumbUri: p.thumbUri || (Platform.OS === 'android' ? `content://in.kulesika.doop.thumb/${p.id}` : p.uri),
        width: p.width ?? meta?.width,
        height: p.height ?? meta?.height,
        dateTaken: p.dateTaken ?? meta?.dateTaken,
        location: (p as any).location ?? meta?.location,
        mediaType: p.mediaType ?? meta?.mediaType,
        durationMs: p.durationMs ?? meta?.durationMs,
      };
    });
    items.sort((a, b) => {
      const da = a.dateTaken || 0;
      const db = b.dateTaken || 0;
      if (db !== da) return db - da;
      return b.id - a.id;
    });
    const w = winWidth > 0 ? winWidth : SCREEN_WIDTH;
    return groupMediaByDate(items, picturesColumns, picturesGranularity, w, true);
  }, [selectedAlbum, photoMetaMap, picturesColumns, picturesGranularity, winWidth]);

  const isPinchingRef = useRef(false);
  const lastPinchEndAtRef = useRef(0);
  const handlePinchActiveChange = useCallback((active: boolean) => {
    isPinchingRef.current = active;
    if (!active) lastPinchEndAtRef.current = Date.now();
  }, []);

  const handleLongPressMedia = useCallback((it: MediaItem) => {
    setMultiSelectActive(true);
    setMultiSelectMoreOpen(false);
    setSelectedMediaIds(prev => {
      const next = new Set(prev);
      next.add(it.id);
      return next;
    });
  }, []);

  const exitMultiSelect = useCallback(() => {
    setMultiSelectActive(false);
    setMultiSelectMoreOpen(false);
    setSelectedMediaIds(new Set());
  }, []);

  const handlePhotoPress = useCallback(
    (it: MediaItem, rect?: SharedRect | null) => {
      // Never open a media item during or immediately after a 2-finger pinch.
      if (isPinchingRef.current || Date.now() - lastPinchEndAtRef.current < 400) return;
      if (multiSelectActive) {
        setSelectedMediaIds(prev => {
          const next = new Set(prev);
          if (next.has(it.id)) next.delete(it.id);
          else next.add(it.id);
          if (next.size === 0) setMultiSelectActive(false);
          return next;
        });
        return;
      }
      setPreviewSourceRect(rect ?? null);
      // Browse the list that is currently visible, so swiping left/right in
      // the viewer walks the same photos the user was looking at.
      let list: MediaItem[] = picturesSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []));
      if (list.length === 0) list = normalizedPictures;
      if (selectedAlbum) {
        list = selectedAlbumSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []));
      } else if (selectedPerson) {
        const src = personSearchPills.length > 0 ? personSearchSectionItems : selectedPersonSectionItems;
        list = src.flatMap(s => (s.type === 'row' ? s.photos : []));
      }
      const photos = list.map(p => ({
        id: p.id,
        uri: p.uri,
        thumbUri: p.thumbUri,
        width: p.width,
        height: p.height,
        mediaType: p.mediaType,
        durationMs: p.durationMs,
        burstCount: p.burstCount,
        burstItems: p.burstItems,
      }));
      const idx = Math.max(0, photos.findIndex(p => p.id === it.id));
      setPreviewPhotos(photos);
      setPreviewIndex(idx);
    },
    [
      picturesSectionItems,
      normalizedPictures,
      multiSelectActive,
      selectedAlbum,
      selectedAlbumSectionItems,
      selectedPerson,
      selectedPersonSectionItems,
      personSearchPills.length,
      personSearchSectionItems,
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

  const handleDelete = useCallback(
    (photo: { id: number; uri: string }) => {
      const full =
        previewPhotos.find(p => p.id === photo.id) ||
        galleryPhotos.find(p => p.id === photo.id) ||
        photo;
      GalleryNative.trashMedia([photo.id], true).catch(() => {});
      setTrashedPhotos(prev => {
        if (prev.some(p => p.id === full.id)) return prev;
        const next = [
          {
            id: full.id,
            uri: full.uri,
            thumbUri: (full as any).thumbUri,
            width: (full as any).width,
            height: (full as any).height,
            dateTaken: (full as any).dateTaken,
            mediaType: (full as any).mediaType,
            durationMs: (full as any).durationMs,
          },
          ...prev,
        ];
        GalleryNative.writeText('trash_items.json', JSON.stringify(next)).catch(() => {});
        return next;
      });
      const nextPreview = previewPhotos.filter(p => p.id !== photo.id);
      setPreviewPhotos(nextPreview);
      if (nextPreview.length === 0) {
        setPreviewIndex(0);
      } else {
        setPreviewIndex(i => Math.min(i, nextPreview.length - 1));
      }
    },
    [previewPhotos, galleryPhotos]
  );

  const restoreFromTrash = useCallback((photo: MediaItem) => {
    GalleryNative.trashMedia([photo.id], false).catch(() => {});
    setTrashedPhotos(prev => {
      const next = prev.filter(p => p.id !== photo.id);
      GalleryNative.writeText('trash_items.json', JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const emptyRecycleBin = useCallback(() => {
    setTrashedPhotos([]);
    GalleryNative.writeText('trash_items.json', JSON.stringify([])).catch(() => {});
  }, []);

  const renderPicturesItem = useCallback(
    ({ item }: { item: GallerySectionItem }) =>
      item.type === 'header' ? (
        <DateSectionHeader item={item} compact={picturesColumns >= 8} />
      ) : (
        <GalleryMediaRow
          item={item}
          itemSize={picturesTileSize}
          gap={GRID_GAP}
          onPress={handlePhotoPress}
          onLongPress={handleLongPressMedia}
          multiSelectActive={multiSelectActive}
          selectedIds={selectedMediaIds}
        />
      ),
    [picturesColumns, picturesTileSize, handlePhotoPress, handleLongPressMedia, multiSelectActive, selectedMediaIds]
  );

  const renderGalleryItem4 = useCallback(
    ({ item }: { item: GallerySectionItem }) =>
      item.type === 'header' ? (
        <DateSectionHeader item={item} />
      ) : (
        <GalleryMediaRow
          item={item}
          itemSize={PICTURE_ITEM_SIZE_4}
          gap={GRID_GAP}
          onPress={handlePhotoPress}
        />
      ),
    [handlePhotoPress]
  );

  const personTransition = useSharedCardTransition(!!selectedPerson, personSourceRect);
  const albumTransition = useSharedCardTransition(!!selectedAlbum, albumSourceRect);

  const openPersonWithMorph = useCallback((p: Person, rect?: SharedRect | null) => {
    setPersonSourceRect(rect ?? null);
    runWithViewTransition(() => setSelectedPerson(p));
  }, []);

  const closePersonWithMorph = useCallback(() => {
    setPersonSearchBarOpen(false);
    setPersonSearchDraft('');
    setPersonSearchPills([]);
    personTransition.closeWithReverseMorph(() => {
      runWithViewTransition(() => {
        setSelectedPerson(null);
        setPersonSourceRect(null);
      });
    });
  }, [personTransition]);

  const openAlbumWithMorph = useCallback(
    (album: { id: string; title: string; photos: MediaItem[] }, rect?: SharedRect | null) => {
      setAlbumSourceRect(rect ?? null);
      runWithViewTransition(() => setSelectedAlbum(album));
    },
    []
  );

  const closeAlbumWithMorph = useCallback(() => {
    albumTransition.closeWithReverseMorph(() => {
      runWithViewTransition(() => {
        setSelectedAlbum(null);
        setAlbumSourceRect(null);
      });
    });
  }, [albumTransition]);

  const [personMultiSelectActive, setPersonMultiSelectActive] = useState(false);
  const [selectedPersonIds, setSelectedPersonIds] = useState<Set<string>>(new Set());

  const handlePersonLongPress = useCallback((p: Person) => {
    setPersonMultiSelectActive(true);
    setSelectedPersonIds(prev => {
      const next = new Set(prev);
      next.add(p.id);
      return next;
    });
  }, []);

  const handlePersonCardPress = useCallback(
    (p: Person, rect?: SharedRect | null) => {
      if (personMultiSelectActive) {
        setSelectedPersonIds(prev => {
          const next = new Set(prev);
          if (next.has(p.id)) next.delete(p.id);
          else next.add(p.id);
          if (next.size === 0) setPersonMultiSelectActive(false);
          return next;
        });
        return;
      }
      openPersonWithMorph(p, rect);
    },
    [personMultiSelectActive, openPersonWithMorph]
  );

  const handleMergeSelectedPeople = useCallback(() => {
    const ids = Array.from(selectedPersonIds);
    if (ids.length < 2) return;
    const selectedList = allPeople.filter(p => selectedPersonIds.has(p.id));
    selectedList.sort((a, b) => {
      const aNamed = a.name ? 1 : 0;
      const bNamed = b.name ? 1 : 0;
      if (aNamed !== bNamed) return bNamed - aNamed;
      return b.photos.length - a.photos.length;
    });
    const primary = selectedList[0];
    if (!primary) return;

    setConfirmDialog({
      title: `Merge ${selectedList.length} face groups?`,
      message: `All selected groups will be combined into "${primary.name || 'Unnamed'}". You can unmerge them later.`,
      confirmLabel: 'Merge',
      onConfirm: async () => {
        if (Platform.OS === 'android') {
          for (let i = 1; i < selectedList.length; i++) {
            await GalleryNative.resolvePersonMatchDb(primary.id, selectedList[i].id, 'same');
          }
          const freshPeople = await GalleryNative.getPeopleFromDb();
          setDbPeople(freshPeople);
        } else if (state) {
          let cur = state;
          for (let i = 1; i < selectedList.length; i++) {
            cur = await resolvePersonMatch(cur, primary, selectedList[i], 'same');
          }
          setState(cur);
        }
        setPersonMultiSelectActive(false);
        setSelectedPersonIds(new Set());
      },
    });
  }, [selectedPersonIds, allPeople, state]);

  useEffect(() => {
    if (!selectedPerson || Platform.OS !== 'android') {
      setPersonMergeHistory([]);
      return;
    }
    let cancelled = false;
    GalleryNative.getPersonMergeHistoryDb(selectedPerson.id)
      .then(hist => {
        if (!cancelled) setPersonMergeHistory(Array.isArray(hist) ? hist : []);
      })
      .catch(() => {
        if (!cancelled) setPersonMergeHistory([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPerson]);

  const renderPersonItem = useCallback(
    ({ item }: { item: Person }) => (
      <PersonGridCard
        item={item}
        thumb={thumbs[item.id]}
        fallbackThumb={photoMetaMap.get(item.photos[0]?.imageId)?.thumbUri || photoMetaMap.get(item.photos[0]?.imageId)?.uri}
        cardWidth={personCardWidth}
        cardHeight={personCardHeight}
        selected={personMultiSelectActive && selectedPersonIds.has(item.id)}
        selectionActive={personMultiSelectActive}
        onSelect={handlePersonCardPress}
        onLongPress={handlePersonLongPress}
        onThumbError={refreshPersonThumb}
      />
    ),
    [thumbs, photoMetaMap, personCardWidth, personCardHeight, personMultiSelectActive, selectedPersonIds, handlePersonCardPress, handlePersonLongPress, refreshPersonThumb]
  );

  const [dbAmbiguousPair, setDbAmbiguousPair] = useState<{ a: Person; b: Person; distance: number } | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android' || searchQuery) {
      setDbAmbiguousPair(null);
      return;
    }
    let cancelled = false;
    GalleryNative.getAmbiguousPairDb()
      .then(res => {
        if (cancelled || !res) {
          if (!cancelled) setDbAmbiguousPair(null);
          return;
        }
        const a = allPeople.find(p => p.id === res.aUid);
        const b = allPeople.find(p => p.id === res.bUid);
        setDbAmbiguousPair(a && b ? { a, b, distance: res.distance } : null);
      })
      .catch(() => {
        if (!cancelled) setDbAmbiguousPair(null);
      });
    return () => {
      cancelled = true;
    };
  }, [allPeople, searchQuery]);

  const ambiguousPair = useMemo(
    () => (Platform.OS === 'android' ? (!searchQuery ? dbAmbiguousPair : null) : state && !searchQuery ? findAmbiguousPair(state, allPeople) : null),
    [state, allPeople, searchQuery, dbAmbiguousPair]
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



  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent={true} />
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
        <View style={[styles.tabContainer, activeMainTab !== 'pictures' && styles.hiddenTab]}>
          <ZoomableMediaGrid<GallerySectionItem>
            sections={picturesSectionItems}
            columns={picturesColumns}
            granularityLabel={picturesGranularityLabel}
            tileSize={picturesTileSize}
            gap={GRID_GAP}
            gridPinchOpacity={gridPinchOpacity}
            onStepZoom={stepGridZoom}
            onPinchActiveChange={handlePinchActiveChange}
            renderItem={renderPicturesItem}
            formatScrubberDate={formatPicturesScrubberDate}
            contentContainerStyle={picturesContentStyle}
            contentTopPadding={contentTopPadding}
            contentBottomPadding={110}
            scrubberTopOffset={topInset + 56}
            scrubberBottomOffset={Math.max(bottomInset, 12) + 84}
            onScrollY={scrollY}
            onScrollBeginDrag={handlePicturesScrollStart}
            onMomentumScrollBegin={handlePicturesScrollStart}
            onScrollEndDrag={handlePicturesScrollEnd}
            onMomentumScrollEnd={handlePicturesScrollEnd}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                {status.kind === 'error' ? (
                  <>
                    <Text style={styles.emptyTitle}>Allow Photo Access</Text>
                    <Text style={styles.emptySubtitle}>{status.message}</Text>
                    <TouchableOpacity
                      style={styles.retryButton}
                      onPress={() => grant().then(ok => { if (ok) startGentleIndexing(); })}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.retryButtonText}>Allow Access</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <EmptyStateIllustration variant={searchQuery ? 'search' : 'pictures'} />
                    <Text style={styles.emptyTitle}>
                      {searchQuery ? 'No Results' : 'No Photos Yet'}
                    </Text>
                    <Text style={styles.emptySubtitle}>
                      {searchQuery
                        ? 'Try a different word, person, or date.'
                        : 'Photos and videos you take will appear here.'}
                    </Text>
                  </>
                )}
              </View>
            }
          />
        </View>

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
                          style={[styles.confirmBtn, styles.confirmBtnMuted]}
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
                    <Text style={styles.emptyTitle}>Allow Photo Access</Text>
                    <Text style={styles.emptySubtitle}>{status.message}</Text>
                    <TouchableOpacity
                      style={styles.retryButton}
                      onPress={() => grant().then(ok => { if (ok) startGentleIndexing(); })}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.retryButtonText}>Allow Access</Text>
                    </TouchableOpacity>
                  </>
                ) : searchQuery ? (
                  <>
                    <EmptyStateIllustration variant="search" />
                    <Text style={styles.emptyTitle}>No Results</Text>
                    <Text style={styles.emptySubtitle}>
                      Check the spelling or try another name.
                    </Text>
                  </>
                ) : (
                  <>
                    <EmptyStateIllustration variant="people" />
                    <Text style={styles.emptyTitle}>No People Yet</Text>
                    <Text style={styles.emptySubtitle}>
                      Moments with friends and family will gather here automatically.
                    </Text>
                  </>
                )}
              </View>
            }
            renderItem={renderPersonItem}
          />
          {personMultiSelectActive && (
            <View
              pointerEvents="box-none"
              style={[
                styles.multiSelectBottomWrap,
                { bottom: Math.max(bottomInset, 12) + 84 },
              ]}
            >
              <View style={[styles.multiSelectBottomBar, webGlass, { paddingHorizontal: spacing.lg, gap: spacing.md }]}>
                <Text style={styles.multiSelectTopCount}>
                  {`${selectedPersonIds.size} selected`}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.confirmBtn,
                    selectedPersonIds.size >= 2 ? styles.confirmBtnPrimary : styles.confirmBtnMuted,
                    { flex: 0, paddingHorizontal: spacing.lg },
                  ]}
                  disabled={selectedPersonIds.size < 2}
                  activeOpacity={0.8}
                  onPress={() => void handleMergeSelectedPeople()}
                >
                  <Text style={selectedPersonIds.size >= 2 ? styles.confirmBtnPrimaryText : styles.confirmBtnMutedText}>
                    Merge
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.confirmBtn, { flex: 0, paddingHorizontal: spacing.md }]}
                  activeOpacity={0.8}
                  onPress={() => {
                    setPersonMultiSelectActive(false);
                    setSelectedPersonIds(new Set());
                  }}
                >
                  <Text style={styles.confirmBtnText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>

        <View style={[styles.tabContainer, activeMainTab !== 'albums' && styles.hiddenTab]}>
          <Animated.ScrollView
            contentContainerStyle={[styles.albumsGrid, { paddingTop: contentTopPadding }]}
            onScroll={onMainScroll}
            scrollEventThrottle={16}
            overScrollMode="always"
            showsVerticalScrollIndicator={false}
          >
            {albumsContent && albumsContent.items.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyStateIllustration variant="albums" />
                <Text style={styles.emptyTitle}>No Albums Yet</Text>
                <Text style={styles.emptySubtitle}>
                  Your albums and moments will appear here.
                </Text>
              </View>
            ) : albumsContent && (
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
                      onPress={async e => {
                        const rect = await measureElementRect(e?.currentTarget, 14);
                        openAlbumWithMorph(
                          { id: album.id, title: album.title, photos: album.photos },
                          rect,
                        );
                      }}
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
                  size={24}
                  color={activeMainTab === 'pictures' && !menuOpen ? colors.textPrimary : colors.textMuted}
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
                  size={24}
                  color={activeMainTab === 'people' && !menuOpen ? colors.textPrimary : colors.textMuted}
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
                  size={24}
                  color={activeMainTab === 'albums' && !menuOpen ? colors.textPrimary : colors.textMuted}
                  filled={activeMainTab === 'albums' && !menuOpen}
                />
              </View>
            </TouchableOpacity>

            {/* Manage opens the options menu anchored above the bottom dock */}
            <TouchableOpacity
              style={styles.dockItem}
              activeOpacity={0.7}
              onPress={async e => {
                const rect = await measureElementRect(e?.currentTarget, 22);
                setMenuTriggerRect(rect);
                setMenuOpen(prev => !prev);
              }}
              accessibilityRole="button"
              accessibilityLabel="Manage"
              accessibilityState={{ expanded: menuOpen }}
            >
              <View style={[styles.dockIconPill, menuOpen && styles.dockIconPillActive]}>
                <IconMenu
                  size={24}
                  color={menuOpen ? colors.textPrimary : colors.textMuted}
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

      {menuOpen && !isInsideDetail && (() => {
        const activeMedia: MediaItem[] = (galleryPhotos.length > 0 ? galleryPhotos : state?.images ?? [])
          .filter(img => !trashedIds.has(img.id));
        const videoItems = activeMedia.filter(img => img.mediaType === 'video');
        const favIds = new Set<number>();
        for (const p of allPeople) {
          if (favorites[p.id]) {
            for (const ph of p.photos) favIds.add(ph.imageId);
          }
        }
        for (const [k, on] of Object.entries(photoFavorites)) {
          if (on) favIds.add(Number(k));
        }
        const favItems = activeMedia.filter(img => favIds.has(img.id));
        const recentItems = [...activeMedia]
          .sort((a, b) => (b.dateTaken ?? 0) - (a.dateTaken ?? 0))
          .slice(0, 120);
        const suggestedItems: MediaItem[] = (albumsContent?.groupPhotos && albumsContent.groupPhotos.length > 0)
          ? albumsContent.groupPhotos
          : activeMedia.slice(0, 60);

        const menuItems = [
          {
            key: 'videos',
            label: 'Videos',
            icon: <IconVideo size={22} color={colors.textPrimary} />,
            onPress: () => setSelectedAlbum({ id: 'menu:videos', title: 'Videos', photos: videoItems }),
          },
          {
            key: 'favorites',
            label: 'Favorites',
            icon: <IconHeart size={22} color={colors.textPrimary} />,
            onPress: () => setSelectedAlbum({ id: 'menu:favorites', title: 'Favorites', photos: favItems }),
          },
          {
            key: 'recent',
            label: 'Recent',
            icon: <IconClock size={22} color={colors.textPrimary} />,
            onPress: () => setSelectedAlbum({ id: 'menu:recent', title: 'Recent', photos: recentItems }),
          },
          {
            key: 'suggestions',
            label: 'Suggestions',
            icon: <IconSparkles size={22} color={colors.textPrimary} />,
            onPress: () => setSelectedAlbum({ id: 'menu:suggestions', title: 'Suggestions', photos: suggestedItems }),
          },
          {
            key: 'people',
            label: 'People',
            icon: <IconPeople size={22} color={colors.textPrimary} />,
            onPress: () => setActiveMainTab('people'),
          },
          {
            key: 'albums',
            label: 'Albums',
            icon: <IconAlbums size={22} color={colors.textPrimary} />,
            onPress: () => setActiveMainTab('albums'),
          },
          {
            key: 'recycle',
            label: 'Recycle bin',
            badge: trashedPhotos.length > 0 ? trashedPhotos.length : undefined,
            icon: <IconDelete size={22} color={colors.textPrimary} />,
            onPress: () => setRecycleBinOpen(true),
          },
          {
            key: 'settings',
            label: 'Settings',
            icon: <IconSettings size={22} color={colors.textPrimary} />,
            onPress: () => setSettingsOpen(true),
          },
        ];

        return (
          <>
            <TouchableOpacity
              style={styles.menuBackdrop}
              activeOpacity={1}
              onPress={() => setMenuOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss manage menu"
            />
            <View
              pointerEvents="box-none"
              style={[
                styles.manageMenuAnchor,
                { bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, bottomInset + 12) },
              ]}
            >
              <View style={[styles.manageMenuPanel, webGlass]}>
                <View style={styles.manageMenuGrid}>
                  {menuItems.map(item => (
                    <TouchableOpacity
                      key={item.key}
                      style={styles.manageMenuTile}
                      activeOpacity={0.7}
                      onPress={() => {
                        setMenuOpen(false);
                        item.onPress();
                      }}
                      accessibilityRole="menuitem"
                      accessibilityLabel={item.label}
                    >
                      <View style={styles.manageMenuIconWrap}>
                        {item.icon}
                        {item.badge ? (
                          <View style={styles.manageMenuBadge}>
                            <Text style={styles.manageMenuBadgeText}>
                              {item.badge > 99 ? '99+' : item.badge}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.manageMenuTileLabel} numberOfLines={1}>
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>
          </>
        );
      })()}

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
                  <View style={styles.emptyContainer}>
                    <EmptyStateIllustration variant="search" />
                    <Text style={styles.emptyTitle}>No Recent Searches</Text>
                    <Text style={styles.emptySubtitle}>
                      Try a name, place, or date.
                    </Text>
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
                      <EmptyStateIllustration variant="search" />
                      <Text style={styles.emptyTitle}>No Results</Text>
                      <Text style={styles.emptySubtitle}>
                        Try another search.
                      </Text>
                    </View>
                  ) : null
                }
                renderItem={renderGalleryItem4}
              />
            </View>
          )}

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

      {selectedPerson && (
        <Animated.View
          style={[
            StyleSheet.absoluteFillObject,
            styles.albumRoot,
            { zIndex: 120 },
            personTransition.containerStyle,
          ]}
        >
          <Animated.View style={[{ flex: 1 }, personTransition.contentStyle]}>
            <View
              style={[
                styles.albumTopBar,
                { position: 'absolute', top: topInset, left: 0, right: 0, zIndex: 10, backgroundColor: 'transparent', borderBottomWidth: 0 },
              ]}
              pointerEvents="box-none"
            >
              <TouchableOpacity
                style={[styles.floatingToolbarCircle, webGlass]}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={closePersonWithMorph}
                accessibilityRole="button"
                accessibilityLabel="Back"
              >
                <IconBack size={22} color={colors.textPrimary} />
              </TouchableOpacity>
              <View style={[styles.floatingToolbarPill, webGlass]}>
                {!personSearchBarOpen && (
                  <TouchableOpacity
                    style={styles.floatingToolbarIconBtn}
                    onPress={() => {
                      setPersonSearchDraft('');
                      setPersonSearchBarOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Search"
                  >
                    <IconSearch size={20} color={colors.textPrimary} />
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.floatingToolbarIconBtn}
                  onPress={() => toggleFavorite(selectedPerson.id)}
                  accessibilityRole="button"
                  accessibilityLabel="Favorite"
                >
                  <IconHeart
                    size={20}
                    color={favorites[selectedPerson.id] ? colors.danger : colors.textPrimary}
                    filled={Boolean(favorites[selectedPerson.id])}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.floatingToolbarIconBtn}
                  onPress={() => setPersonMenuOpen(v => !v)}
                  accessibilityRole="button"
                  accessibilityLabel="More options"
                >
                  <IconMoreVertical size={20} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            {personMenuOpen && (
              <>
                <TouchableOpacity
                  style={styles.personMenuBackdrop}
                  activeOpacity={1}
                  onPress={() => setPersonMenuOpen(false)}
                />
                <View style={[styles.personOverflowMenu, { top: topInset + 8 }, webGlass]}>
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setPersonMenuOpen(false);
                      setMultiSelectActive(true);
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Select</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setPersonMenuOpen(false);
                      setMergeSearchDraft('');
                      setMergePickerOpen(true);
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Merge face group</Text>
                  </TouchableOpacity>
                  {personMergeHistory.length > 0 && (
                    <TouchableOpacity
                      style={styles.personOverflowItem}
                      onPress={() => {
                        setPersonMenuOpen(false);
                        if (personMergeHistory.length === 1) {
                          const h = personMergeHistory[0];
                          const targetUid = selectedPerson.id;
                          setConfirmDialog({
                            title: `Unmerge ${h.sourceName || 'Unnamed'}?`,
                            message: `Separate ${h.faceCount} ${h.faceCount === 1 ? 'face' : 'faces'} back into "${h.sourceName || 'Unnamed'}"? They won't be auto-merged again.`,
                            confirmLabel: 'Unmerge',
                            onConfirm: async () => {
                              await GalleryNative.unmergePersonDb(h.id);
                              const freshPeople = await GalleryNative.getPeopleFromDb();
                              setDbPeople(freshPeople);
                              const updated = freshPeople.find(p => p.id === targetUid) || null;
                              setSelectedPerson(updated);
                            },
                          });
                        } else {
                          setUnmergePickerOpen(true);
                        }
                      }}
                    >
                      <Text style={styles.personOverflowItemText}>
                        {`Unmerge groups (${personMergeHistory.length})`}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setPersonMenuOpen(false);
                      setMultiSelectActive(true);
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Remove items</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            <ZoomableMediaGrid<GallerySectionItem>
              sections={selectedPersonSectionItems}
              columns={picturesColumns}
              granularityLabel={picturesGranularityLabel}
              tileSize={picturesTileSize}
              gap={GRID_GAP}
              gridPinchOpacity={gridPinchOpacity}
              onStepZoom={stepGridZoom}
              onPinchActiveChange={handlePinchActiveChange}
              renderItem={renderPicturesItem}
              formatScrubberDate={formatPicturesScrubberDate}
              contentContainerStyle={styles.personaPhotosContent}
              contentBottomPadding={40}
              headerHeight={personHeaderHeight}
              scrubberTopOffset={12}
              scrubberBottomOffset={Math.max(bottomInset, 12) + 16}
              onScrollBeginDrag={handlePicturesScrollStart}
              onMomentumScrollBegin={handlePicturesScrollStart}
              onScrollEndDrag={handlePicturesScrollEnd}
              onMomentumScrollEnd={handlePicturesScrollEnd}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <EmptyStateIllustration variant="people" />
                  <Text style={styles.emptyTitle}>No Photos Yet</Text>
                  <Text style={styles.emptySubtitle}>
                    Photos and videos together will appear here.
                  </Text>
                </View>
              }
              ListHeaderComponent={
                <View
                  style={styles.creatureHeaderWrap}
                  onLayout={e => setPersonHeaderHeight(e.nativeEvent.layout.height)}
                >
                  {/* Samsung Gallery SearchCreatureSlideshow2 + smooth fade + name card */}
                  <View
                    style={[
                      styles.creatureSlideshowCard,
                      { height: Math.round(windowHeight * 0.5) },
                    ]}
                  >
                    {(() => {
                      const slideUris: string[] = [];
                      for (const sec of selectedPersonSectionItems) {
                        if (sec.type !== 'row') continue;
                        for (const ph of sec.photos) {
                          const u = ph.uri || ph.thumbUri;
                          if (u && !slideUris.includes(u)) slideUris.push(u);
                          if (slideUris.length >= 6) break;
                        }
                        if (slideUris.length >= 6) break;
                      }
                      const fallback = thumbs[selectedPerson.id];
                      if (slideUris.length === 0 && !fallback) {
                        return <View style={[styles.creatureSlideshowImage, styles.avatarPlaceholder]} />;
                      }
                      const count = Math.max(1, slideUris.length);
                      const isOdd = slideshowIndex % 2 === 1;
                      const uriA = slideUris.length > 0
                        ? slideUris[(isOdd ? Math.max(0, slideshowIndex - 1) : slideshowIndex) % count]
                        : fallback;
                      const uriB = slideUris.length > 0
                        ? slideUris[(isOdd ? slideshowIndex : Math.max(0, slideshowIndex - 1)) % count]
                        : fallback;
                      return (
                        <>
                          <Animated.Image
                            source={{ uri: uriA }}
                            style={[
                              styles.creatureSlideshowImage,
                              {
                                opacity: slideCrossfade.interpolate({
                                  inputRange: [0, 1],
                                  outputRange: [1, 0],
                                }),
                              },
                            ]}
                            resizeMode="cover"
                            fadeDuration={0}
                          />
                          <Animated.Image
                            source={{ uri: uriB }}
                            style={[styles.creatureSlideshowImage, { opacity: slideCrossfade }]}
                            resizeMode="cover"
                            fadeDuration={0}
                          />
                        </>
                      );
                    })()}
                    {/* Real smooth gradient fade at the bottom edge of the hero */}
                    {Platform.OS === 'web' ? (
                      <>
                        <View
                          pointerEvents="none"
                          style={[
                            styles.creatureSlideshowScrim,
                            {
                              // @ts-ignore web CSS smooth gradient
                              backgroundImage:
                                `linear-gradient(to bottom, rgba(1,1,2,0) 0%, rgba(1,1,2,0.08) 22%, rgba(1,1,2,0.34) 48%, rgba(1,1,2,0.72) 74%, rgba(1,1,2,0.96) 92%, ${colors.bg} 100%)`,
                            },
                          ]}
                        />
                      </>
                    ) : (
                      <Svg
                        pointerEvents="none"
                        style={styles.creatureSlideshowScrim}
                        width="100%"
                        height={116}
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                      >
                        <Defs>
                          <LinearGradient id="heroFade" x1="0" y1="0" x2="0" y2="1">
                            <Stop offset="0" stopColor={colors.bg} stopOpacity="0" />
                            <Stop offset="0.22" stopColor={colors.bg} stopOpacity="0.08" />
                            <Stop offset="0.48" stopColor={colors.bg} stopOpacity="0.34" />
                            <Stop offset="0.74" stopColor={colors.bg} stopOpacity="0.72" />
                            <Stop offset="0.92" stopColor={colors.bg} stopOpacity="0.96" />
                            <Stop offset="1" stopColor={colors.bg} stopOpacity="1" />
                          </LinearGradient>
                        </Defs>
                        <Rect x="0" y="0" width="100" height="100" fill="url(#heroFade)" />
                      </Svg>
                    )}

                  </View>

                  <TouchableOpacity
                    style={styles.creatureNameCard}
                    activeOpacity={0.82}
                    onPress={() => handleOpenRename(selectedPerson)}
                    accessibilityRole="button"
                    accessibilityLabel={selectedPerson.name ? `Edit ${selectedPerson.name}` : 'Add name'}
                  >
                    <View style={styles.creatureNameCardThumbWrap}>
                      {thumbs[selectedPerson.id] ? (
                        <Image
                          source={{ uri: thumbs[selectedPerson.id] }}
                          style={styles.creatureNameCardThumb}
                          resizeMode="cover"
                          fadeDuration={0}
                          onError={() => refreshPersonThumb(selectedPerson)}
                        />
                      ) : (
                        <View style={[styles.creatureNameCardThumb, styles.avatarPlaceholder]}>
                          <Text style={styles.creatureNameCardInitial}>
                            {selectedPerson.name ? selectedPerson.name.charAt(0).toUpperCase() : '?'}
                          </Text>
                        </View>
                      )}
                    </View>
                    <View style={styles.creatureNameCardTextCol}>
                      <Text style={styles.creatureNameCardTitle} numberOfLines={1}>
                        {selectedPerson.name || 'Add name'}
                      </Text>
                      <Text style={styles.creatureNameCardSubtitle} numberOfLines={1}>
                        {selectedPerson.photos.length === 1
                          ? '1 item'
                          : `${selectedPerson.photos.length} items`}
                      </Text>
                    </View>
                  </TouchableOpacity>
                </View>
              }
            />
          </Animated.View>

          {/* Full-screen searchable Merge face group picker */}
          <Modal
            visible={mergePickerOpen}
            transparent={false}
            animationType="slide"
            onRequestClose={() => setMergePickerOpen(false)}
          >
            <View style={[styles.nameScreenRoot, { paddingBottom: bottomInset }]}>
              <View style={[styles.nameScreenTopBar, { paddingTop: topInset + 8 }]}>
                <View style={styles.nameScreenTopLeft}>
                  <TouchableOpacity
                    style={styles.nameScreenBackButton}
                    onPress={() => setMergePickerOpen(false)}
                    accessibilityLabel="Close merge picker"
                  >
                    <IconClose size={22} color={colors.textPrimary} />
                  </TouchableOpacity>
                  <Text style={styles.nameScreenHeaderTitle}>Merge face group</Text>
                </View>
              </View>

              <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
                <View style={[styles.nameScreenField, { marginBottom: 0 }]}>
                  <TextInput
                    style={styles.nameScreenInput}
                    value={mergeSearchDraft}
                    onChangeText={setMergeSearchDraft}
                    placeholder="Search people by name..."
                    placeholderTextColor={colors.textMuted}
                    autoCorrect={false}
                    returnKeyType="search"
                  />
                  {mergeSearchDraft.length > 0 && (
                    <TouchableOpacity
                      style={styles.nameScreenClearButton}
                      onPress={() => setMergeSearchDraft('')}
                    >
                      <IconClose size={13} color={colors.onLight} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <FlatList
                data={allPeople.filter(p => {
                  if (p.id === selectedPerson.id) return false;
                  const q = mergeSearchDraft.trim().toLowerCase();
                  if (!q) return true;
                  return (p.name || 'unnamed').toLowerCase().includes(q);
                })}
                keyExtractor={p => p.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl }}
                initialNumToRender={20}
                maxToRenderPerBatch={20}
                windowSize={7}
                ListEmptyComponent={
                  <View style={styles.emptyContainer}>
                    <Text style={styles.emptyTitle}>No matching people</Text>
                    <Text style={styles.emptySubtitle}>Try a different name or clear the search.</Text>
                  </View>
                }
                renderItem={({ item: p }) => (
                  <TouchableOpacity
                    style={styles.nameSuggestRow}
                    activeOpacity={0.7}
                    onPress={() => {
                      const src = selectedPerson;
                      setMergePickerOpen(false);
                      setConfirmDialog({
                        title: `Merge into ${p.name || 'Unnamed'}?`,
                        message: `Combine "${src.name || 'Unnamed'}" (${src.photos.length} items) into "${p.name || 'Unnamed'}" (${p.photos.length} items)? You can unmerge later.`,
                        confirmLabel: 'Merge',
                        onConfirm: async () => {
                          if (Platform.OS === 'android') {
                            await GalleryNative.resolvePersonMatchDb(p.id, src.id, 'same');
                            const ppl = await GalleryNative.getPeopleFromDb();
                            setDbPeople(ppl);
                            const updated = ppl.find(x => x.id === p.id) || null;
                            setSelectedPerson(updated);
                          } else if (state) {
                            const next = await resolvePersonMatch(state, p, src, 'same');
                            setState(next);
                            closePersonWithMorph();
                          }
                        },
                      });
                    }}
                  >
                    {thumbs[p.id] ? (
                      <Image source={{ uri: thumbs[p.id] }} style={styles.nameSuggestAvatar} resizeMode="cover" fadeDuration={0} />
                    ) : (
                      <View style={[styles.nameSuggestAvatar, styles.avatarPlaceholder]}>
                        <Text style={styles.nameSuggestInitial}>
                          {(p.name || '?').charAt(0).toUpperCase()}
                        </Text>
                      </View>
                    )}
                    <View style={styles.nameSuggestTextCol}>
                      <Text style={styles.nameSuggestName} numberOfLines={1}>
                        {p.name || 'Unnamed'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
              />
            </View>
          </Modal>

          {/* Unmerge groups picker modal */}
          <Modal
            visible={unmergePickerOpen}
            transparent={false}
            animationType="slide"
            onRequestClose={() => setUnmergePickerOpen(false)}
          >
            <View style={[styles.nameScreenRoot, { paddingBottom: bottomInset }]}>
              <View style={[styles.nameScreenTopBar, { paddingTop: topInset + 8 }]}>
                <View style={styles.nameScreenTopLeft}>
                  <TouchableOpacity
                    style={styles.nameScreenBackButton}
                    onPress={() => setUnmergePickerOpen(false)}
                  >
                    <IconClose size={22} color={colors.textPrimary} />
                  </TouchableOpacity>
                  <Text style={styles.nameScreenHeaderTitle}>Merged groups</Text>
                </View>
              </View>
              <FlatList
                data={personMergeHistory}
                keyExtractor={h => String(h.id)}
                contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl }}
                renderItem={({ item: h }) => (
                  <TouchableOpacity
                    style={styles.nameSuggestRow}
                    activeOpacity={0.7}
                    onPress={() => {
                      const targetUid = selectedPerson.id;
                      setUnmergePickerOpen(false);
                      setConfirmDialog({
                        title: `Unmerge ${h.sourceName || 'Unnamed'}?`,
                        message: `Separate ${h.faceCount} ${h.faceCount === 1 ? 'face' : 'faces'} back into "${h.sourceName || 'Unnamed'}"? They won't be auto-merged again.`,
                        confirmLabel: 'Unmerge',
                        onConfirm: async () => {
                          await GalleryNative.unmergePersonDb(h.id);
                          const freshPeople = await GalleryNative.getPeopleFromDb();
                          setDbPeople(freshPeople);
                          const updated = freshPeople.find(p => p.id === targetUid) || null;
                          setSelectedPerson(updated);
                        },
                      });
                    }}
                  >
                    <View style={[styles.nameSuggestAvatar, styles.avatarPlaceholder]}>
                      <Text style={styles.nameSuggestInitial}>
                        {(h.sourceName || '?').charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.nameSuggestTextCol}>
                      <Text style={styles.nameSuggestName} numberOfLines={1}>
                        {h.sourceName || 'Unnamed'}
                      </Text>
                      <Text style={styles.nameSuggestCount}>
                        {`${h.faceCount} ${h.faceCount === 1 ? 'face' : 'faces'} · Tap to unmerge`}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
              />
            </View>
          </Modal>
          {personSearchPills.length > 0 && (
            <View
              style={[
                StyleSheet.absoluteFillObject,
                styles.albumRoot,
                { zIndex: 130, paddingTop: topInset },
              ]}
            >
              <View style={styles.albumTopBar}>
                <TouchableOpacity
                  style={styles.albumBackButton}
                  hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                  onPress={() => {
                    setPersonSearchPills([]);
                    setPersonSearchDraft('');
                    setPersonSearchBarOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                >
                  <IconBack size={24} color={colors.textPrimary} />
                </TouchableOpacity>
                <View style={{ flex: 1 }} />
              </View>

              <ZoomableMediaGrid<GallerySectionItem>
                sections={personSearchSectionItems}
                columns={picturesColumns}
                granularityLabel={picturesGranularityLabel}
                tileSize={picturesTileSize}
                gap={GRID_GAP}
                gridPinchOpacity={gridPinchOpacity}
                onStepZoom={stepGridZoom}
                onPinchActiveChange={handlePinchActiveChange}
                renderItem={renderPicturesItem}
                formatScrubberDate={formatPicturesScrubberDate}
                contentContainerStyle={styles.personaPhotosContent}
                contentBottomPadding={88}
                scrubberTopOffset={12}
                scrubberBottomOffset={Math.max(bottomInset, 12) + 84}
                onScrollBeginDrag={handlePicturesScrollStart}
                onMomentumScrollBegin={handlePicturesScrollStart}
                onScrollEndDrag={handlePicturesScrollEnd}
                onMomentumScrollEnd={handlePicturesScrollEnd}
                ListEmptyComponent={
                  <View style={styles.emptyContainer}>
                    <EmptyStateIllustration variant="search" />
                    <Text style={styles.emptyTitle}>No Results</Text>
                  </View>
                }
              />
            </View>
          )}

          {(personSearchBarOpen || personSearchPills.length > 0) && (
            <View
              style={[StyleSheet.absoluteFillObject, { zIndex: 140, justifyContent: 'flex-end' }]}
              pointerEvents="box-none"
            >
              {personSearchBarOpen && (
                <TouchableOpacity
                  style={StyleSheet.absoluteFillObject}
                  activeOpacity={1}
                  onPress={() => {
                    setPersonSearchBarOpen(false);
                    Keyboard.dismiss();
                  }}
                />
              )}
              <View
                style={[
                  styles.bottomComposerWrapper,
                  {
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: personSearchBarOpen && personSearchPills.length === 0 ? colors.transparent : colors.bg,
                    paddingBottom: keyboardOffset > 0 ? keyboardOffset + 8 : Math.max(12, bottomInset + 8),
                  },
                ]}
              >
                <View style={styles.chatComposerPill}>
                  <View style={styles.composerLeadingIcon}>
                    {thumbs[selectedPerson.id] ? (
                      <Image
                        source={{ uri: thumbs[selectedPerson.id] }}
                        style={{ width: 28, height: 28, borderRadius: 14 }}
                        resizeMode="cover"
                        fadeDuration={0}
                        onError={() => refreshPersonThumb(selectedPerson)}
                      />
                    ) : (
                      <View
                        style={[
                          styles.avatarPlaceholder,
                          { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
                        ]}
                      >
                        <Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: '600' }}>
                          {(selectedPerson.name || '?').charAt(0).toUpperCase()}
                        </Text>
                      </View>
                    )}
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.searchPillScrollContent}
                  >
                    {personSearchPills.map((pill, idx) => (
                      <View key={`${pill}-${idx}`} style={styles.searchQueryPill}>
                        <Text style={styles.searchQueryPillText} numberOfLines={1}>
                          {pill}
                        </Text>
                        <TouchableOpacity
                          style={styles.searchQueryPillClose}
                          hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
                          onPress={() => {
                            setPersonSearchPills(prev => prev.filter((_, i) => i !== idx));
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${pill}`}
                        >
                          <IconClose size={10} color={colors.textMuted} />
                        </TouchableOpacity>
                      </View>
                    ))}
                    <TextInput
                      style={[
                        styles.chatComposerTextInput,
                        { flex: 0, minWidth: personSearchPills.length > 0 ? 110 : 180, flexGrow: 1 },
                      ]}
                      placeholder={
                        personSearchPills.length > 0
                          ? 'Add another…'
                          : `Search ${selectedPerson.name || 'this group'}`
                      }
                      placeholderTextColor={colors.textMuted}
                      value={personSearchDraft}
                      onChangeText={setPersonSearchDraft}
                      onSubmitEditing={() => {
                        const q = personSearchDraft.trim();
                        if (!q) return;
                        setPersonSearchPills(prev =>
                          prev.some(p => p.toLowerCase() === q.toLowerCase()) ? prev : [...prev, q]
                        );
                        setPersonSearchDraft('');
                        setPersonSearchBarOpen(false);
                        Keyboard.dismiss();
                      }}
                      autoFocus={personSearchBarOpen}
                      returnKeyType="search"
                      selectionColor={colors.accent}
                      underlineColorAndroid="transparent"
                    />
                  </ScrollView>
                  {personSearchDraft.length > 0 && (
                    <TouchableOpacity
                      onPress={() => setPersonSearchDraft('')}
                      style={styles.composerClearActionBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      activeOpacity={0.7}
                    >
                      <IconClose size={11} color={colors.textMuted} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </View>
          )}
        </Animated.View>
      )}

      {selectedAlbum && (
        <Animated.View
          style={[
            StyleSheet.absoluteFillObject,
            styles.albumRoot,
            { zIndex: 120, paddingTop: topInset },
            albumTransition.containerStyle,
          ]}
        >
          <Animated.View style={[{ flex: 1 }, albumTransition.contentStyle]}>
            <View style={styles.albumTopBar}>
              <TouchableOpacity
                style={styles.albumBackButton}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                onPress={closeAlbumWithMorph}
              >
                <IconBack size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.albumHeaderTitle} numberOfLines={1}>
                {selectedAlbum.title}
              </Text>
              <View style={{ width: 40 }} />
            </View>

            <ZoomableMediaGrid<GallerySectionItem>
              sections={selectedAlbumSectionItems}
              columns={picturesColumns}
              granularityLabel={picturesGranularityLabel}
              tileSize={picturesTileSize}
              gap={GRID_GAP}
              gridPinchOpacity={gridPinchOpacity}
              onStepZoom={stepGridZoom}
              onPinchActiveChange={handlePinchActiveChange}
              renderItem={renderPicturesItem}
              formatScrubberDate={formatPicturesScrubberDate}
              contentContainerStyle={styles.personaPhotosContent}
              contentBottomPadding={40}
              scrubberTopOffset={12}
              scrubberBottomOffset={Math.max(bottomInset, 12) + 16}
              onScrollBeginDrag={handlePicturesScrollStart}
              onMomentumScrollBegin={handlePicturesScrollStart}
              onScrollEndDrag={handlePicturesScrollEnd}
              onMomentumScrollEnd={handlePicturesScrollEnd}
              ListEmptyComponent={(() => {
                const albumEmptyConfig: Record<string, { variant: 'favorites' | 'videos' | 'pictures' | 'albums'; title: string; subtitle: string }> = {
                  'menu:favorites': {
                    variant: 'favorites',
                    title: 'No Favorites Yet',
                    subtitle: 'Tap the heart on any photo or person to save it here.',
                  },
                  'menu:videos': {
                    variant: 'videos',
                    title: 'No Videos Yet',
                    subtitle: 'Videos you record or save will appear here.',
                  },
                  'menu:recent': {
                    variant: 'pictures',
                    title: 'Nothing Recent',
                    subtitle: 'New photos and videos will appear here.',
                  },
                  'menu:suggestions': {
                    variant: 'pictures',
                    title: 'No Suggestions Yet',
                    subtitle: 'Favorite moments and highlights will appear here.',
                  },
                };
                const cfg = albumEmptyConfig[selectedAlbum.id] ?? {
                  variant: 'albums' as const,
                  title: 'This Album Is Empty',
                  subtitle: 'Photos and videos added here will appear in this album.',
                };
                return (
                  <View style={styles.emptyContainer}>
                    <EmptyStateIllustration variant={cfg.variant} />
                    <Text style={styles.emptyTitle}>{cfg.title}</Text>
                    <Text style={styles.emptySubtitle}>{cfg.subtitle}</Text>
                  </View>
                );
              })()}
            />
          </Animated.View>

        </Animated.View>
      )}

      {previewPhotos.length > 0 && (
        <View
          style={[
            StyleSheet.absoluteFillObject,
            { zIndex: 200, paddingTop: topInset, backgroundColor: colors.transparent },
          ]}
        >
          <React.Suspense fallback={null}>
            <MediaViewer
              photos={previewPhotos}
              index={previewIndex}
              sourceRect={previewSourceRect}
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

      {recycleBinOpen && (
        <View style={[StyleSheet.absoluteFillObject, styles.albumRoot, { zIndex: 120, paddingTop: topInset }]}>
          <View style={styles.albumTopBar}>
            <TouchableOpacity
              style={styles.albumBackButton}
              hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              onPress={() => setRecycleBinOpen(false)}
            >
              <IconBack size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.albumHeaderTitle} numberOfLines={1}>
              Recycle bin
            </Text>
            {trashedPhotos.length > 0 ? (
              <TouchableOpacity
                style={styles.samsungPillSecondary}
                onPress={emptyRecycleBin}
              >
                <Text style={styles.samsungPillSecondaryText}>Empty</Text>
              </TouchableOpacity>
            ) : (
              <View style={{ width: 40 }} />
            )}
          </View>

          {trashedPhotos.length === 0 ? (
            <View style={styles.emptyContainer}>
              <EmptyStateIllustration variant="trash" />
              <Text style={styles.emptyTitle}>Recycle bin is empty</Text>
              <Text style={styles.emptySubtitle}>
                Deleted photos and videos will appear here.
              </Text>
            </View>
          ) : (
            <FlatList
              data={trashedPhotos}
              keyExtractor={item => String(item.id)}
              numColumns={3}
              contentContainerStyle={styles.personaPhotosContent}
              columnWrapperStyle={{ gap: GRID_GAP, marginBottom: GRID_GAP }}
              ListHeaderComponent={
                <Text style={[styles.albumHeroCount, { textAlign: 'center', marginBottom: 12 }]}>
                  Tap a photo to restore
                </Text>
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={{ width: (windowWidth - GRID_GAP * 2) / 3, height: (windowWidth - GRID_GAP * 2) / 3 }}
                  onPress={() => restoreFromTrash(item)}
                >
                  <Image
                    source={{ uri: item.thumbUri || item.uri }}
                    style={{ width: '100%', height: '100%', backgroundColor: colors.surface }}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      <Modal
        visible={!!editingPerson}
        transparent={true}
        animationType="fade"
        statusBarTranslucent={true}
        onRequestClose={closeNameScreen}
      >
        <View style={styles.nameScreenRoot}>
          <View style={[styles.nameScreenTopBar, { paddingTop: topInset + 8 }]}>
            <View style={styles.nameScreenTopLeft}>
              <TouchableOpacity
                style={styles.nameScreenBackButton}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Back"
                onPress={closeNameScreen}
              >
                <IconBack size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.nameScreenHeaderTitle}>
                {editingPerson?.name ? 'Edit name' : 'Add name'}
              </Text>
            </View>
            {editingPerson?.name && (
              <TouchableOpacity
                style={styles.nameScreenRemoveTop}
                activeOpacity={0.7}
                accessibilityRole="button"
                onPress={() => handleSaveRename('')}
              >
                <Text style={styles.nameScreenRemoveTopText}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>

          <View
            style={[
              styles.nameScreenBody,
              {
                paddingBottom:
                  keyboardOffset > 0 ? keyboardOffset + 12 : Math.max(24, bottomInset + 16),
              },
            ]}
            pointerEvents="box-none"
          >
            <ScrollView
              contentContainerStyle={styles.nameScreenScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              {/* Samsung One UI top-weighted layout: face avatar, input, and Cancel/Save stay comfortably above the keyboard */}
              <View style={styles.nameScreenHeroWrap}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => editingPerson && handleOpenCoverPicker(editingPerson)}
                  accessibilityRole="button"
                  accessibilityLabel="Change cover image"
                >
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
                  <View
                    style={{
                      position: 'absolute',
                      right: 4,
                      bottom: 4,
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      backgroundColor: colors.surface,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <IconPencil size={12} color={colors.textPrimary} />
                  </View>
                </TouchableOpacity>
              </View>

              <View style={styles.nameScreenField}>
                <IconPerson size={18} color={colors.textMuted} />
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

              {/* Samsung Gallery TagCreatureAdapter: matching named people suggestions */}
              {(() => {
                const q = nameDraft.trim().toLowerCase();
                const matches = allPeople
                  .filter(p => p.id !== editingPerson?.id && p.name && (!q || p.name.toLowerCase().includes(q)))
                  .slice(0, 6);
                if (matches.length === 0) return null;
                return (
                  <View style={styles.nameSuggestList}>
                    {matches.map(m => (
                      <TouchableOpacity
                        key={m.id}
                        style={styles.nameSuggestRow}
                        activeOpacity={0.7}
                        onPress={() => {
                          const picked = m.name || '';
                          nameDraftRef.current = picked;
                          setNameDraft(picked);
                        }}
                      >
                        {thumbs[m.id] ? (
                          <Image
                            source={{ uri: thumbs[m.id] }}
                            style={styles.nameSuggestAvatar}
                            resizeMode="cover"
                            fadeDuration={0}
                          />
                        ) : (
                          <View style={[styles.nameSuggestAvatar, styles.avatarPlaceholder]}>
                            <Text style={styles.nameSuggestInitial}>
                              {(m.name || '?').charAt(0).toUpperCase()}
                            </Text>
                          </View>
                        )}
                        <View style={styles.nameSuggestTextCol}>
                          <Text style={styles.nameSuggestName} numberOfLines={1}>
                            {m.name}
                          </Text>
                          <Text style={styles.nameSuggestCount}>
                            {m.photos.length === 1 ? '1 item' : `${m.photos.length} items`}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                );
              })()}
            </ScrollView>

            <View style={styles.nameScreenActions}>
              <TouchableOpacity
                style={styles.nameScreenActionBtn}
                activeOpacity={0.7}
                accessibilityRole="button"
                onPress={closeNameScreen}
              >
                <Text style={styles.nameScreenDiscardText}>Cancel</Text>
              </TouchableOpacity>

              <View style={styles.nameScreenActionDivider} />

              <TouchableOpacity
                style={styles.nameScreenActionBtn}
                disabled={nameDraft.trim() === (editingPerson?.name ?? '')}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityState={{ disabled: nameDraft.trim() === (editingPerson?.name ?? '') }}
                onPress={() => handleSaveRename(nameDraftRef.current)}
              >
                <Text
                  style={[
                    styles.nameScreenSaveText,
                    { opacity: nameDraft.trim() === (editingPerson?.name ?? '') ? 0.4 : 1 },
                  ]}
                >
                  Save
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(coverPickerPerson)}
        transparent={false}
        animationType="slide"
        statusBarTranslucent={true}
        onRequestClose={() => setCoverPickerPerson(null)}
      >
        <View style={styles.nameScreenRoot}>
          <View style={[styles.nameScreenTopBar, { paddingTop: topInset + 8 }]}>
            <View style={styles.nameScreenTopLeft}>
              <TouchableOpacity
                style={styles.nameScreenBackButton}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Back"
                onPress={() => setCoverPickerPerson(null)}
              >
                <IconBack size={24} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.nameScreenHeaderTitle}>Change cover image</Text>
            </View>
          </View>

          <ScrollView
            style={{ flex: 1, paddingHorizontal: 16 }}
            showsVerticalScrollIndicator={false}
          >
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setCoverPickerSelected(null)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingVertical: 12,
                paddingHorizontal: 4,
                marginTop: 8,
                marginBottom: 12,
              }}
            >
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  borderWidth: 2,
                  borderColor: coverPickerSelected === null ? colors.accent : colors.textMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {coverPickerSelected === null ? (
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
              </View>
              <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: '600' }}>
                Auto select
              </Text>
            </TouchableOpacity>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 24 }}>
              {(coverPickerPerson?.photos || []).map((p, idx) => {
                const key = `${p.imageId}:${p.faceIndex}`;
                const meta = photoMetaMap.get(p.imageId);
                const uri = thumbs[key] || meta?.thumbUri || meta?.uri;
                const isSelected = coverPickerSelected === key;
                return (
                  <TouchableOpacity
                    key={`${key}-${idx}`}
                    activeOpacity={0.7}
                    onPress={() => setCoverPickerSelected(key)}
                    style={{
                      width: '23.5%',
                      aspectRatio: 1,
                      borderRadius: 12,
                      overflow: 'hidden',
                      borderWidth: isSelected ? 2.5 : 0,
                      borderColor: colors.accent,
                      backgroundColor: colors.surface,
                    }}
                  >
                    {uri ? (
                      <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <View style={{ paddingBottom: Math.max(bottomInset, 12) }}>
            <View style={styles.nameScreenActions}>
              <TouchableOpacity
                style={styles.nameScreenActionBtn}
                activeOpacity={0.7}
                onPress={() => setCoverPickerPerson(null)}
              >
                <Text style={styles.nameScreenDiscardText}>Cancel</Text>
              </TouchableOpacity>
              <View style={styles.nameScreenActionDivider} />
              <TouchableOpacity
                style={styles.nameScreenActionBtn}
                activeOpacity={0.7}
                onPress={handleApplyCoverPicker}
              >
                <Text style={styles.nameScreenSaveText}>Done</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {multiSelectActive && (() => {
        const activePool = selectedAlbum
          ? selectedAlbumSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []))
          : selectedPerson
          ? selectedPersonSectionItems.flatMap(s => (s.type === 'row' ? s.photos : []))
          : normalizedPictures;
        const selectedItems = activePool.filter(p => selectedMediaIds.has(p.id));
        const allSelected = activePool.length > 0 && selectedItems.length === activePool.length;
        const canCopy = selectedItems.length === 1 && selectedItems[0].mediaType !== 'video';

        return (
          <>
            {/* Top selection count bar */}
            <View
              style={[styles.multiSelectTopBar, { paddingTop: topInset + 8 }, webGlass]}
            >
              <TouchableOpacity
                style={styles.multiSelectTopBtn}
                onPress={() => {
                  if (allSelected) {
                    setSelectedMediaIds(new Set());
                  } else {
                    setSelectedMediaIds(new Set(activePool.map(p => p.id)));
                  }
                }}
              >
                <Text style={styles.multiSelectTopActionText}>
                  {allSelected ? 'None' : 'All'}
                </Text>
              </TouchableOpacity>
              <Text style={styles.multiSelectTopCount}>
                {`${selectedMediaIds.size} selected`}
              </Text>
              <TouchableOpacity style={styles.multiSelectTopBtn} onPress={exitMultiSelect}>
                <Text style={styles.multiSelectTopActionText}>Cancel</Text>
              </TouchableOpacity>
            </View>

            {/* Floating overflow menu above the bottom bar */}
            {multiSelectMoreOpen && (
              <>
                <TouchableOpacity
                  style={styles.personMenuBackdrop}
                  activeOpacity={1}
                  onPress={() => setMultiSelectMoreOpen(false)}
                />
                <View
                  style={[
                    styles.multiSelectOverflowCard,
                    { bottom: Math.max(bottomInset, 12) + 74 },
                    webGlass,
                  ]}
                >
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setPhotoFavorites(prev => {
                        const next = { ...prev };
                        for (const p of selectedItems) next[String(p.id)] = true;
                        GalleryNative.writeText('photo_favorites.json', JSON.stringify(next)).catch(() => {});
                        return next;
                      });
                      exitMultiSelect();
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Favorite</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setMultiSelectMoreOpen(false);
                      setActiveMainTab('albums');
                      exitMultiSelect();
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Move to album</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setMultiSelectMoreOpen(false);
                      setActiveMainTab('albums');
                      exitMultiSelect();
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Add to album</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.personOverflowItem}
                    onPress={() => {
                      setMultiSelectMoreOpen(false);
                      setActiveMainTab('albums');
                      exitMultiSelect();
                    }}
                  >
                    <Text style={styles.personOverflowItemText}>Copy to album</Text>
                  </TouchableOpacity>
                  {!selectedPerson && selectedItems.length > 0 && Platform.OS === 'android' && (
                    <TouchableOpacity
                      style={styles.personOverflowItem}
                      onPress={() => {
                        const ids = selectedItems.map(x => x.id);
                        exitMultiSelect();
                        setHiddenIds(prev => {
                          const next = new Set(prev);
                          for (const id of ids) next.add(id);
                          return next;
                        });
                        GalleryNative.setMediaHiddenDb(ids, true).catch(() => {});
                      }}
                    >
                      <Text style={styles.personOverflowItemText}>Hide</Text>
                    </TouchableOpacity>
                  )}
                  {selectedPerson && selectedMediaIds.size > 0 && Platform.OS === 'android' && (
                    <TouchableOpacity
                      style={styles.personOverflowItem}
                      onPress={async () => {
                        const targetUid = selectedPerson.id;
                        const ids = Array.from(selectedMediaIds);
                        exitMultiSelect();
                        await GalleryNative.detachFacesFromPersonDb(targetUid, ids).catch(() => null);
                        const freshPeople = await GalleryNative.getPeopleFromDb().catch(() => null);
                        if (freshPeople) {
                          setDbPeople(freshPeople);
                          const updated = freshPeople.find(p => p.id === targetUid) || null;
                          setSelectedPerson(updated);
                        }
                      }}
                    >
                      <Text style={styles.personOverflowItemText}>Not this person</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            )}

            {/* Floating glass bottom bar: Share, Delete, Copy + More */}
            <View
              pointerEvents="box-none"
              style={[
                styles.multiSelectBottomWrap,
                { bottom: Math.max(Platform.OS === 'ios' ? 28 : 20, bottomInset + 12) },
              ]}
            >
              <View style={[styles.multiSelectBottomBar, webGlass]}>
                <TouchableOpacity
                  style={styles.multiSelectBarBtn}
                  disabled={selectedItems.length === 0}
                  onPress={() => {
                    const first = selectedItems[0];
                    if (first) {
                      const mime = first.mediaType === 'video' ? 'video/*' : 'image/*';
                      GalleryNative.sharePhoto(mime, first.uri).catch(() => {});
                    }
                    exitMultiSelect();
                  }}
                >
                  <IconShare size={20} color={colors.textPrimary} />
                  <Text style={styles.multiSelectBarLabel}>Share</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.multiSelectBarBtn}
                  disabled={selectedItems.length === 0}
                  onPress={() => {
                    if (selectedItems.length > 0) {
                      GalleryNative.trashMedia(selectedItems.map(x => x.id), true).catch(() => {});
      setTrashedPhotos(prev => {
                        const existing = new Set(prev.map(x => x.id));
                        const next = [...prev, ...selectedItems.filter(x => !existing.has(x.id))];
                        GalleryNative.writeText('trash.json', JSON.stringify(next)).catch(() => {});
                        return next;
                      });
                    }
                    exitMultiSelect();
                  }}
                >
                  <IconDelete size={20} color={colors.textPrimary} />
                  <Text style={styles.multiSelectBarLabel}>Delete</Text>
                </TouchableOpacity>

                {selectedPerson && Platform.OS === 'android' ? (
                  <TouchableOpacity
                    style={[styles.multiSelectBarBtn, selectedItems.length === 0 && styles.multiSelectBarBtnDisabled]}
                    disabled={selectedItems.length === 0}
                    onPress={() => {
                      const targetUid = selectedPerson.id;
                      const targetName = selectedPerson.name || 'this person';
                      const ids = Array.from(selectedMediaIds);
                      setConfirmDialog({
                        title: `Remove ${ids.length} ${ids.length === 1 ? 'photo' : 'photos'}?`,
                        message: `Remove selected ${ids.length === 1 ? 'face' : 'faces'} from ${targetName}? They will be moved to a separate group and won't be re-merged automatically.`,
                        confirmLabel: 'Remove',
                        destructive: true,
                        onConfirm: async () => {
                          exitMultiSelect();
                          await GalleryNative.detachFacesFromPersonDb(targetUid, ids).catch(() => null);
                          const freshPeople = await GalleryNative.getPeopleFromDb().catch(() => null);
                          if (freshPeople) {
                            setDbPeople(freshPeople);
                            const updated = freshPeople.find(p => p.id === targetUid) || null;
                            setSelectedPerson(updated);
                          }
                        },
                      });
                    }}
                  >
                    <IconClose size={20} color={colors.textPrimary} />
                    <Text style={styles.multiSelectBarLabel}>Remove</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[styles.multiSelectBarBtn, !canCopy && styles.multiSelectBarBtnDisabled]}
                    disabled={!canCopy}
                    onPress={() => {
                      if (canCopy) {
                        GalleryNative.copyToClipboard(selectedItems[0].uri).catch(() => {});
                        exitMultiSelect();
                      }
                    }}
                  >
                    <IconCopy size={20} color={colors.textPrimary} />
                    <Text style={styles.multiSelectBarLabel}>Copy</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.multiSelectBarBtn}
                  onPress={() => setMultiSelectMoreOpen(v => !v)}
                >
                  <IconMoreVertical size={20} color={colors.textPrimary} />
                  <Text style={styles.multiSelectBarLabel}>More</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        );
      })()}

      {settingsOpen && (
        <View style={[StyleSheet.absoluteFillObject, styles.settingsFullPageRoot, { paddingTop: topInset }]}>
          <View style={styles.settingsFullPageHeader}>
            <TouchableOpacity
              style={styles.settingsFullPageBack}
              activeOpacity={0.7}
              onPress={() => setSettingsOpen(false)}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <IconBack size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.settingsFullPageTitle}>Gallery settings</Text>
          </View>

          <ScrollView
            style={styles.settingsFullPageScroll}
            contentContainerStyle={[
              styles.settingsFullPageContent,
              { paddingBottom: Math.max(bottomInset, 16) + 28 },
            ]}
            showsVerticalScrollIndicator={false}
          >
            {/* Section: Permissions */}
            <Text style={styles.settingsCategoryLabel}>Permissions</Text>
            <View style={styles.settingsCardGroup}>
              <TouchableOpacity
                style={styles.settingsRow}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Files and media permissions"
                onPress={() => {
                  if (Platform.OS !== 'web') {
                    Linking.openSettings().catch(() => {});
                  }
                }}
              >
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Photos and videos</Text>
                  <Text style={styles.settingsRowSummary}>
                    Manage access in Settings
                  </Text>
                </View>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
            </View>

            {/* Section: Privacy */}
            <Text style={styles.settingsCategoryLabel}>Privacy</Text>
            <View style={styles.settingsCardGroup}>
              <View style={styles.settingsRow}>
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Private by design</Text>
                  <Text style={styles.settingsRowSummary}>
                    Your photos never leave this device.
                  </Text>
                </View>
              </View>
              <View style={styles.settingsRowDivider} />
              <TouchableOpacity
                style={styles.settingsRow}
                activeOpacity={0.7}
                accessibilityRole="link"
                accessibilityLabel="Privacy Policy"
                onPress={() => openExternalUrl('https://doop.kulesika.in/privacy')}
              >
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Privacy Policy</Text>
                </View>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
            </View>

            {/* Section: About Gallery */}
            <Text style={styles.settingsCategoryLabel}>About</Text>
            <View style={styles.settingsCardGroup}>
              <View style={styles.settingsRow}>
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Version</Text>
                </View>
                <Text style={styles.settingsRowValue}>{APP_VERSION}</Text>
              </View>
              <View style={styles.settingsRowDivider} />
              <View style={styles.settingsRow}>
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>In-app updates</Text>
                  <Text style={styles.settingsRowSummary}>
                    Check for new versions automatically
                  </Text>
                </View>
                <Switch
                  value={inAppUpdatesEnabled}
                  onValueChange={v => {
                    void handleToggleInAppUpdates(v);
                  }}
                  trackColor={{ false: colors.surfaceInset, true: colors.accent }}
                  thumbColor={colors.textPrimary}
                />
              </View>
              <View style={styles.settingsRowDivider} />
              <TouchableOpacity
                style={styles.settingsRow}
                activeOpacity={0.7}
                disabled={isCheckingUpdate}
                accessibilityRole="button"
                accessibilityLabel="Check for updates"
                onPress={() => {
                  void runUpdateCheck(true);
                }}
              >
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Check for updates</Text>
                  {manualUpdateStatus && (
                    <Text style={styles.settingsRowSummary}>{manualUpdateStatus}</Text>
                  )}
                </View>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
              <View style={styles.settingsRowDivider} />
              <TouchableOpacity
                style={styles.settingsRow}
                activeOpacity={0.7}
                accessibilityRole="link"
                accessibilityLabel="Terms of Service"
                onPress={() => openExternalUrl('https://doop.kulesika.in/terms')}
              >
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Terms of Service</Text>
                </View>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
              <View style={styles.settingsRowDivider} />
              <TouchableOpacity
                style={styles.settingsRow}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Open-source licenses"
                onPress={() => setLicensesOpen(true)}
              >
                <View style={styles.settingsRowTextCol}>
                  <Text style={styles.settingsRowTitle}>Open-source licenses</Text>
                </View>
                <Text style={styles.menuRowChevron}>›</Text>
              </TouchableOpacity>
            </View>

            {/* Section: Creator */}
            <View style={{ alignItems: 'center', paddingTop: 28, paddingBottom: 12, gap: 12 }}>
              <Text style={{ color: colors.textMuted, fontSize: typography.fontSize.sm, fontWeight: '500' }}>
                Made by Biranchi Kulesika
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {[
                  { label: 'Website', url: 'https://biranchikulesika.com', Icon: IconGlobe },
                  {
                    label: 'Email',
                    url: `mailto:doop@kulesika.in?subject=${encodeURIComponent('Hello from Doop')}&body=${encodeURIComponent('Hi Biranchi,\n\nI’m using Doop and wanted to share a quick thought:\n\n')}`,
                    Icon: IconMail,
                  },
                  { label: 'GitHub', url: 'https://github.com/biranchikulesika', Icon: IconGitHub },
                  { label: 'Instagram', url: 'https://instagram.com/biranchikulesika', Icon: IconInstagram },
                  { label: 'LinkedIn', url: 'https://linkedin.com/in/biranchikulesika', Icon: IconLinkedIn },
                ].map(({ label, url, Icon }) => (
                  <TouchableOpacity
                    key={label}
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: colors.surface,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    activeOpacity={0.7}
                    accessibilityRole="link"
                    accessibilityLabel={label}
                    onPress={() => openExternalUrl(url)}
                  >
                    <Icon size={18} color={colors.textPrimary} strokeWidth={1.7} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
      )}

      {licensesOpen && (
        <View
          style={[
            StyleSheet.absoluteFillObject,
            styles.albumRoot,
            { zIndex: 230, paddingTop: topInset },
          ]}
        >
          <View style={styles.albumTopBar}>
            <TouchableOpacity
              style={styles.albumBackButton}
              hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              onPress={() => setLicensesOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <IconBack size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.albumHeaderTitle}>Open-source licenses</Text>
            <View style={{ width: 40 }} />
          </View>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 40 }}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.settingsCardGroup}>
              {[
                { name: 'React Native', license: 'MIT License · Meta Platforms, Inc.' },
                { name: 'ONNX Runtime', license: 'MIT License · Microsoft Corporation' },
                { name: 'InsightFace (SCRFD & MobileFaceNet)', license: 'MIT License · InsightFace' },
                { name: 'Google ML Kit Text Recognition', license: 'Apache License 2.0 · Google LLC' },
                { name: 'react-native-svg', license: 'MIT License · Software Mansion' },
                { name: 'react-native-safe-area-context', license: 'MIT License · Th3rd Wave' },
              ].map((lib, idx) => (
                <React.Fragment key={lib.name}>
                  {idx > 0 && <View style={styles.settingsRowDivider} />}
                  <View style={styles.settingsRow}>
                    <View style={styles.settingsRowTextCol}>
                      <Text style={styles.settingsRowTitle}>{lib.name}</Text>
                      <Text style={styles.settingsRowSummary}>{lib.license}</Text>
                    </View>
                  </View>
                </React.Fragment>
              ))}
            </View>
          </ScrollView>
        </View>
      )}

      <UpdateModal
        visible={updateModalOpen}
        info={updateInfo}
        phase={updatePhase}
        progress={updateProgress}
        errorMessage={updateError}
        onDownloadAndInstall={() => {
          void handleDownloadAndInstall();
        }}
        onCancelDownload={() => {
          AppUpdaterBridge.cancelDownload();
        }}
        onOpenInstallSettings={() => {
          void AppUpdaterBridge.openInstallPermissionSettings();
        }}
        onRetryInstall={() => {
          if (downloadedApkPathRef.current && updateInfo) {
            void launchDownloadedInstall(downloadedApkPathRef.current, updateInfo.latestVersionCode);
          }
        }}
        onDismiss={() => setUpdateModalOpen(false)}
        onSkipVersion={() => {
          void handleSkipUpdateVersion();
        }}
      />

      <Modal
        visible={Boolean(confirmDialog)}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setConfirmDialog(null)}
      >
        {confirmDialog && (
          <View style={styles.mergeModalBackdrop}>
            <View style={[styles.mergeModalCard, webGlass, { borderWidth: 1, borderColor: colors.borderStrong }]}>
              <Text style={[styles.mergeModalTitle, { marginBottom: spacing.sm }]}>
                {confirmDialog.title}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: typography.fontSize.md, lineHeight: typography.lineHeight.md, marginBottom: spacing.xl }}>
                {confirmDialog.message}
              </Text>
              <View style={styles.confirmActionsRow}>
                <TouchableOpacity
                  style={styles.confirmBtn}
                  activeOpacity={0.8}
                  onPress={() => setConfirmDialog(null)}
                >
                  <Text style={styles.confirmBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.confirmBtn,
                    confirmDialog.destructive
                      ? { backgroundColor: colors.danger, borderColor: colors.danger }
                      : styles.confirmBtnPrimary,
                  ]}
                  activeOpacity={0.8}
                  onPress={async () => {
                    const action = confirmDialog.onConfirm;
                    setConfirmDialog(null);
                    await action();
                  }}
                >
                  <Text
                    style={
                      confirmDialog.destructive
                        ? [styles.confirmBtnPrimaryText, { color: colors.textPrimary }]
                        : styles.confirmBtnPrimaryText
                    }
                  >
                    {confirmDialog.confirmLabel}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}
      </Modal>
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
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  // Menu panel anchored above the Manage button in the bottom navbar.
  manageMenuAnchor: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 1001,
    alignItems: 'center',
  },
  manageMenuPanel: {
    width: '100%',
    maxWidth: 400,
    paddingVertical: 14,
    paddingHorizontal: 10,
    backgroundColor: colors.surfaceGlassHeavy,
    borderWidth: 0,
    borderColor: colors.border,
    borderRadius: radii.sheet,
    overflow: 'hidden',
  },
  manageMenuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  manageMenuTile: {
    width: '25%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: radii.lg,
    gap: 6,
  },
  manageMenuIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  manageMenuTileLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  manageMenuBadge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageMenuBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#fff',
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
    borderWidth: 0,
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
  searchPillScrollContent: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 4,
  },
  searchQueryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceInset,
    borderRadius: 14,
    paddingLeft: 10,
    paddingRight: 6,
    height: 28,
    maxWidth: 150,
    gap: 4,
  },
  searchQueryPillText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    fontWeight: '500',
  },
  searchQueryPillClose: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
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
    borderWidth: 1,
    borderColor: colors.borderStrong,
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
    borderColor: colors.borderStrong,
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
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceInset,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnPrimary: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  confirmBtnMuted: {
    backgroundColor: colors.transparent,
    borderColor: colors.border,
  },
  confirmBtnPrimaryText: {
    color: colors.onAccent,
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
    borderWidth: 0,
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
    borderWidth: 0,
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
    borderWidth: 0,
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
    borderWidth: 0,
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
    maxWidth: 430,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  floatingNavDock: {
    flex: 1,
    height: 56,
    borderRadius: 999,
    backgroundColor: colors.surfaceGlass,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 4,
    elevation: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(20px) saturate(180%)' } as any) : {}),
  },
  floatingSearchCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceGlass,
    borderWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 24,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(20px) saturate(180%)' } as any) : {}),
  },
  dockItem: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockIconPill: {
    width: 64,
    height: 44,
    borderRadius: 22,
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
  personMenuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
  },
  personOverflowMenu: {
    position: 'absolute',
    right: 16,
    zIndex: 50,
    minWidth: 196,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(26,26,30,0.92)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  personOverflowItem: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  personOverflowItemText: {
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '500',
  },
  mergeModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  mergeModalCard: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '72%',
    borderRadius: 24,
    backgroundColor: 'rgba(24,24,28,0.96)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingTop: 18,
    paddingBottom: 8,
    overflow: 'hidden',
  },
  mergeModalTitle: {
    color: colors.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  mergeModalList: {
    paddingHorizontal: 8,
  },
  mergeModalCancel: {
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  personSelectBar: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(24,24,28,0.92)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  personSelectHint: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '500',
  },
  floatingToolbarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(20,20,22,0.52)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingToolbarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    paddingHorizontal: 4,
    borderRadius: 20,
    backgroundColor: 'rgba(20,20,22,0.52)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  floatingToolbarIconBtn: {
    width: 38,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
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
  creatureHeaderWrap: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
  creatureSlideshowCard: {
    width: '100%',
    height: 215,
    borderRadius: 0,
    overflow: 'hidden',
    backgroundColor: colors.bg,
    justifyContent: 'flex-end',
  },
  creatureSlideshowImage: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  creatureSlideshowScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -1,
    height: 116,
  },
  searchCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 8,
  },
  searchCountText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '500',
  },
  creatureNameCard: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 16,
    marginTop: -180,
    marginBottom: 4,
    zIndex: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: colors.transparent,
    borderWidth: 0,
    gap: 12,
  },
  creatureNameCardThumbWrap: {
    width: 112,
    height: 112,
    borderRadius: 56,
    overflow: 'hidden',
    borderWidth: 0,
    backgroundColor: colors.surface,
  },
  creatureNameCardThumb: {
    width: '100%',
    height: '100%',
  },
  creatureNameCardInitial: {
    color: colors.accent,
    fontSize: 18,
    fontWeight: '700',
  },
  creatureNameCardTextCol: {
    alignItems: 'center',
    minWidth: 0,
  },
  creatureNameCardTitle: {
    color: colors.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  creatureNameCardSubtitle: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 1,
    textAlign: 'center',
  },
  creatureNameCardChevron: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 24,
    fontWeight: '300',
    paddingHorizontal: 4,
  },
  nameSuggestList: {
    width: '100%',
    marginTop: 14,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 0,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  nameSuggestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  nameSuggestAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceGlass,
  },
  nameSuggestInitial: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
  },
  nameSuggestTextCol: {
    flex: 1,
    minWidth: 0,
  },
  nameSuggestName: {
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  nameSuggestCount: {
    color: colors.textMuted,
    fontSize: 12,
    marginTop: 1,
  },
  albumHero: {
    alignItems: 'center',
    paddingTop: 12,
    paddingBottom: 18,
    marginBottom: 4,
  },
  samsungAddNamePill: {
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 0,
    borderColor: colors.borderStrong,
  },
  samsungAddNamePillText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: '600',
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
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  dateSectionHeaderCompact: {
    height: 32,
    paddingTop: 4,
    paddingBottom: 4,
  },
  dateSectionTitleCompact: {
    fontSize: 13,
    fontWeight: '600',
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
  albumMediaItem: {
    flex: 1 / 3,
    aspectRatio: 1,
    padding: 1,
  },
  albumPhotoImg: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  nameScreenRoot: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  nameScreenTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  nameScreenTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  nameScreenHeaderTitle: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.xl,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  nameScreenBackButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  nameScreenRemoveTop: {
    paddingVertical: 8,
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
  },
  nameScreenScrollContent: {
    paddingTop: 24,
    paddingBottom: 20,
  },
  nameScreenHeroWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  nameScreenHero: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: colors.surface,
    borderWidth: 0,
    shadowColor: colors.bg,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 8,
  },
  nameScreenSavePill: {
    backgroundColor: colors.accent,
    borderRadius: radii.pill,
    paddingHorizontal: 20,
  },
  nameScreenSavePillIdle: {
    backgroundColor: 'transparent',
  },
  nameScreenHeroInitial: {
    color: colors.accent,
    fontSize: typography.fontSize.display,
    fontWeight: '700',
  },
  nameScreenField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 22,
    paddingLeft: 16,
    paddingRight: 12,
    marginBottom: 22,
  },
  nameScreenInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    paddingVertical: 14,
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
  nameScreenActions: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: colors.overlaySubtle,
    borderRadius: 999,
    borderWidth: 0,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  nameScreenActionBtn: {
    paddingHorizontal: 28,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameScreenActionDivider: {
    width: 1,
    height: 20,
    backgroundColor: colors.borderStrong,
  },
  nameScreenDiscardText: {
    color: colors.textSecondary,
    fontSize: typography.fontSize.base,
    fontWeight: '600',
  },
  nameScreenSaveText: {
    color: colors.accent,
    fontSize: typography.fontSize.base,
    fontWeight: '700',
  },
  nameScreenSaveTextIdle: {
    color: colors.textMuted,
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
    borderWidth: 0,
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
    borderWidth: 0,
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
  pictureImageSelected: {
    opacity: 0.72,
    transform: [{ scale: 0.92 }],
  },
  selectCheckCircle: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.85)',
    backgroundColor: 'rgba(0,0,0,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectCheckCircleActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  selectCheckMark: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  multiSelectTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1100,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: 'rgba(18,18,20,0.9)',
  },
  multiSelectTopBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  multiSelectTopActionText: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '600',
  },
  multiSelectTopCount: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  multiSelectBottomWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 1100,
    alignItems: 'center',
  },
  multiSelectBottomBar: {
    width: '100%',
    maxWidth: 430,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(24,24,28,0.92)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  multiSelectBarBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    gap: 3,
  },
  multiSelectBarBtnDisabled: {
    opacity: 0.35,
  },
  multiSelectBarLabel: {
    color: colors.textPrimary,
    fontSize: 11,
    fontWeight: '500',
  },
  multiSelectOverflowCard: {
    position: 'absolute',
    right: 20,
    zIndex: 1110,
    minWidth: 185,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: 'rgba(26,26,30,0.95)',
    borderWidth: 0,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  settingsFullPageRoot: {
    zIndex: 130,
    backgroundColor: colors.bg,
  },
  settingsFullPageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  settingsFullPageBack: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsFullPageTitle: {
    color: colors.textPrimary,
    fontSize: 22,
    fontWeight: '700',
  },
  settingsFullPageScroll: {
    flex: 1,
  },
  settingsFullPageContent: {
    paddingHorizontal: 14,
    paddingTop: 6,
  },
  settingsCategoryLabel: {
    color: colors.textMuted,
    fontSize: 12.5,
    fontWeight: '600',
    paddingHorizontal: 14,
    paddingTop: 18,
    paddingBottom: 6,
  },
  settingsCardGroup: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    overflow: 'hidden',
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    gap: 12,
  },
  settingsRowTextCol: {
    flex: 1,
    minWidth: 0,
  },
  settingsRowTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '500',
  },
  settingsRowSummary: {
    color: colors.textMuted,
    fontSize: 12.5,
    marginTop: 2,
  },
  settingsRowValue: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '500',
  },
  settingsRowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginHorizontal: 18,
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
  sheetGrabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.borderStrong,
    marginTop: 10,
    marginBottom: 2,
  },
  settingsSheetClose: {
    width: 44,
    height: 44,
    borderRadius: 22,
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