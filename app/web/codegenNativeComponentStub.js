// Stub for react-native's internal `codegenNativeComponent` helper.
//
// `react-native-safe-area-context` deep-imports this path to declare its native
// host components. The `react-native` alias below only matches the bare specifier
// (see the /^\/react-native\/$/ anchor), so deep `react-native/...` imports are left
// alone and would otherwise pull in React Native's Flow-typed internals, which Vite
// cannot parse. None of those host components exist in the browser, so stubbing the
// helper is enough to satisfy module resolution.
import React from 'react';
import { View } from 'react-native-web';

export default function codegenNativeComponent() {
  return React.forwardRef(function NativeComponentStub({ onInsetsChange, ...props }, ref) {
    React.useEffect(() => {
      if (typeof onInsetsChange === 'function') {
        onInsetsChange({
          nativeEvent: {
            insets: { top: 0, right: 0, bottom: 0, left: 0 },
            frame: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
          },
        });
      }
    }, [onInsetsChange]);

    return React.createElement(View, { ...props, ref });
  });
}
