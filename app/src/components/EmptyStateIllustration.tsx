import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme/tokens';
import {
  IconAlbums,
  IconDelete,
  IconHeart,
  IconPeople,
  IconPictures,
  IconSearch,
  IconVideo,
} from './Icons';

export type EmptyVariant =
  | 'pictures'
  | 'people'
  | 'albums'
  | 'search'
  | 'trash'
  | 'favorites'
  | 'videos';

type Props = {
  variant: EmptyVariant;
  size?: number;
};

const VARIANT_ICON: Record<
  EmptyVariant,
  React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>
> = {
  pictures: IconPictures,
  people: IconPeople,
  albums: IconAlbums,
  search: IconSearch,
  trash: IconDelete,
  favorites: IconHeart,
  videos: IconVideo,
};

/**
 * Static empty-state badge reusing the app's existing icon set.
 */
export function EmptyStateIllustration({ variant, size = 80 }: Props) {
  const Icon = VARIANT_ICON[variant];
  const iconSize = Math.round(size * 0.44);

  return (
    <View
      style={[
        styles.badge,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
        },
      ]}
    >
      <Icon size={iconSize} color={colors.textMuted} strokeWidth={1.6} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    marginBottom: 16,
  },
});
