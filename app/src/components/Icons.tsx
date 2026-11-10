import React from 'react';
import { Platform, View } from 'react-native';

type IconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
  filled?: boolean;
};

function createSvgIcon(
  svgContent: (color: string, strokeWidth: number, filled: boolean) => React.ReactNode,
  nativeFallback: (color: string, size: number, filled: boolean) => React.ReactNode
) {
  return function Icon({ size = 20, color = '#ffffff', strokeWidth = 2, filled = false }: IconProps) {
    if (Platform.OS === 'web') {
      return (
        // @ts-ignore - svg works directly in react-native-web (react-dom)
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill={filled ? color : 'none'}
          stroke={filled ? 'none' : color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ display: 'inline-block', verticalAlign: 'middle' }}
        >
          {svgContent(color, strokeWidth, filled)}
        </svg>
      );
    }
    return (
      <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
        {nativeFallback(color, size, filled)}
      </View>
    );
  };
}

export const IconPictures = createSvgIcon(
  () => (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" ry="3" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.85, borderWidth: 2, borderColor: color, borderRadius: 4, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.25, height: size * 0.25, borderRadius: size * 0.15, backgroundColor: color, position: 'absolute', top: 2, left: 3 }} />
    </View>
  )
);

export const IconPeople = createSvgIcon(
  () => (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  (color, size) => (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.45, height: size * 0.45, borderRadius: size * 0.25, borderWidth: 2, borderColor: color }} />
      <View style={{ width: size * 0.8, height: size * 0.35, borderTopLeftRadius: size * 0.2, borderTopRightRadius: size * 0.2, borderWidth: 2, borderColor: color, borderBottomWidth: 0, marginTop: 1 }} />
    </View>
  )
);

export const IconPerson = createSvgIcon(
  () => (
    <>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  (color, size) => (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: size * 0.5, height: size * 0.5, borderRadius: size * 0.25, borderWidth: 2, borderColor: color }} />
      <View style={{ width: size * 0.8, height: size * 0.35, borderTopLeftRadius: size * 0.2, borderTopRightRadius: size * 0.2, borderWidth: 2, borderColor: color, borderBottomWidth: 0, marginTop: 1 }} />
    </View>
  )
);

export const IconAlbums = createSvgIcon(
  () => (
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.8, borderWidth: 2, borderColor: color, borderRadius: 3 }}>
      <View style={{ width: size * 0.4, height: 3, backgroundColor: color, position: 'absolute', top: -3, left: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
    </View>
  )
);

export const IconMenu = createSvgIcon(
  () => (
    <>
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.7, justifyContent: 'space-between' }}>
      <View style={{ width: '100%', height: 2, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: '100%', height: 2, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: '100%', height: 2, backgroundColor: color, borderRadius: 1 }} />
    </View>
  )
);

export const IconSearch = createSvgIcon(
  () => (
    <>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.65, height: size * 0.65, borderRadius: size * 0.35, borderWidth: 2, borderColor: color, position: 'absolute', top: 1, left: 1 }} />
      <View style={{ width: size * 0.35, height: 2, backgroundColor: color, position: 'absolute', bottom: 3, right: 1, transform: [{ rotate: '45deg' }] }} />
    </View>
  )
);

export const IconClose = createSvgIcon(
  () => (
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.8, height: 2, backgroundColor: color, position: 'absolute', transform: [{ rotate: '45deg' }] }} />
      <View style={{ width: size * 0.8, height: 2, backgroundColor: color, position: 'absolute', transform: [{ rotate: '-45deg' }] }} />
    </View>
  )
);

export const IconBack = createSvgIcon(
  () => (
    <polyline points="15 18 9 12 15 6" />
  ),
  (color, size) => (
    <View style={{ width: size * 0.5, height: size * 0.5, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: color, transform: [{ rotate: '45deg' }] }} />
  )
);

export const IconStar = createSvgIcon(
  (color, _sw, filled) => (
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill={filled ? color : 'none'} stroke={color} />
  ),
  (color, size, filled) => (
    <View
      style={{
        width: size * 0.6,
        height: size * 0.6,
        borderRadius: size * 0.3,
        backgroundColor: filled ? color : 'transparent',
        borderWidth: filled ? 0 : 1.5,
        borderColor: '#777c86',
      }}
    />
  )
);

export const IconCamera = createSvgIcon(
  () => (
    <>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.75, borderWidth: 2, borderColor: color, borderRadius: 4, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.35, height: size * 0.35, borderRadius: size * 0.2, borderWidth: 2, borderColor: color }} />
    </View>
  )
);

export const IconLandscape = createSvgIcon(
  () => (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.8, borderWidth: 2, borderColor: color, borderRadius: 3 }} />
  )
);

