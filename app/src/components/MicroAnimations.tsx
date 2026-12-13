import React, { useCallback, useEffect, useRef } from 'react';
import { Animated, Platform, View } from 'react-native';
import { motion } from '../theme/tokens';
import { prefersReducedMotion } from './SharedTransition';

/**
 * Rule 4: Scale buttons to 0.97 on press in 100ms, spring back to 1 in 150ms ease-out (no bounce).
 */
export function usePressScale() {
  const scale = useRef(new Animated.Value(1)).current;

  const onPressIn = useCallback(() => {
    if (prefersReducedMotion()) return;
    Animated.timing(scale, {
      toValue: 0.97,
      duration: 100,
      easing: motion.easing.easeOut,
      useNativeDriver: true,
    }).start();
  }, [scale]);

  const onPressOut = useCallback(() => {
    if (prefersReducedMotion()) {
      scale.setValue(1);
      return;
    }
    Animated.timing(scale, {
      toValue: 1,
      duration: motion.duration.fast,
      easing: motion.easing.easeOut,
      useNativeDriver: true,
    }).start();
  }, [scale]);

  return {
    pressStyle: { transform: [{ scale }] },
    onPressIn,
    onPressOut,
  };
}

/**
 * Rule 8: Single 1 -> 1.04 -> 1 pulse in 300ms ease-out to confirm success.
 */
export function useSuccessPulse() {
  const scale = useRef(new Animated.Value(1)).current;

  const triggerPulse = useCallback(() => {
    if (prefersReducedMotion()) return;
    scale.setValue(1);
    Animated.sequence([
      Animated.timing(scale, {
        toValue: 1.04,
        duration: 150,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: 1,
        duration: 150,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
    ]).start();
  }, [scale]);

  return {
    pulseStyle: { transform: [{ scale }] },
    triggerPulse,
  };
}

/**
 * Rule 3: Stagger list rows by 30ms (fade + translateY 4px -> 0, 200ms ease-out).
 */
export function useStaggerRow(index: number) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(prefersReducedMotion() ? 0 : 4)).current;

  useEffect(() => {
    const reduced = prefersReducedMotion();
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: reduced ? 100 : 200,
        delay: reduced ? 0 : Math.min(index, 12) * 30,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: reduced ? 100 : 200,
        delay: reduced ? 0 : Math.min(index, 12) * 30,
        easing: motion.easing.easeOut,
        useNativeDriver: true,
      }),
    ]).start();
  }, [index, opacity, translateY]);

  return {
    opacity,
    transform: [{ translateY }],
  };
}

/**
 * Rule 19: Rubber-band resistance past bounds (0.3x past limit).
 */
export function rubberBandClamp(
  value: number,
  min: number,
  max: number,
  resistance = 0.3,
): number {
  if (value < min) return min - (min - value) * resistance;
  if (value > max) return max + (value - max) * resistance;
  return value;
}

/**
 * Rule 18: Crossfade icons with scale (1 -> 0.9) + opacity + blur (0 -> 4px on web) over 180ms.
 */
export function CrossfadeIcon({
  active,
  first,
  second,
}: {
  active: boolean;
  first: React.ReactNode;
  second: React.ReactNode;
}) {
  const anim = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: active ? 1 : 0,
      duration: prefersReducedMotion() ? 100 : 180,
      easing: motion.easing.easeOut,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [active, anim]);

  const firstOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const firstScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] });
  const secondOpacity = anim;
  const secondScale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] });

  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ opacity: firstOpacity, transform: [{ scale: firstScale }] }}>
        {first}
      </Animated.View>
      <Animated.View
        style={{
          position: 'absolute',
          opacity: secondOpacity,
          transform: [{ scale: secondScale }],
        }}
      >
        {second}
      </Animated.View>
    </View>
  );
}
