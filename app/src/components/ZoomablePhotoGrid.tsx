import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { colors, radii, spacing, typography } from '../theme/tokens';

export type GridSectionLike = {
  id: string;
  type: 'header' | 'row';
  title?: string;
  timestamp?: number;
  rowHeight?: number;
};

type Props<T extends GridSectionLike> = {
  sections: T[];
  tileSize: number;
  gap: number;
  gridPinchOpacity: Animated.Value;
  onStepZoom: (delta: -1 | 1) => void;
  renderItem: ({ item }: { item: T }) => React.ReactElement | null;
  formatScrubberDate: (ts: number | undefined, fallbackTitle: string) => string;
  contentContainerStyle?: StyleProp<ViewStyle>;
  contentTopPadding?: number;
  contentBottomPadding?: number;
  headerHeight?: number;
  scrubberTopOffset: number;
  scrubberBottomOffset: number;
  ListHeaderComponent?: React.ReactElement | null;
  ListEmptyComponent?: React.ReactElement | null;
  onScrollY?: Animated.Value;
  onScrollBeginDrag?: () => void;
  onMomentumScrollBegin?: () => void;
  onScrollEndDrag?: () => void;
  onMomentumScrollEnd?: () => void;
};

const keyExtractor = <T extends GridSectionLike>(item: T) => item.id;

