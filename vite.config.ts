import { defineConfig } from 'vite';

export default defineConfig({
  // './' makes built assets resolve relative to index.html, so the same dist/
  // works whether served at the domain root or under a repo subpath like
  // https://<user>.github.io/<repo>/.
  base: './',
  server: { port: 5173, host: true },
  build: { target: 'es2020' },
});
