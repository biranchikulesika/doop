import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Platform,
  StyleProp,
  View,
  ViewStyle,
} from 'react-native';

export type SharedRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
};

/**
 * Glide-style morphing curve: cubic-bezier(0.32, 0.72, 0, 1)
 * Fast, responsive start with a long, controlled settle.
 */
export const MORPH_EASING = Easing.bezier(0.22, 1, 0.36, 1);
export const CARD_MORPH_DURATION = 250;
export const OVERLAY_MORPH_DURATION = 200;
export const OVERLAY_EXIT_DURATION = 160; // 20% shorter than 200ms entrance
export const REDUCED_MOTION_DURATION = 100;

export function prefersReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Measure a DOM element (web) or RN View ref (native) in window coordinates.
 */
export function measureElementRect(
  target: any,
  borderRadius = 16,
): Promise<SharedRect | null> {
  return new Promise(resolve => {
    if (!target) {
      resolve(null);
      return;
    }
    if (Platform.OS === 'web') {
      const el = target?.getBoundingClientRect ? target : target?.currentTarget;
      if (el && typeof el.getBoundingClientRect === 'function') {
        const r = el.getBoundingClientRect();
        resolve({
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          borderRadius,
        });
        return;
      }
    }
    if (typeof target.measureInWindow === 'function') {
      target.measureInWindow((x: number, y: number, width: number, height: number) => {
        if (width > 0 && height > 0) {
          resolve({ x, y, width, height, borderRadius });
        } else {
          resolve(null);
        }
      });
      return;
    }
    resolve(null);
  });
}

/**
 * Run a state transition using the browser View Transitions API when available,
 * falling back to immediate execution (paired with FLIP animation).
 */
export function runWithViewTransition(update: () => void): void {
  if (
    Platform.OS === 'web' &&
    typeof document !== 'undefined' &&
    typeof (document as any).startViewTransition === 'function' &&
    !prefersReducedMotion()
  ) {
    try {
      (document as any).startViewTransition(() => {
        update();
      });
      return;
    } catch {
      // Fall through to standard update + FLIP
    }
  }
  update();
}

/**
 * Reusable SharedElement wrapper.
 * On web, attaches `view-transition-name` so `document.startViewTransition`
 * automatically morphs matching elements (e.g. `person-card-123`, `person-img-123`).
 *
 * Usage:
 *   <SharedElement name={`person-card-${person.id}`}>
 *     <Card />
 *   </SharedElement>
 */
