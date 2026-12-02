import { defineConfig } from 'vite';

export default defineConfig({
  // relative asset paths, so the build works from any sub-path (GitHub Pages serves it at /square-shooter/)
  base: './',
});
