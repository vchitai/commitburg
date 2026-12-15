import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths: the built site works from any sub-folder of GitHub Pages without a rebuild.
  base: './',
  build: { target: 'es2022' },
});
