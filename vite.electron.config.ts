import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { buildDefines } from './vite.defines.ts';

// The native tab bar is iOS/Android only. The desktop renderer must not ship
// any Capacitor code (scripts/check-electron-bundle.mjs enforces this), so stub
// the side-effect import at build time instead of emitting its async chunk.
// isNativePlatform() is false in Electron, so loadPlugin() throws before the
// import ever runs; the stub only keeps the string out of the bundle.
const stubNativeTabs = {
  name: 'stub-capacitor-native-tabs',
  enforce: 'pre' as const,
  resolveId(id: string) {
    if (id === '@capacitor/native-tabs') return '\0oi-capacitor-native-tabs-stub';
    return null;
  },
  load(id: string) {
    if (id === '\0oi-capacitor-native-tabs-stub') return 'export {};';
    return null;
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), stubNativeTabs],
  define: buildDefines(),
  build: {
    outDir: 'dist-electron/renderer',
    emptyOutDir: true,
    rollupOptions: { input: 'index-electron.html' },
  },
  test: { include: [] },
});
