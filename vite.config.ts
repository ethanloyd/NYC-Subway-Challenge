import { defineConfig } from 'vite'
// Relative paths, so the same build works on a website, inside Capacitor, or in a preview page.
export default defineConfig({
  base: './',
  build: {
    minify: false,
    modulePreload: false,
    rollupOptions: { output: { entryFileNames: 'game.js', assetFileNames: '[name][extname]' } },
  },
  plugins: [{ name: 'plain-tags', enforce: 'post', transformIndexHtml: html => html.replaceAll(' crossorigin', '') }],
})
