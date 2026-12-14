import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { colors, motion, radii, spacing, typography } from '../theme/tokens';

export type GridSectionLike = {
  id: string;
  type: 'header' | 'row';
  title?: string;
  timestamp?: number;
  rowHeight?: number;
  photos?: { id: number }[];
};

type Props<T extends GridSectionLike> = {
  sections: T[];
  columns?: number;
  granularityLabel?: string;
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
  onPinchActiveChange?: (active: boolean) => void;
};

const keyExtractor = <T extends GridSectionLike>(item: T) => item.id;

export function ZoomableMediaGrid<T extends GridSectionLike>({
  sections,
  columns,
  granularityLabel: _granularityLabel,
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
  onPinchActiveChange,
}: Props<T>) {
  const [viewportWidth, setViewportWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [isPinchingGrid, setIsPinchingGrid] = useState(false);
  const pinchGridRef = useRef({
    active: false,
    prevDist: 0,
    progress: 0, // -1..1 continuous progress toward next (-1) or prev (+1) column step
    directionBackward: false,
    focalY: 0,
    wheelCooldown: 0,
  });
  const pinchScale = useRef(new Animated.Value(1)).current;
  const pinchTranslateY = useRef(new Animated.Value(0)).current;
  const pinchCrossOpacity = useRef(new Animated.Value(1)).current;

  const animatePinchSettle = useCallback(
    (fromScale?: number, fromOpacity?: number) => {
      if (fromScale !== undefined) pinchScale.setValue(fromScale);
      if (fromOpacity !== undefined) pinchCrossOpacity.setValue(fromOpacity);
      Animated.parallel([
        Animated.spring(pinchScale, {
          toValue: 1,
          damping: 22,
          stiffness: 240,
          mass: 0.8,
          useNativeDriver: true,
        }),
        Animated.spring(pinchTranslateY, {
          toValue: 0,
          damping: 22,
          stiffness: 240,
          mass: 0.8,
          useNativeDriver: true,
        }),
        Animated.timing(pinchCrossOpacity, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [pinchScale, pinchTranslateY, pinchCrossOpacity]
  );

  const triggerStepZoom = useCallback(
    (delta: -1 | 1, focalY?: number) => {
      const { offsets, headerTimestamps } = layoutRef.current;
      const anchorOffsetInView = focalY !== undefined ? focalY : Math.round(viewportHeightRef.current * 0.25);
      if (offsets.length > 0 && currentScrollYRef.current + anchorOffsetInView > 20) {
        const adj = Math.max(0, currentScrollYRef.current + anchorOffsetInView - contentTopPadding - headerHeight);
        let lo = 0;
        let hi = offsets.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (offsets[mid] <= adj) lo = mid;
          else hi = mid - 1;
        }
        const row = sections[lo];
        pendingAnchorRef.current = {
          photoId: row?.photos?.[0]?.id,
          timestamp: headerTimestamps[lo] || row?.timestamp,
          viewOffsetY: anchorOffsetInView,
        };
      } else {
        pendingAnchorRef.current = null;
      }
      onStepZoom(delta);
      animatePinchSettle(delta < 0 ? 0.92 : 1.08, 0.72);
    },
    [sections, contentTopPadding, headerHeight, onStepZoom, animatePinchSettle]
  );

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubberDate, setScrubberDate] = useState('');
  const listRef = useRef<any>(null);
  const scrubberY = useRef(new Animated.Value(0)).current;
  const scrubberOpacity = useRef(new Animated.Value(0)).current;
  const isScrubbingRef = useRef(false);
  const currentScrollYRef = useRef(0);
  const pendingAnchorRef = useRef<{ photoId?: number; timestamp?: number; viewOffsetY?: number } | null>(null);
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
          duration: motion.duration.base,
          easing: motion.easing.easeIn,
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
          ? (columns && columns >= 8 ? 32 : 48)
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
  }, [sections, columns, tileSize, gap, contentTopPadding, headerHeight, contentBottomPadding]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  // Restore scroll position to the anchored photo/date after a zoom-level switch
  // (mirrors Samsung Gallery's ClusterPositionFinder).
  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor) return;
    pendingAnchorRef.current = null;

    let targetIndex = -1;
    if (anchor.photoId !== undefined) {
      for (let i = 0; i < sections.length; i++) {
        const ph = sections[i].photos;
        if (ph && ph.some(p => p.id === anchor.photoId)) {
          targetIndex = i;
          break;
        }
      }
    }
    if (targetIndex < 0 && anchor.timestamp) {
      let bestDiff = Infinity;
      for (let i = 0; i < sections.length; i++) {
        const ts = layout.headerTimestamps[i];
        if (ts > 0) {
          const diff = Math.abs(ts - anchor.timestamp);
          if (diff < bestDiff) {
            bestDiff = diff;
            targetIndex = i;
          }
        }
      }
    }
    if (targetIndex >= 0 && targetIndex < layout.offsets.length) {
      const targetOffset = Math.max(
        0,
        layout.offsets[targetIndex] + contentTopPadding + headerHeight - (anchor.viewOffsetY ?? 8)
      );
      requestAnimationFrame(() => {
        listRef.current?.scrollToOffset({ offset: targetOffset, animated: false });
        currentScrollYRef.current = targetOffset;
      });
    }
  }, [columns, sections, layout, contentTopPadding, headerHeight]);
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
      currentScrollYRef.current = y;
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
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && w !== viewportWidth) setViewportWidth(w);
        if (h > 0 && h !== viewportHeight) setViewportHeight(h);
      }}
      onStartShouldSetResponderCapture={e => {
        if (e.nativeEvent.touches && e.nativeEvent.touches.length >= 2) {
          onPinchActiveChange?.(true);
          return true;
        }
        return false;
      }}
      onMoveShouldSetResponderCapture={e => {
        if (e.nativeEvent.touches && e.nativeEvent.touches.length >= 2) {
          onPinchActiveChange?.(true);
          return true;
        }
        return false;
      }}
      onTouchStart={e => {
        const t = e.nativeEvent.touches;
        if (t && t.length === 2) {
          const d = Math.hypot(t[1].pageX - t[0].pageX, t[1].pageY - t[0].pageY);
          const y0 = t[0].locationY ?? t[0].pageY ?? 0;
          const y1 = t[1].locationY ?? t[1].pageY ?? 0;
          const focalY = Number.isFinite(y0 + y1) ? (y0 + y1) * 0.5 : 0;
          pinchGridRef.current.active = true;
          pinchGridRef.current.prevDist = d;
          pinchGridRef.current.progress = 0;
          pinchGridRef.current.directionBackward = false;
          pinchGridRef.current.focalY = focalY;
          setIsPinchingGrid(true);
          onPinchActiveChange?.(true);
        }
      }}
      onTouchMove={e => {
        const t = e.nativeEvent.touches;
        if (!t || t.length < 2) return;
        const d = Math.hypot(t[1].pageX - t[0].pageX, t[1].pageY - t[0].pageY);
        const y0 = t[0].locationY ?? t[0].pageY ?? 0;
        const y1 = t[1].locationY ?? t[1].pageY ?? 0;
        const focalY = Number.isFinite(y0 + y1) ? (y0 + y1) * 0.5 : pinchGridRef.current.focalY;
        if (!pinchGridRef.current.active || pinchGridRef.current.prevDist <= 0) {
          pinchGridRef.current.active = true;
          pinchGridRef.current.prevDist = d;
          pinchGridRef.current.progress = 0;
          pinchGridRef.current.directionBackward = false;
          pinchGridRef.current.focalY = focalY;
          setIsPinchingGrid(true);
          return;
        }

        // Mirror Samsung Gallery MultiDepthPinchAnimationHandler.updateNextProgress:
        // normalize finger span delta by (listWidth / 2.5), clamped per frame to [-0.2, 0.2].
        const normSpan = Math.max(120, (viewportWidth || 360) / 2.5);
        const deltaProgress = Math.max(-0.2, Math.min(0.2, (d - pinchGridRef.current.prevDist) / normSpan));
        pinchGridRef.current.prevDist = d;
        pinchGridRef.current.focalY = focalY;

        const prevProgress = pinchGridRef.current.progress;
        let nextProgress = prevProgress + deltaProgress;
        pinchGridRef.current.directionBackward =
          prevProgress > 0 ? nextProgress < prevProgress : nextProgress > prevProgress;

        // Crossing +/- 1.0 commits a column step and carries over fractional remainder
        // so continuous pinches glide across multiple column depths without lifting fingers.
        if (nextProgress >= 1) {
          nextProgress -= 1;
          pinchGridRef.current.progress = nextProgress;
          triggerStepZoom(-1, focalY);
          return;
        }
        if (nextProgress <= -1) {
          nextProgress += 1;
          pinchGridRef.current.progress = nextProgress;
          triggerStepZoom(1, focalY);
          return;
        }

        pinchGridRef.current.progress = nextProgress;
        const absP = Math.abs(nextProgress);
        const targetScale = 1 + nextProgress * 0.14;
        const viewH = viewportHeight || 640;
        const focalShift = (focalY - viewH * 0.5) * (1 - targetScale);
        pinchScale.setValue(targetScale);
        pinchTranslateY.setValue(focalShift);
        pinchCrossOpacity.setValue(1 - absP * 0.26);
      }}
      onTouchEnd={e => {
        if ((!e.nativeEvent.touches || e.nativeEvent.touches.length < 2) && pinchGridRef.current.active) {
          const { progress, directionBackward, focalY } = pinchGridRef.current;
          const absP = Math.abs(progress);
          pinchGridRef.current.active = false;
          pinchGridRef.current.progress = 0;
          setIsPinchingGrid(false);
          onPinchActiveChange?.(false);

          // Mirror MultiDepthPinchAnimationHandler.needRecoverColumn:
          // commit if >= 0.2 forward (or >= 0.8 even when reversing); otherwise snap back.
          const shouldRecover = absP < 0.2 || (directionBackward && absP < 0.8);
          if (shouldRecover) {
            animatePinchSettle();
          } else {
            triggerStepZoom(progress > 0 ? -1 : 1, focalY);
          }
        }
      }}
      onTouchCancel={() => {
        if (pinchGridRef.current.active) {
          pinchGridRef.current.active = false;
          pinchGridRef.current.progress = 0;
          setIsPinchingGrid(false);
          onPinchActiveChange?.(false);
          animatePinchSettle();
        }
      }}
      {...(Platform.OS === 'web'
        ? ({
            onWheel: (e: any) => {
              if (!e?.ctrlKey) return;
              e.preventDefault?.();
              const now = Date.now();
              if (now - pinchGridRef.current.wheelCooldown < 240) return;
              if (Math.abs(e.deltaY) < 4) return;
              pinchGridRef.current.wheelCooldown = now;
              triggerStepZoom(e.deltaY < 0 ? -1 : 1);
            },
          } as any)
        : {})}
    >
      <Animated.View
        style={{
          flex: 1,
          opacity: Animated.multiply(gridPinchOpacity, pinchCrossOpacity),
          transform: [{ translateY: pinchTranslateY }, { scale: pinchScale }],
        }}
      >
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
            <View style={styles.scrubberThumbBar} />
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
    paddingRight: 4,
  },
  scrubberThumbBar: {
    width: 3,
    height: 20,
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
