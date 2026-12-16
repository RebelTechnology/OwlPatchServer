import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, transformWithOxc } from 'vite';
import { apiGuard, apiAuthStub } from './devServer.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// The live API. The dev and preview servers proxy /api here, read only: see devServer.js.
const API_TARGET = process.env.OWL_API_TARGET || 'https://www.rebeltech.org';

// The composition editor is paused: it is left out of the app (no route, no link) unless the build has
// COMPOSITION_ENABLED set to anything but 0, false, no or off. The API has its own setting of the same name.
const COMPOSITION_ENABLED = !/^(|0|false|no|off)$/i.test(process.env.COMPOSITION_ENABLED || '');

// The sources use JSX in .js files and import from src/ by bare names ('actions', 'components', ...).
// rack: the rack component (src/rack), this project's own; its interface is src/rack/index.js.
const srcDirs = ['actions', 'components', 'containers', 'lib', 'rack', 'reducers', 'utils'];

const jsxInJs = () => ({
  name: 'owl-jsx-in-js',
  enforce: 'pre',
  transform(code, id) {
    // not the rack's plain modules (src/rack/): they are not JSX, and the rack's worklet is served as it is
    if (!/\/src\/.*\.js$/.test(id) || /\/src\/rack\//.test(id)) return null;
    return transformWithOxc(code, id, { lang: 'jsx', jsx: { runtime: 'classic' } });
  },
});

// d3 3.5 (used by pd-fileutils) is `!function() { ... this.document ... }()`, which needs `this` to be the
// window: sloppy-mode webpack gave it that, a strict ES module bundle does not.
const d3This = () => ({
  name: 'owl-d3-this',
  transform(code, id) {
    if (!/\/node_modules\/d3\/d3\.js$/.test(id)) return null;
    return { code: code.replace(/\}\(\);\s*$/, '}.call(globalThis);'), map: null };
  },
});

const devServerPlugin = () => ({
  name: 'owl-dev-server',
  configureServer(server) {
    // apiAuthStub answers /api/me and /api/logout locally; it runs before the read-only apiGuard
    // so the logout POST is handled here and never treated as a forbidden write to the live proxy.
    server.middlewares.use(apiAuthStub());
    server.middlewares.use(apiGuard());
  },
  configurePreviewServer(server) {
    server.middlewares.use(apiAuthStub());
    server.middlewares.use(apiGuard());
  },
});

const apiProxy = {
  '/api': {
    target: API_TARGET,
    changeOrigin: true,
    secure: true,
    configure: (proxy) => {
      // Never forward credentials to the live site.
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.removeHeader('cookie');
        proxyReq.removeHeader('authorization');
      });
    },
  },
};

export default defineConfig({
  // The app serves at '/', not WordPress's /patch-library/.
  base: '/',
  // webpack provided `global`; some of the dependencies (d3, pd-fileutils) still use it.
  define: { global: 'globalThis', __COMPOSITION_ENABLED__: JSON.stringify(COMPOSITION_ENABLED) },
  plugins: [jsxInJs(), d3This(), devServerPlugin()],
  optimizeDeps: { rolldownOptions: { plugins: [d3This()] } },
  resolve: {
    alias: [
      ...srcDirs.map((d) => ({
        find: new RegExp(`^${d}(?=/|$)`),
        replacement: path.join(here, 'src', d),
      })),
      // react-css-modules, patched for native classes (see the file).
      { find: /^react-css-modules$/, replacement: path.join(here, 'src/lib/reactCssModules.js') },
      { find: /^constants$/, replacement: path.join(here, 'src/constants.js') },
    ],
  },
  css: {
    modules: {
      generateScopedName: '[name]__[local]___[hash:base64:5]',
    },
  },
  server: { host: '127.0.0.1', port: 5173, proxy: apiProxy },
  preview: { host: '127.0.0.1', port: 4173, proxy: apiProxy },
  // The in-browser compiler's Worker (@pd-editor/run, `?worker&url`) is a module Worker with imports: the
  // default worker format (iife) cannot bundle it. The AudioWorklet processor and wasm-link's rt.o are
  // emitted as assets by their own `?worker&url` and `?url` imports; nothing else is needed (docs/pd-editor.md).
  worker: { format: 'es' },
  build: {
    outDir: process.env.SPA_OUT_DIR || 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.spec.js', 'test/**/*.test.js'],
  },
});