export const IconSparkles = createSvgIcon(
  () => (
    <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
  ),
  (color, size) => (
    <View style={{ width: size * 0.5, height: size * 0.5, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
  )
);

;export const IconHeart = createSvgIcon(
  (color, _sw, filled) => (
    <path
      d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"
      fill={filled ? color : 'none'}
      stroke={color}
      strokeWidth={2}
      strokeLinejoin="round"
    />
  ),
  (color, size) => (
    <View style={{ width: size, height: size }}>
      {/* Two lobes */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.02,
          top: size * 0.06,
          width: size * 0.5,
          height: size * 0.5,
          borderRadius: size * 0.25,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.48,
          top: size * 0.06,
          width: size * 0.5,
          height: size * 0.5,
          borderRadius: size * 0.25,
          backgroundColor: color,
        }}
      />
      {/* Point */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: size * 0.2,
          width: 0,
          height: 0,
          borderLeftWidth: size * 0.5,
          borderRightWidth: size * 0.5,
          borderTopWidth: size * 0.62,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderTopColor: color,
        }}
      />
    </View>
  )
);

export const IconShare = createSvgIcon(
  () => (
    <>
      <circle cx="18" cy="5" r="2.6" />
      <circle cx="6" cy="12" r="2.6" />
      <circle cx="18" cy="19" r="2.6" />
      <line x1="8.3" y1="13.4" x2="15.7" y2="17.6" />
      <line x1="15.7" y1="6.4" x2="8.3" y2="10.6" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size }}>
      {/* Connectors first so the node dots paint over their ends. */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.17,
          top: size * 0.33 - 1,
          width: size * 0.66,
          height: 2,
          backgroundColor: color,
          borderRadius: 1,
          transform: [{ rotate: '-28deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.17,
          top: size * 0.67 - 1,
          width: size * 0.66,
          height: 2,
          backgroundColor: color,
          borderRadius: 1,
          transform: [{ rotate: '28deg' }],
        }}
      />
      <View style={{ position: 'absolute', left: size * 0.07, top: size * 0.39, width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11, backgroundColor: color }} />
      <View style={{ position: 'absolute', left: size * 0.71, top: size * 0.05, width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11, backgroundColor: color }} />
      <View style={{ position: 'absolute', left: size * 0.71, top: size * 0.73, width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11, backgroundColor: color }} />
    </View>
  )
);

export const IconDelete = createSvgIcon(
  () => (
    <>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size }}>
      {/* Handle */}
      <View style={{ position: 'absolute', left: size * 0.42, top: size * 0.13, width: size * 0.16, height: 2, backgroundColor: color, borderRadius: 1 }} />
      {/* Lid */}
      <View style={{ position: 'absolute', left: size * 0.17, top: size * 0.2, width: size * 0.66, height: 2, backgroundColor: color, borderRadius: 1 }} />
      {/* Bin body */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.27,
          top: size * 0.29,
          width: size * 0.46,
          height: size * 0.5,
          borderLeftWidth: 2,
          borderRightWidth: 2,
          borderBottomWidth: 2,
          borderColor: color,
          borderBottomLeftRadius: size * 0.08,
          borderBottomRightRadius: size * 0.08,
        }}
      />
      {/* Ribs */}
      <View style={{ position: 'absolute', left: size * 0.41, top: size * 0.4, width: 2, height: size * 0.24, backgroundColor: color }} />
      <View style={{ position: 'absolute', left: size * 0.57, top: size * 0.4, width: 2, height: size * 0.24, backgroundColor: color }} />
    </View>
  )
);

/** Vertical three-dot overflow menu. */
export const IconMoreVertical = createSvgIcon(
  color => (
    <>
      <circle cx="12" cy="5" r="1.8" fill={color} stroke="none" />
      <circle cx="12" cy="12" r="1.8" fill={color} stroke="none" />
      <circle cx="12" cy="19" r="1.8" fill={color} stroke="none" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.18, height: size * 0.18, borderRadius: size * 0.09, backgroundColor: color, marginBottom: size * 0.12 }} />
      <View style={{ width: size * 0.18, height: size * 0.18, borderRadius: size * 0.09, backgroundColor: color, marginBottom: size * 0.12 }} />
      <View style={{ width: size * 0.18, height: size * 0.18, borderRadius: size * 0.09, backgroundColor: color }} />
    </View>
  )
);

export const IconMic = createSvgIcon(
  () => (
    <>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View
        style={{
          width: size * 0.36,
          height: size * 0.56,
          borderRadius: size * 0.18,
          borderWidth: 1.8,
          borderColor: color,
        }}
      />
      <View
        style={{
          width: size * 0.62,
          height: size * 0.34,
          borderBottomLeftRadius: size * 0.31,
          borderBottomRightRadius: size * 0.31,
          borderWidth: 1.8,
          borderColor: color,
          borderTopWidth: 0,
          position: 'absolute',
          top: size * 0.32,
        }}
      />
      <View
        style={{
          width: 2,
          height: size * 0.2,
          backgroundColor: color,
          position: 'absolute',
          bottom: 1,
        }}
      />
    </View>
  )
);

export const IconArrowUp = createSvgIcon(
  () => (
    <>
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="5 12 12 5 19 12" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View
        style={{
          width: size * 0.44,
          height: size * 0.44,
          borderTopWidth: 2,
          borderLeftWidth: 2,
          borderColor: color,
          transform: [{ rotate: '45deg' }],
          position: 'absolute',
          top: size * 0.16,
        }}
      />
      <View
        style={{
          width: 2,
          height: size * 0.52,
          backgroundColor: color,
          position: 'absolute',
          bottom: size * 0.14,
        }}
      />
    </View>
  )
);
