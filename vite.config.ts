import { defineConfig } from 'vite';
// Relative base so the build works on GitHub Pages project URLs, itch.io or any static host.
export default defineConfig({ base: './', build: { target: 'es2022', chunkSizeWarningLimit: 1200 } });
