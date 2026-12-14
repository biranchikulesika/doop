import React from 'react';
import { Platform, View } from 'react-native';
import Svg, { Path, Circle, Ellipse, Rect } from 'react-native-svg';

import { colors } from '../theme/tokens';

type IconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
  filled?: boolean;
};

function toRnSvg(
  node: React.ReactNode,
  defaults: {
    fill: string;
    stroke: string;
    strokeWidth: number;
  },
  keyPrefix = 'svg'
): React.ReactNode {
  return React.Children.map(node, (child, idx) => {
    if (!React.isValidElement(child)) return child;
    const props = (child.props ?? {}) as Record<string, any>;
    const key = child.key ?? `${keyPrefix}-${idx}`;
    if (child.type === React.Fragment) {
      return (
        <React.Fragment key={key}>
          {toRnSvg(props.children, defaults, String(key))}
        </React.Fragment>
      );
    }
    const common = {
      ...props,
      key,
      fill: props.fill ?? defaults.fill,
      stroke: props.stroke ?? defaults.stroke,
      strokeWidth: props.strokeWidth ?? defaults.strokeWidth,
      strokeLinecap: props.strokeLinecap ?? 'round',
      strokeLinejoin: props.strokeLinejoin ?? 'round',
    };
    if (child.type === 'path') return <Path {...common} />;
    if (child.type === 'circle') return <Circle {...common} />;
    if (child.type === 'ellipse') return <Ellipse {...common} />;
    if (child.type === 'rect') return <Rect {...common} />;
    return child;
  });
}

function createSvgIcon(
  svgContent: (color: string, strokeWidth: number, filled: boolean) => React.ReactNode,
  _nativeFallback: (color: string, size: number, filled: boolean) => React.ReactNode
) {
  return function Icon({ size = 20, color = colors.textPrimary, strokeWidth = 1.6, filled = false }: IconProps) {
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
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={filled ? color : 'none'}
      >
        {toRnSvg(svgContent(color, strokeWidth, filled), {
          fill: filled ? color : 'none',
          stroke: filled ? 'none' : color,
          strokeWidth,
        })}
      </Svg>
    );
  };
}

