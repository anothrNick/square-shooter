import { defineConfig } from 'vite';

export default defineConfig({
  // relative asset paths, so the build works from any sub-path (GitHub Pages serves it at /square-shooter/)
  base: './',
  build: {
    // the game, and the disc flight lab beside it
    rollupOptions: { input: { main: 'index.html', lab: 'disc-lab.html' } },
  },
});
