import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // Must come first: the deep import is a more specific match.
      {
        find: 'react-native/Libraries/Utilities/codegenNativeComponent',
        replacement: path.resolve(__dirname, 'web/codegenNativeComponentStub.js'),
      },
      {
        find: /^react-native-svg$/,
        replacement: path.resolve(__dirname, 'web/reactNativeSvgStub.js'),
      },
      // Anchored so it only rewrites the bare specifier. A plain string alias is a
      // prefix match and would also rewrite deep `react-native/Libraries/...` imports,
      // which don't exist in react-native-web.
      { find: /^react-native$/, replacement: path.resolve(__dirname, 'node_modules/react-native-web') },
    ],
    extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js'],
  },
  define: {
    global: 'window',
    __DEV__: JSON.stringify(true),
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/react-native-web/')) {
            return 'rnw-vendor';
          }
        },
      },
    },
  },
  server: {
    port: 3000,
    host: true,
  },
});