export const IconPictures = createSvgIcon(
  (color, _sw, filled) =>
    filled ? (
      <>
        <path
          d="M18 8C18 9.10457 17.1046 10 16 10C14.8954 10 14 9.10457 14 8C14 6.89543 14.8954 6 16 6C17.1046 6 18 6.89543 18 8Z"
          fill={color}
        />
        <path
          d="M11.9426 1.25H12.0574C14.3658 1.24999 16.1748 1.24998 17.5863 1.43975C19.031 1.63399 20.1711 2.03933 21.0659 2.93414C21.9607 3.82895 22.366 4.96897 22.5603 6.41371C22.75 7.82519 22.75 9.63423 22.75 11.9426V12.0309C22.75 13.9397 22.75 15.5023 22.6463 16.7745C22.5422 18.0531 22.3287 19.1214 21.8509 20.0087C21.6401 20.4001 21.3812 20.7506 21.0659 21.0659C20.1711 21.9607 19.031 22.366 17.5863 22.5603C16.1748 22.75 14.3658 22.75 12.0574 22.75H11.9426C9.63423 22.75 7.82519 22.75 6.41371 22.5603C4.96897 22.366 3.82895 21.9607 2.93414 21.0659C2.14086 20.2726 1.7312 19.2852 1.51335 18.0604C1.29935 16.8573 1.2602 15.3603 1.25207 13.5015C1.25 13.0287 1.25 12.5286 1.25 12.001V11.9426C1.24999 9.63424 1.24998 7.82519 1.43975 6.41371C1.63399 4.96897 2.03933 3.82895 2.93414 2.93414C3.82895 2.03933 4.96897 1.63399 6.41371 1.43975C7.82519 1.24998 9.63424 1.24999 11.9426 1.25ZM6.61358 2.92637C5.33517 3.09825 4.56445 3.42514 3.9948 3.9948C3.42514 4.56445 3.09825 5.33517 2.92637 6.61358C2.75159 7.91356 2.75 9.62178 2.75 12C2.75 12.2905 2.75 12.5715 2.75034 12.8435L3.75148 11.9675C4.66275 11.1702 6.03617 11.2159 6.89238 12.0721L11.1821 16.3618C11.8693 17.0491 12.9511 17.1428 13.7463 16.5839L14.0445 16.3744C15.1887 15.5702 16.7368 15.6634 17.7764 16.599L20.6068 19.1463C20.8917 18.548 21.0609 17.7618 21.1513 16.6527C21.2494 15.4482 21.25 13.9459 21.25 12C21.25 9.62178 21.2484 7.91356 21.0736 6.61358C20.9018 5.33517 20.5749 4.56445 20.0052 3.9948C19.4355 3.42514 18.6648 3.09825 17.3864 2.92637C16.0864 2.75159 14.3782 2.75 12 2.75C9.62178 2.75 7.91356 2.75159 6.61358 2.92637Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill={color}
        />
      </>
    ) : (
      <>
        <path d="M12 22C7.28595 22 4.92893 22 3.46447 20.5355C2 19.0711 2 16.714 2 12C2 7.28595 2 4.92893 3.46447 3.46447C4.92893 2 7.28595 2 12 2C16.714 2 19.0711 2 20.5355 3.46447C22 4.92893 22 7.28595 22 12C22 16.714 22 19.0711 20.5355 20.5355C19.0711 22 16.714 22 12 22Z" />
        <circle cx="16" cy="8" r="2" />
        <path d="M2 12.5001L3.75159 10.9675C4.66286 10.1702 6.03628 10.2159 6.89249 11.0721L11.1822 15.3618C11.8694 16.0491 12.9512 16.1428 13.7464 15.5839L14.0446 15.3744C15.1888 14.5702 16.7369 14.6634 17.7765 15.599L21 18.5001" />
      </>
    ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.85, borderWidth: 2, borderColor: color, borderRadius: 4, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.25, height: size * 0.25, borderRadius: size * 0.15, backgroundColor: color, position: 'absolute', top: 2, left: 3 }} />
    </View>
  )
);

