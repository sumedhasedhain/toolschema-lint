import { defineConfig } from 'vite';

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  // Relative URLs, so the built page also works from a subdirectory such as GitHub Pages.
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, modulePreload: { polyfill: false } },
  plugins: [
    {
      name: 'csp',
      apply: 'build', // the dev server needs a websocket
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
          injectTo: 'head-prepend',
        },
      ],
    },
  ],
});
