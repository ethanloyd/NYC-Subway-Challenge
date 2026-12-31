import { defineConfig } from 'vite'
// A new name for each new version, so a browser never mixes an old game with new train files.
// Relative paths, so the same build works on a website, inside Capacitor, or in a preview page.
export default defineConfig({
  base: './',
  build: {
    minify: false,
    modulePreload: false,
    rollupOptions: { output: { entryFileNames: 'game-[hash].js', assetFileNames: '[name]-[hash][extname]' } },
  },
  plugins: [{ name: 'plain-tags', enforce: 'post', transformIndexHtml: html => html.replaceAll(' crossorigin', '') }],
})