export const IconPeople = createSvgIcon(
  (color, _sw, filled) =>
    filled ? (
      <>
        <path d="M9 13.001C12.866 13.001 16 14.7918 16 17.001C16 19.2101 12.866 21.001 9 21.001C5.13401 21.001 2 19.2101 2 17.001C2 14.7918 5.13401 13.001 9 13.001Z" fill={color} />
        <path d="M16.4756 14.001C18.9605 14.0011 20.9987 15.3434 20.999 17C20.999 18.6569 18.9628 20 16.4775 20C17.2097 19.1997 17.7138 18.1955 17.7139 17.002C17.7139 15.8071 17.209 14.8017 16.4756 14.001Z" fill={color} />
        <path d="M9 2C11.2091 2 13 3.79086 13 6C13 8.20914 11.2091 10 9 10C6.79086 10 5 8.20914 5 6C5 3.79086 6.79086 2 9 2Z" fill={color} />
        <path d="M14.999 3.00098C16.6557 3.00118 17.999 4.34425 17.999 6.00098C17.9989 7.6576 16.6556 9.00078 14.999 9.00098C14.6378 9.00098 14.2914 8.93633 13.9707 8.81934C14.4435 7.98748 14.7138 7.02523 14.7139 6C14.7139 4.97534 14.444 4.0132 13.9717 3.18164C14.2921 3.06489 14.6382 3.00098 14.999 3.00098Z" fill={color} />
      </>
    ) : (
      <>
        <circle cx="9" cy="6" r="4" />
        <path d="M15 9C16.6569 9 18 7.65685 18 6C18 4.34315 16.6569 3 15 3" />
        <ellipse cx="9" cy="17" rx="7" ry="4" />
        <path d="M18 14C19.7542 14.3847 21 15.3589 21 16.5C21 17.5293 19.9863 18.4229 18.5 18.8704" />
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
  (color, _sw, filled) =>
    filled ? (
      <>
        <path
          d="M12 13C15.866 13 19 14.7909 19 17C19 19.2091 15.866 21 12 21C8.13401 21 5 19.2091 5 17C5 14.7909 8.13401 13 12 13Z"
          fill={color}
        />
        <path
          d="M12 2C14.2091 2 16 3.79086 16 6C16 8.20914 14.2091 10 12 10C9.79086 10 8 8.20914 8 6C8 3.79086 9.79086 2 12 2Z"
          fill={color}
        />
      </>
    ) : (
      <>
        <circle cx="12" cy="6" r="4" />
        <ellipse cx="12" cy="17" rx="7" ry="4" />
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
  (color, _sw, filled) =>
    filled ? (
      <>
        <path
          d="M6.9502 2C7.33657 2 7.53009 2.00021 7.71582 2.01758C8.51677 2.09253 9.27617 2.40751 9.89551 2.9209C10.0392 3.04 10.1768 3.17677 10.4502 3.4502L11 4C11.8156 4.81562 12.2236 5.22336 12.7119 5.49512C12.9802 5.6444 13.2653 5.76251 13.5605 5.84668C14.098 5.99985 14.6748 6 15.8281 6H16.2021C18.8343 6 20.1503 6.0002 21.0059 6.76953C21.0846 6.84031 21.1597 6.91545 21.2305 6.99414C21.9998 7.84966 22 9.16566 22 11.7979V14C22 17.7712 21.9997 19.6566 20.8281 20.8281C19.6566 21.9997 17.7712 22 14 22H10C6.22876 22 4.34345 21.9997 3.17188 20.8281C2.0003 19.6566 2 17.7712 2 14V6.9502C2 6.06798 2.00006 5.62628 2.06934 5.25879C2.37463 3.64071 3.64071 2.37463 5.25879 2.06934C5.62628 2.00006 6.06798 2 6.9502 2ZM13 9.25C12.5858 9.25 12.25 9.58579 12.25 10C12.25 10.4142 12.5858 10.75 13 10.75H18C18.4142 10.75 18.75 10.4142 18.75 10C18.75 9.58579 18.4142 9.25 18 9.25H13Z"
          fillRule="evenodd"
          clipRule="evenodd"
          fill={color}
        />
        <path
          d="M16.2832 3C16.6487 3 16.8319 2.99961 16.9854 3.02051C18.004 3.15942 18.8144 3.96313 19 5C18.8521 4.96584 18.6985 4.93971 18.5391 4.91895C17.8997 4.83568 17.0913 4.83495 16.0889 4.83496H15.7549C14.8133 4.83496 14.4563 4.82942 14.1309 4.7334C13.942 4.67763 13.7595 4.59987 13.5879 4.50098C13.2921 4.33053 13.0361 4.07268 12.3701 3.38281L12 3H16.2832Z"
          fill={color}
        />
      </>
    ) : (
      <>
        <path d="M18 10L13 10" />
        <path d="M19.9998 6.23751C19.9989 5.94017 19.9946 5.76263 19.9743 5.60842C19.7971 4.26222 18.7378 3.2029 17.3916 3.02567C17.1966 3 16.9644 3 16.5 3H10" />
        <path d="M11 4L10.4497 3.44975C10.1763 3.17633 10.0396 3.03961 9.89594 2.92051C9.27652 2.40704 8.51665 2.09229 7.71557 2.01738C7.52976 2 7.33642 2 6.94975 2C6.06722 2 5.62595 2 5.25839 2.06935C3.64031 2.37464 2.37464 3.64031 2.06935 5.25839C2 5.62595 2 6.06722 2 6.94975V14C2 17.7712 2 19.6569 3.17157 20.8284C4.34315 22 6.22876 22 10 22H14C17.7712 22 19.6569 22 20.8284 20.8284C22 19.6569 22 17.7712 22 14V11.7979C22 9.16554 22 7.84935 21.2305 6.99383C21.1598 6.91514 21.0849 6.84024 21.0062 6.76946C20.7288 6.52002 20.4031 6.35144 19.9998 6.23751C19.159 6 17.9811 6 16.2021 6H15.8284C14.6747 6 14.0979 6 13.5604 5.84678C13.2651 5.7626 12.9804 5.64471 12.7121 5.49543C12.2237 5.22367 11.8158 4.81578 11 4Z" />
      </>
    ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.8, borderWidth: 2, borderColor: color, borderRadius: 3 }}>
      <View style={{ width: size * 0.4, height: 3, backgroundColor: color, position: 'absolute', top: -3, left: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
    </View>
  )
);

export const IconMenu = createSvgIcon(
  (color, _sw, filled) =>
    filled ? (
      <path
        d="M3.46447 20.5355C4.92893 22 7.28595 22 12 22C16.714 22 19.0711 22 20.5355 20.5355C22 19.0711 22 16.714 22 12C22 7.28595 22 4.92893 20.5355 3.46447C19.0711 2 16.714 2 12 2C7.28595 2 4.92893 2 3.46447 3.46447C2 4.92893 2 7.28595 2 12C2 16.714 2 19.0711 3.46447 20.5355ZM18.75 16C18.75 16.4142 18.4142 16.75 18 16.75H6C5.58579 16.75 5.25 16.4142 5.25 16C5.25 15.5858 5.58579 15.25 6 15.25H18C18.4142 15.25 18.75 15.5858 18.75 16ZM18 12.75C18.4142 12.75 18.75 12.4142 18.75 12C18.75 11.5858 18.4142 11.25 18 11.25H6C5.58579 11.25 5.25 11.5858 5.25 12C5.25 12.4142 5.58579 12.75 6 12.75H18ZM18.75 8C18.75 8.41421 18.4142 8.75 18 8.75H6C5.58579 8.75 5.25 8.41421 5.25 8C5.25 7.58579 5.58579 7.25 6 7.25H18C18.4142 7.25 18.75 7.58579 18.75 8Z"
        fillRule="evenodd"
        clipRule="evenodd"
        fill={color}
      />
    ) : (
      <>
        <path d="M20 7L4 7" />
        <path d="M20 12L4 12" />
        <path d="M20 17L4 17" />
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
  (color, _sw, filled) =>
    filled ? (
      <path
        d="M11.5 2C16.7467 2 21 6.25329 21 11.5C21 13.8541 20.1417 16.0064 18.7236 17.666C18.7315 17.6732 18.7404 17.6799 18.748 17.6875L22.5303 21.4697C22.8228 21.7626 22.8228 22.2384 22.5303 22.5312C22.2375 22.8236 21.7625 22.8237 21.4697 22.5312L17.6875 18.748C17.6797 18.7403 17.6724 18.7317 17.665 18.7236C16.0055 20.1414 13.8538 21 11.5 21C6.25329 21 2 16.7467 2 11.5C2 6.25329 6.25329 2 11.5 2Z"
        fill={color}
      />
    ) : (
      <>
        <circle cx="11.5" cy="11.5" r="9.5" />
        <path d="M18.2168 18.2178L21.9994 22.0004" />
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
      <path d="M19.0068 5L5.00684 19" />
      <path d="M19 19L5 5" />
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
  () => <path d="M15 5L9 12L15 19" />,
  (color, size) => (
    <View style={{ width: size * 0.5, height: size * 0.5, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: color, transform: [{ rotate: '45deg' }] }} />
  )
);

export const IconStar = createSvgIcon(
  (color, _sw, filled) =>
    filled ? (
      <path
        d="M9.15316 5.40838C10.4198 3.13613 11.0531 2 12 2C12.9469 2 13.5802 3.13612 14.8468 5.40837L15.1745 5.99623C15.5345 6.64193 15.7144 6.96479 15.9951 7.17781C16.2757 7.39083 16.6251 7.4699 17.3241 7.62805L17.9605 7.77203C20.4201 8.32856 21.65 8.60682 21.9426 9.54773C22.2352 10.4886 21.3968 11.4691 19.7199 13.4299L19.2861 13.9372C18.8096 14.4944 18.5713 14.773 18.4641 15.1177C18.357 15.4624 18.393 15.8341 18.465 16.5776L18.5306 17.2544C18.7841 19.8706 18.9109 21.1787 18.1449 21.7602C17.3788 22.3417 16.2273 21.8115 13.9243 20.7512L13.3285 20.4768C12.6741 20.1755 12.3469 20.0248 12 20.0248C11.6531 20.0248 11.3259 20.1755 10.6715 20.4768L10.0757 20.7512C7.77268 21.8115 6.62118 22.3417 5.85515 21.7602C5.08912 21.1787 5.21588 19.8706 5.4694 17.2544L5.53498 16.5776C5.60703 15.8341 5.64305 15.4624 5.53586 15.1177C5.42868 14.773 5.19043 14.4944 4.71392 13.9372L4.2801 13.4299C2.60325 11.4691 1.76482 10.4886 2.05742 9.54773C2.35002 8.60682 3.57986 8.32856 6.03954 7.77203L6.67589 7.62805C7.37485 7.4699 7.72433 7.39083 8.00494 7.17781C8.28555 6.96479 8.46553 6.64194 8.82547 5.99623L9.15316 5.40838Z"
        fill={color}
      />
    ) : (
      <path d="M6.67589 7.62805L6.03954 7.77203C3.57986 8.32856 2.35002 8.60682 2.05742 9.54773C1.76482 10.4886 2.60325 11.4691 4.2801 13.4299L4.71392 13.9372C5.19043 14.4944 5.42868 14.773 5.53586 15.1177C5.64305 15.4624 5.60703 15.8341 5.53498 16.5776L5.4694 17.2544C5.21588 19.8706 5.08912 21.1787 5.85515 21.7602C6.62118 22.3417 7.77268 21.8115 10.0757 20.7512L10.6715 20.4768C11.3259 20.1755 12.3469 20.0248 12 20.0248C11.6531 20.0248 11.3259 20.1755 10.6715 20.4768L10.0757 20.7512C7.77268 21.8115 6.62118 22.3417 5.85515 21.7602C5.08912 21.1787 5.21588 19.8706 5.4694 17.2544L5.53498 16.5776C5.60703 15.8341 5.64305 15.4624 5.53586 15.1177C5.42868 14.773 5.19043 14.4944 4.71392 13.9372L4.2801 13.4299C2.60325 11.4691 1.76482 10.4886 2.05742 9.54773C2.35002 8.60682 3.57986 8.32856 6.03954 7.77203L6.67589 7.62805C7.37485 7.4699 7.72433 7.39083 8.00494 7.17781C8.28555 6.96479 8.46553 6.64194 8.82547 5.99623L9.15316 5.40838Z" />
    ),
  (color, size, filled) => (
    <View
      style={{
        width: size * 0.6,
        height: size * 0.6,
        borderRadius: size * 0.3,
        backgroundColor: filled ? color : 'transparent',
        borderWidth: filled ? 0 : 1.5,
        borderColor: colors.textMuted,
      }}
    />
  )
);

export const IconCamera = createSvgIcon(
  () => (
    <>
      <circle cx="12" cy="13" r="3" />
      <path d="M14.2222 21H9.77778C6.65675 21 5.09624 21 3.97524 20.2646C3.48995 19.9462 3.07328 19.5371 2.74902 19.0607C2 17.9601 2 16.4279 2 13.3636C2 10.2994 2 8.76721 2.74902 7.6666C3.07328 7.19014 3.48995 6.78104 3.97524 6.46268C4.69555 5.99013 5.59733 5.82123 6.978 5.76086C7.63685 5.76086 8.20412 5.27068 8.33333 4.63636C8.52715 3.68489 9.37805 3 10.3663 3H13.6337C14.6219 3 15.4728 3.68489 15.6667 4.63636C15.7959 5.27068 16.3631 5.76086 17.022 5.76086C18.4027 5.82123 19.3044 5.99013 20.0248 6.46268C20.51 6.78104 20.9267 7.19014 21.251 7.6666C22 8.76721 22 10.2994 22 13.3636C22 16.4279 22 17.9601 21.251 19.0607C20.9267 19.5371 20.51 19.9462 20.0248 20.2646C18.9038 21 17.3433 21 14.2222 21Z" />
      <path d="M19 10H18" />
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
      <path d="M10 22H14C17.7712 22 19.6569 22 20.8284 20.8284C20.914 20.7429 20.9932 20.6536 21.0667 20.56C22 19.3715 22 17.4959 22 14C22 10.2288 22 8.34315 20.8284 7.17157C19.6569 6 17.7712 6 14 6H10C6.22876 6 4.34315 6 3.17157 7.17157C2 8.34315 2 10.2288 2 14C2 17.7712 2 19.6569 3.17157 20.8284C4.34315 22 6.22876 22 10 22Z" />
      <path d="M19.8377 6.51084V6C19.7253 5.06898 19.4906 4.42559 19.0005 3.93726C18.06 3 16.5462 3 13.5186 3H10.3074C7.2798 3 5.76602 3 4.82547 3.93726C4.33543 4.42559 4.10071 5.06898 3.98828 6L3.99545 6.58732" />
      <circle cx="17.5" cy="10.5" r="1.5" />
      <path d="M21.0667 20.56L17.7764 17.5986C16.7368 16.6631 15.1888 16.5702 14.0446 17.3744L13.7464 17.5839C12.9512 18.1428 11.8694 18.0491 11.1822 17.3618L6.89249 13.0721C6.03628 12.2159 4.66286 12.1702 3.75159 12.9675L2 14.5001" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size * 0.8, borderWidth: 2, borderColor: color, borderRadius: 3 }} />
  )
);

export const IconSparkles = createSvgIcon(
  () => (
    <>
      <path d="M6.37599 6.96137L3.65785 8.03339C2.78072 8.37932 2.78072 9.62067 3.65784 9.96661L6.37599 11.0386C6.64378 11.1442 6.85575 11.3562 6.96137 11.624L8.03339 14.3422C8.37932 15.2193 9.62067 15.2193 9.96661 14.3422L11.0386 11.624C11.1442 11.3562 11.3562 11.1442 11.624 11.0386L14.3422 9.96661C15.2193 9.62068 15.2193 8.37932 14.3422 8.03339L11.624 6.96137C11.3562 6.85576 11.1442 6.64378 11.0386 6.37599L9.96661 3.65785C9.62068 2.78072 8.37932 2.78072 8.03339 3.65784L6.96137 6.37599C6.85576 6.64378 6.64378 6.85575 6.37599 6.96137Z" />
      <path d="M15.3781 15.6879L13.3481 16.4885C12.884 16.6715 12.884 17.3285 13.3481 17.5115L15.3781 18.3121C15.5198 18.368 15.632 18.4802 15.6879 18.6219L16.4885 20.6519C16.6715 21.116 17.3285 21.116 17.5115 20.6519L18.3121 18.6219C18.368 18.4802 18.4802 18.368 18.6219 18.3121L20.6519 17.5115C21.116 17.3285 21.116 16.6715 20.6519 16.4885L18.6219 15.6879C18.4802 15.632 18.368 15.5198 18.3121 15.3781L17.5115 13.3481C17.3285 12.884 16.6715 12.884 16.4885 13.3481L15.6879 15.3781C15.632 15.5198 15.5198 15.632 15.3781 15.6879Z" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size * 0.5, height: size * 0.5, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
  )
);

export const IconHeart = createSvgIcon(
  (color, _sw, filled) =>
    filled ? (
      <path
        d="M2 9.1371C2 14 6.01943 16.5914 8.96173 18.9109C10 19.7294 11 20.5 12 20.5C13 20.5 14 19.7294 15.0383 18.9109C17.9806 16.5914 22 14 22 9.1371C22 4.27416 16.4998 0.825464 12 5.50063C7.50016 0.825464 2 4.27416 2 9.1371Z"
        fill={color}
      />
    ) : (
      <path d="M8.96173 18.9108C6.01943 16.5913 2 14 2 9.13704C2 4.2741 7.50016 0.825403 12 5.50057C16.4998 0.825403 22 4.2741 22 9.13704C22 14 17.9806 16.5913 15.0383 18.9108C14 19.7293 13 20.4999 12 20.4999C11 20.4999 10 19.7293 8.96173 18.9108Z" />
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
      <path d="M19.5 5.5C19.5 6.88071 18.3807 8 17 8C15.6193 8 14.5 6.88071 14.5 5.5C14.5 4.11929 15.6193 3 17 3C18.3807 3 19.5 4.11929 19.5 5.5Z" />
      <path d="M14.5 18.5C14.5 17.1193 15.6193 16 17 16C18.3807 16 19.5 17.1193 19.5 18.5C19.5 19.8807 18.3807 21 17 21C15.6193 21 14.5 19.8807 14.5 18.5Z" />
      <path d="M4.5 12C4.5 10.6193 5.61929 9.5 7 9.5C8.38071 9.5 9.5 10.6193 9.5 12C9.5 13.3807 8.38071 14.5 7 14.5C5.61929 14.5 4.5 13.3807 4.5 12Z" />
      <path d="M9.09668 13.3628L14.9038 17.1374" />
      <path d="M9.09668 10.6372L14.9039 6.86258" />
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
      <path d="M20.5001 6H3.5" />
      <path d="M18.8332 8.5L18.3732 15.3991C18.1962 18.054 18.1077 19.3815 17.2427 20.1907C16.3777 21 15.0473 21 12.3865 21H11.6132C8.95235 21 7.62195 21 6.75694 20.1907C5.89194 19.3815 5.80344 18.054 5.62644 15.3991L5.1665 8.5" />
      <path d="M6.5 6C6.55588 6 6.58382 6 6.60915 5.99936C7.43259 5.97849 8.15902 5.45491 8.43922 4.68032C8.44784 4.65649 8.45667 4.62999 8.47434 4.57697L8.57143 4.28571L8.57143 4.2857C8.65431 4.03708 8.69575 3.91275 8.75071 3.8072C8.97001 3.38607 9.37574 3.09364 9.84461 3.01877C9.96213 3 10.0932 3 10.3553 3H13.6447C13.9068 3 14.0379 3 14.1554 3.01877C14.6243 3.09364 15.03 3.38607 15.2493 3.8072C15.3043 3.91276 15.3457 4.03708 15.4286 4.28571L15.5257 4.57697L15.5258 4.57733C15.5433 4.63004 15.5522 4.65656 15.5608 4.68032C15.841 5.45491 16.5674 5.97849 17.3909 5.99936C17.4162 6 17.4441 6 17.5 6" />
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
  () => (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="19" r="2" />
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
      <path d="M12 16C9.23858 16 7 13.7614 7 11V8C7 5.23858 9.23858 3 12 3C14.7614 3 17 5.23858 17 8V11C17 13.7614 14.7614 16 12 16Z" />
      <path d="M13 8L17 8" />
      <path d="M13 11L17 11" />
      <path d="M20 10V11C20 15.4183 16.4183 19 12 19C7.58172 19 4 15.4183 4 11V10" />
      <path d="M12 19V22" />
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
  () => <path d="M12 20L12 4M6 10L12 4L18 10" />,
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

export const IconPlay = createSvgIcon(
  (color) => <path d="M7 5.5L19 12L7 18.5Z" fill={color} stroke={color} strokeLinejoin="round" />,
  (color, size) => (
    <View
      style={{
        width: 0,
        height: 0,
        marginLeft: 2,
        borderTopWidth: size * 0.3,
        borderBottomWidth: size * 0.3,
        borderLeftWidth: size * 0.5,
        borderTopColor: 'transparent',
        borderBottomColor: 'transparent',
        borderLeftColor: color,
      }}
    />
  )
);

export const IconPause = createSvgIcon(
  (color) => (
    <>
      <path d="M8 5V19" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
      <path d="M16 5V19" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4 }}>
      <View style={{ width: 3, height: size * 0.58, borderRadius: 1.5, backgroundColor: color }} />
      <View style={{ width: 3, height: size * 0.58, borderRadius: 1.5, backgroundColor: color }} />
    </View>
  )
);

export const IconVolumeOn = createSvgIcon(
  () => (
    <>
      <path d="M11 5L6 9H3V15H6L11 19V5Z" />
      <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5" />
      <path d="M18.5 6C21 8.5 21 15.5 18.5 18" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.4, height: size * 0.4, backgroundColor: color, borderRadius: 2 }} />
    </View>
  )
);

export const IconVolumeMuted = createSvgIcon(
  () => (
    <>
      <path d="M11 5L6 9H3V15H6L11 19V5Z" />
      <path d="M16 9L21 15" />
      <path d="M21 9L16 15" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.5, height: 2, backgroundColor: color, transform: [{ rotate: '45deg' }] }} />
    </View>
  )
);

