// Stub for react-native's internal `codegenNativeComponent` helper.
//
// `react-native-safe-area-context` deep-imports this path to declare its native
// host components. The `react-native` alias below only matches the bare specifier
// (see the /^\/react-native\/$/ anchor), so deep `react-native/...` imports are left
// alone and would otherwise pull in React Native's Flow-typed internals, which Vite
// cannot parse. None of those host components exist in the browser, so stubbing the
// helper is enough to satisfy module resolution.
module.exports = function codegenNativeComponent() {
  return 'RNSSafeAreaStub';
};
module.exports.default = module.exports;