export function SharedElement({
  name,
  style,
  children,
}: {
  name: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const webStyle =
    Platform.OS === 'web' ? ({ viewTransitionName: name } as any) : undefined;
  return <View style={[style, webStyle]}>{children}</View>;
}

/**
 * FLIP morph hook for Card -> Fullscreen Detail Page transitions.
 * Animates ONLY `transform` (translateX, translateY, scale) and `opacity`.
 * Supports exact reverse animation on Back.
 */
export function useSharedCardTransition(
  isOpen: boolean,
  sourceRect: SharedRect | null,
) {
  const progress = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(0)).current;
  const contentTranslateY = useRef(new Animated.Value(12)).current;
  const [isClosing, setIsClosing] = useState(false);

  const { width: winW, height: winH } = Dimensions.get('window');
  const reduced = prefersReducedMotion();
  const duration = reduced ? REDUCED_MOTION_DURATION : CARD_MORPH_DURATION;

  useEffect(() => {
    if (!isOpen) return;
    setIsClosing(false);
    progress.setValue(0);
    contentOpacity.setValue(0);
    contentTranslateY.setValue(reduced ? 0 : 12);

    Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: MORPH_EASING,
      useNativeDriver: true,
    }).start();

    // Staggered detail content reveal: 80ms delay, 300ms fade + slide up
    Animated.parallel([
      Animated.timing(contentOpacity, {
        toValue: 1,
        duration: reduced ? REDUCED_MOTION_DURATION : 300,
        delay: reduced ? 0 : 80,
        easing: MORPH_EASING,
        useNativeDriver: true,
      }),
      Animated.timing(contentTranslateY, {
        toValue: 0,
        duration: reduced ? REDUCED_MOTION_DURATION : 300,
        delay: reduced ? 0 : 80,
        easing: MORPH_EASING,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isOpen, duration, reduced, progress, contentOpacity, contentTranslateY]);

  const closeWithReverseMorph = useCallback(
    (onDone: () => void) => {
      if (isClosing) return;
      setIsClosing(true);
      Animated.parallel([
        Animated.timing(contentOpacity, {
          toValue: 0,
          duration: reduced ? REDUCED_MOTION_DURATION : 160,
          easing: MORPH_EASING,
          useNativeDriver: true,
        }),
        Animated.timing(progress, {
          toValue: 0,
          duration,
          easing: MORPH_EASING,
          useNativeDriver: true,
        }),
      ]).start(() => {
        setIsClosing(false);
        onDone();
      });
    },
    [isClosing, duration, reduced, progress, contentOpacity]
  );

  // Compute FLIP invert transform from sourceRect -> full viewport
  const startScaleX = sourceRect && winW > 0 ? Math.max(0.15, sourceRect.width / winW) : 0.92;
  const startScaleY = sourceRect && winH > 0 ? Math.max(0.15, sourceRect.height / winH) : 0.92;
  const startScale = Math.min(startScaleX, startScaleY);
  const startTX = sourceRect
    ? sourceRect.x + sourceRect.width / 2 - winW / 2
    : 0;
  const startTY = sourceRect
    ? sourceRect.y + sourceRect.height / 2 - winH / 2
    : 24;

  const containerStyle = reduced
    ? {
        opacity: progress,
      }
    : {
        opacity: progress.interpolate({
          inputRange: [0, 0.15, 1],
          outputRange: [0.6, 1, 1],
        }),
        transform: [
          {
            translateX: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [startTX, 0],
            }),
          },
          {
            translateY: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [startTY, 0],
            }),
          },
          {
            scale: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [startScale, 1],
            }),
          },
        ],
      };

  const contentStyle = {
    opacity: contentOpacity,
    transform: [{ translateY: contentTranslateY }],
  };

  return {
    containerStyle,
    contentStyle,
    closeWithReverseMorph,
  };
}

/**
 * Origin-aware overlay morph hook for Menus / Modals / Drawers.
 * Expands outward from the trigger button's center (scale 0.85 -> 1, opacity 0.8 -> 1)
 * over 350ms with cubic-bezier(0.32, 0.72, 0, 1), and reverses back on close.
 */
export function useOriginOverlay(
  isOpen: boolean,
  triggerRect: SharedRect | null,
) {
  const anim = useRef(new Animated.Value(0)).current;
  const { width: winW, height: winH } = Dimensions.get('window');
  const reduced = prefersReducedMotion();
  const duration = reduced ? REDUCED_MOTION_DURATION : OVERLAY_MORPH_DURATION;
  const exitDuration = reduced ? REDUCED_MOTION_DURATION : OVERLAY_EXIT_DURATION;

  useEffect(() => {
    if (!isOpen) return;
    anim.setValue(0);
    Animated.timing(anim, {
      toValue: 1,
      duration,
      easing: MORPH_EASING,
      useNativeDriver: true,
    }).start();
  }, [isOpen, duration, anim]);

  const closeOverlay = useCallback(
    (onDone: () => void) => {
      Animated.timing(anim, {
        toValue: 0,
        duration: exitDuration,
        easing: MORPH_EASING,
        useNativeDriver: true,
      }).start(() => onDone());
    },
    [anim, exitDuration]
  );

  const offsetX = triggerRect
    ? (triggerRect.x + triggerRect.width / 2 - winW / 2) * 0.15
    : 0;
  const offsetY = triggerRect
    ? (triggerRect.y + triggerRect.height / 2 - winH / 2) * 0.15
    : 0;

  const overlayStyle = reduced
    ? { opacity: anim }
    : {
        opacity: anim,
        transform: [
          {
            translateX: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [offsetX, 0],
            }),
          },
          {
            translateY: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [offsetY, 0],
            }),
          },
          {
            scale: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [0.95, 1],
            }),
          },
        ],
      };

  return { overlayStyle, closeOverlay };
}