export const IconVideo = createSvgIcon(
  () => (
    <>
      <rect x="2" y="5" width="14" height="14" rx="2.5" />
      <path d="M16 10l6-3.5v11L16 14" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.65, height: size * 0.5, borderWidth: 1.5, borderColor: color, borderRadius: 3 }} />
    </View>
  )
);

export const IconClock = createSvgIcon(
  () => (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.72, height: size * 0.72, borderWidth: 1.5, borderColor: color, borderRadius: size }} />
    </View>
  )
);

export const IconSettings = createSvgIcon(
  () => (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.65, height: size * 0.65, borderWidth: 1.5, borderColor: color, borderRadius: size }} />
    </View>
  )
);

export const IconCopy = createSvgIcon(
  () => (
    <>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.55, height: size * 0.55, borderWidth: 1.5, borderColor: color, borderRadius: 2 }} />
    </View>
  )
);

export const IconPencil = createSvgIcon(
  () => (
    <>
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </>
  ),
  (color, size) => (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: size * 0.65, height: 2, backgroundColor: color, transform: [{ rotate: '-45deg' }] }} />
    </View>
  )
);

export const IconGlobe = createSvgIcon(
  () => (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <ellipse cx="12" cy="12" rx="4" ry="9.5" />
      <path d="M2.5 12h19" />
    </>
  ),
  (color, size) => <View style={{ width: size * 0.7, height: size * 0.7, borderRadius: size, borderWidth: 1.5, borderColor: color }} />
);

export const IconGitHub = createSvgIcon(
  () => (
    <>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </>
  ),
  (color, size) => <View style={{ width: size * 0.6, height: size * 0.6, borderRadius: size, backgroundColor: color }} />
);

export const IconInstagram = createSvgIcon(
  () => (
    <>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.8" />
    </>
  ),
  (color, size) => <View style={{ width: size * 0.65, height: size * 0.65, borderRadius: 4, borderWidth: 1.5, borderColor: color }} />
);

export const IconLinkedIn = createSvgIcon(
  () => (
    <>
      <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
      <rect x="2" y="9" width="4" height="12" />
      <circle cx="4" cy="4" r="2" />
    </>
  ),
  (color, size) => <View style={{ width: size * 0.6, height: size * 0.6, borderRadius: 2, backgroundColor: color }} />
);

export const IconMail = createSvgIcon(
  () => (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
      <path d="m3.5 6.5 8.5 6 8.5-6" />
    </>
  ),
  (color, size) => <View style={{ width: size * 0.7, height: size * 0.5, borderRadius: 2, borderWidth: 1.5, borderColor: color }} />
);
