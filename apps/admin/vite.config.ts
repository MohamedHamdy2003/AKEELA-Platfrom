import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function preloadArabicFonts(): Plugin {
  return {
    name: 'preload-arabic-fonts',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return [];
        return Object.keys(bundle)
          .filter((file) =>
            /ibm-plex-sans-arabic-arabic-(400|600)-normal.*\.woff2$/.test(file),
          )
          .sort()
          .map((file) => ({
            tag: 'link',
            attrs: {
              rel: 'preload',
              as: 'font',
              type: 'font/woff2',
              crossorigin: 'anonymous',
              href: '/' + file.replace(/^\/+/, ''),
            },
            injectTo: 'head' as const,
          }));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadArabicFonts()],
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('node_modules/react/') ||
            normalized.includes('node_modules/react-dom/')
          ) {
            return 'vendor-react';
          }
          if (normalized.includes('node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/socket.io': {
        target: 'http://127.0.0.1:3000',
        ws: true,
        changeOrigin: true,
      },
      '/images': { target: 'http://127.0.0.1:3000', changeOrigin: true },
    },
  },
});
