import React from 'react';
import { colors, iconSizes } from '../theme/tokens';

export type IconTone =
  | 'primary'
  | 'secondary'
  | 'muted'
  | 'accent'
  | 'danger'
  | 'onAccent'
  | 'onLight';

export type IconSizeToken = keyof typeof iconSizes;

const TONE_COLORS: Record<IconTone, string> = {
  primary: colors.textPrimary,
  secondary: colors.textSecondary,
  muted: colors.textMuted,
  accent: colors.accent,
  danger: colors.danger,
  onAccent: colors.onAccent,
  onLight: colors.onLight,
};

export type AppIconComponent = React.ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
  filled?: boolean;
}>;

export type AppIconProps = {
  icon: AppIconComponent;
  size?: IconSizeToken | number;
  tone?: IconTone;
  strokeWidth?: number;
  filled?: boolean;
};

export const AppIcon = React.memo(function AppIcon({
  icon: IconComponent,
  size = 'md',
  tone = 'primary',
  strokeWidth,
  filled,
}: AppIconProps) {
  const resolvedSize = typeof size === 'number' ? size : iconSizes[size];
  return (
    <IconComponent
      size={resolvedSize}
      color={TONE_COLORS[tone]}
      strokeWidth={strokeWidth}
      filled={filled}
    />
  );
});