export function ZoomablePhotoGrid<T extends GridSectionLike>({
  sections,
  tileSize,
  gap,
  gridPinchOpacity,
  onStepZoom,
  renderItem,
  formatScrubberDate,
  contentContainerStyle,
  contentTopPadding = 0,
  contentBottomPadding = 24,
  headerHeight = 0,
  scrubberTopOffset,
  scrubberBottomOffset,
  ListHeaderComponent,
  ListEmptyComponent,
  onScrollY,
  onScrollBeginDrag,
  onMomentumScrollBegin,
  onScrollEndDrag,
  onMomentumScrollEnd,
}: Props<T>) {
  const [viewportHeight, setViewportHeight] = useState(0);
  const [isPinchingGrid, setIsPinchingGrid] = useState(false);
  const pinchGridRef = useRef({ active: false, startDist: 0, wheelCooldown: 0 });

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubberDate, setScrubberDate] = useState('');
  const listRef = useRef<any>(null);
  const scrubberY = useRef(new Animated.Value(0)).current;
  const scrubberOpacity = useRef(new Animated.Value(0)).current;
  const isScrubbingRef = useRef(false);
  const currentScrubberYRef = useRef(0);
  const startScrubberYRef = useRef(0);
  const lastScrubberDateRef = useRef('');
  const scrubberVisibleRef = useRef(false);
  const scrubberHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrubberTrackHeight = Math.max(
    120,
    viewportHeight - scrubberTopOffset - scrubberBottomOffset - 42
  );
  const scrubberTrackRef = useRef(scrubberTrackHeight);
  scrubberTrackRef.current = scrubberTrackHeight;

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

  const layout = useMemo(() => {
    const offsets = new Array<number>(sections.length);
    const lengths = new Array<number>(sections.length);
    const headerTitles = new Array<string>(sections.length);
    const headerTimestamps = new Array<number>(sections.length);
    const yearOffsets: { year: number; offsetY: number }[] = [];
    const seenYears = new Set<number>();
    let y = 0;
    let currentHeader = '';
    let currentTs = 0;
    for (let i = 0; i < sections.length; i++) {
      const it = sections[i];
      if (it.type === 'header') {
        currentHeader = it.title || '';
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
          : Math.round((it.rowHeight ?? tileSize) + gap);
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
      totalHeight: y + contentTopPadding + headerHeight + contentBottomPadding,
    };
  }, [sections, tileSize, gap, contentTopPadding, headerHeight, contentBottomPadding]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const viewportHeightRef = useRef(viewportHeight);
  viewportHeightRef.current = viewportHeight;
  const formatRef = useRef(formatScrubberDate);
  formatRef.current = formatScrubberDate;

  const scrubberYearMarkers = useMemo(() => {
    const maxScroll = Math.max(1, layout.totalHeight - viewportHeight);
    if (maxScroll <= 1 || layout.yearOffsets.length === 0) return [];
    const markers: { year: number; top: number }[] = [];
    const MIN_YEAR_GAP = 26;
    let lastTop = -MIN_YEAR_GAP;
    for (const item of layout.yearOffsets) {
      const scrollTarget =
        item.offsetY === 0 ? 0 : item.offsetY + contentTopPadding + headerHeight;
      const ratio = Math.max(0, Math.min(1, scrollTarget / maxScroll));
      const top = ratio * scrubberTrackHeight;
      if (top - lastTop >= MIN_YEAR_GAP) {
        markers.push({ year: item.year, top });
        lastTop = top;
      }
    }
    return markers;
  }, [layout, viewportHeight, scrubberTrackHeight, contentTopPadding, headerHeight]);

  const getDateAtScrollOffset = useCallback(
    (offsetY: number): string => {
      const { offsets, headerTitles, headerTimestamps } = layoutRef.current;
      if (offsets.length === 0) return '';
      const adj = Math.max(0, offsetY - contentTopPadding - headerHeight);
      let lo = 0;
      let hi = offsets.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (offsets[mid] <= adj) lo = mid;
        else hi = mid - 1;
      }
      return formatRef.current(headerTimestamps[lo], headerTitles[lo] || '');
    },
    [contentTopPadding, headerHeight]
  );

  const handleScrollListener = useCallback(
    (e: any) => {
      if (isScrubbingRef.current) return;
      const y = e?.nativeEvent?.contentOffset?.y ?? 0;
      const maxScroll = Math.max(
        1,
        layoutRef.current.totalHeight - viewportHeightRef.current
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
    [scrubberY, scrubberOpacity, scheduleScrubberHide]
  );

  const onScroll = useMemo(() => {
    if (onScrollY) {
      return Animated.event([{ nativeEvent: { contentOffset: { y: onScrollY } } }], {
        useNativeDriver: Platform.OS !== 'web',
        listener: handleScrollListener,
      });
    }
    return handleScrollListener;
  }, [onScrollY, handleScrollListener]);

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
            layoutRef.current.totalHeight - viewportHeightRef.current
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
            layoutRef.current.totalHeight - viewportHeightRef.current
          );
          const scrollOffset = (nextY / trackH) * maxScroll;
          listRef.current?.scrollToOffset({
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

  const getItemLayout = useCallback(
    (_: ArrayLike<T> | null | undefined, index: number) => ({
      length: layout.lengths[index] ?? 0,
      offset: layout.offsets[index] ?? 0,
      index,
    }),
    [layout]
  );

  return (
    <View
      style={styles.container}
      onLayout={e => {
        const h = e.nativeEvent.layout.height;
        if (h > 0 && h !== viewportHeight) setViewportHeight(h);
      }}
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
          onStepZoom(-1);
          pinchGridRef.current.startDist = d;
        } else if (ratio < 0.83) {
          onStepZoom(1);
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
              onStepZoom(e.deltaY < 0 ? -1 : 1);
            },
          } as any)
        : {})}
    >
      <Animated.View style={{ flex: 1, opacity: gridPinchOpacity }}>
        <Animated.FlatList<T>
          ref={listRef}
          data={sections as any}
          keyExtractor={keyExtractor}
          getItemLayout={getItemLayout}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!isPinchingGrid}
          onScroll={onScroll}
          onScrollBeginDrag={onScrollBeginDrag}
          onMomentumScrollBegin={onMomentumScrollBegin}
          onScrollEndDrag={onScrollEndDrag}
          onMomentumScrollEnd={onMomentumScrollEnd}
          scrollEventThrottle={16}
          overScrollMode="always"
          contentContainerStyle={contentContainerStyle}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={3}
          updateCellsBatchingPeriod={30}
          removeClippedSubviews={Platform.OS === 'android'}
          ListHeaderComponent={ListHeaderComponent}
          ListEmptyComponent={ListEmptyComponent}
          renderItem={renderItem}
        />
      </Animated.View>

      {viewportHeight > 0 && layout.totalHeight > viewportHeight * 1.25 && (
        <Animated.View
          style={[
            styles.scrubberTrack,
            {
              top: scrubberTopOffset,
              bottom: scrubberBottomOffset,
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
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
});
