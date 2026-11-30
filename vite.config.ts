import process from "node:process";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig, loadEnv, type Plugin } from "vite";

import { AppConfigSchema } from "./src/lib/schemas";

const PROJECT_ROOT = path.resolve(process.cwd());

/**
 * Ensure `target` resolves inside the project root. Prevents build-time path
 * traversal via environment variables such as APP_CONFIG_FILE.
 */
function isWithinProjectRoot(target: string): boolean {
  const resolved = path.resolve(PROJECT_ROOT, target);
  return resolved === PROJECT_ROOT || resolved.startsWith(PROJECT_ROOT + path.sep);
}

/**
 * Load and validate the build-time app.json configuration file.
 * Returns the parsed config object, or `undefined` if the file doesn't exist.
 * Set the APP_CONFIG_FILE env var to override the default path ("./app.json").
 *
 * Why APP_CONFIG_FILE and not CONFIG_FILE: GitLab Runner sets CONFIG_FILE in
 * its job environment to point at its own TOML config (~/.gitlab-runner/config.toml),
 * so a generic name silently breaks every CI build that runs on a self-hosted runner.
 */
function loadAppConfig(): object | undefined {
  const rawPath = process.env.APP_CONFIG_FILE ?? "./app.json";
  if (!isWithinProjectRoot(rawPath)) {
    throw new Error(`APP_CONFIG_FILE must resolve inside the project root: ${rawPath}`);
  }
  const configPath = path.resolve(PROJECT_ROOT, rawPath);

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf-8");
  } catch {
    // File not found — no build-time config
    return undefined;
  }

  const json = JSON.parse(raw);
  const result = AppConfigSchema.parse(json);
  return result;
}

/**
 * Copy all files from `src` into `dest`, overwriting existing files.
 * Recursively handles subdirectories.
 */
function copyDirSync(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Vite plugin that merges an external public directory on top of the default one.
 * Set the PUBLIC_DIR env var to a directory path. Files in that directory take
 * precedence over files in the built-in `public/` directory.
 *
 * - In build mode, files are copied into the output after the default public dir.
 * - In dev mode, the external directory is served with higher priority.
 */
function mergePublicDir(externalDir: string): Plugin {
  const resolved = path.resolve(externalDir);

  return {
    name: "2140:merge-public-dir",

    configureServer(server) {
      // Serve files from the external public dir before the default public dir.
      server.middlewares.use((req, res, next) => {
        if (!req.url) return next();

        const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
        const filePath = path.resolve(resolved, urlPath);
        if (filePath !== resolved && !filePath.startsWith(resolved + path.sep)) {
          return next();
        }

        try {
          const stat = fs.statSync(filePath);
          if (stat.isFile()) {
            // Let Vite's static middleware handle it by pointing to the file.
            const stream = fs.createReadStream(filePath);
            stream.pipe(res);
            return;
          }
        } catch {
          // File not found in external dir — fall through to default public dir
        }

        next();
      });
    },

    writeBundle(options) {
      const outDir = options.dir ?? path.resolve("dist");
      copyDirSync(resolved, outDir);
    },
  };
}

const appConfig = loadAppConfig();
const publicDir = process.env.PUBLIC_DIR;
const require = createRequire(import.meta.url);
const pkg = require("./package.json") as { version: string };

/** Short commit SHA — prefer CI env var, fall back to git. */
function getCommitSha(): string {
  if (process.env.CI_COMMIT_SHORT_SHA) return process.env.CI_COMMIT_SHORT_SHA;
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "";
  }
}

/** Git tag for the current commit — prefer CI env var, fall back to git. Empty string if untagged. */
function getCommitTag(): string {
  if (process.env.CI_COMMIT_TAG) return process.env.CI_COMMIT_TAG;
  try {
    return execSync("git describe --exact-match --tags HEAD 2>/dev/null", { encoding: "utf-8" }).trim();
  } catch {
    return "";
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  // The nsite build (`vite build --mode nsite`) emits a minimal number of files.
  // nsite is published by signing a site *manifest* (the list of every file in
  // dist/) through a NIP-46 bunker, which NIP-44-encrypts the whole sign_event
  // request — and that must stay under 65535 bytes. The normal ~470-chunk build
  // overflows it ("invalid plaintext size"). In nsite mode we disable code
  // splitting so the app ships as one app.js + one app.css, dropping dist/ to
  // ~one-third the files. Every other build keeps fine-grained lazy loading.
  const isNsite = mode === 'nsite';

  return {
    optimizeDeps: {
      // @vbyte/frost is native ESM and Vite's dev pre-bundler repeatedly
      // invalidates its optimized artifact, making /court return a 504 until
      // the server is restarted. Serve the package directly instead.
      // TWO @cashu/cashu-ts copies exist on purpose: the vendored fund wallet
      // resolves @cashu/cashu-ts (4.x) while the legacy 2140 cashu code resolves
      // the cashu-ts2 alias (2.9). The dep optimizer keys a bare specifier to ONE
      // copy, so exclude both from pre-bundling.
      exclude: ['@vbyte/frost', '@capacitor/filesystem', '@capacitor/share', '@cashu/cashu-ts', 'cashu-ts2'],
      // These dependencies are reached primarily through lazy routes. Without
      // startup discovery, Vite can invalidate its dependency graph on the
      // first navigation and answer with 504 Outdated Optimize Dep, forcing a
      // browser refresh before the page works.
      include: [
        'leaflet',
        'leaflet.markercluster',
        '@radix-ui/react-accordion',
        '@bao/court',
      ],
    },
    server: {
      host: "::",
      port: 3500,
      // Fail loudly instead of silently drifting to 3501 when the port is
      // taken — the drift is confusing ("which port is the app on now?").
      strictPort: true,
      allowedHosts: env.ALLOWED_HOSTS === "*" ? true : undefined,
      // Avoid stale dynamic-import chunk errors during development. Vite's
      // dev server may otherwise serve cached module URLs after rebuilds.
      headers: {
        'Cache-Control': 'no-store, must-revalidate',
      },
      proxy: {
        '/api/stacker-news': {
          target: 'https://stacker.news',
          changeOrigin: true,
          rewrite: () => '/api/graphql',
        },
        // Lightning Observatory stats API (no CORS headers upstream, so the
        // in-app page fetches it same-origin here; production hosts should add
        // the equivalent rule forwarding /lo-api/* to /api/* upstream).
        '/lo-api': {
          target: 'https://lightningobservatory.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/lo-api/, '/api'),
        },
        // fal.live REST API (no CORS headers upstream; production hosts should
        // add the equivalent rule forwarding /fal-api/* to fal.ai upstream).
        '/fal-api': {
          target: 'https://fal.ai',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/fal-api/, ''),
        },
        // BAO markets APIs for local dev/preview. Demo only CORS-allows
        // `localhost` (not 127.0.0.1) and testnet allows neither local origin,
        // so both networks are reached same-origin here. Keep the testnet
        // prefix distinct from demo: a `/bao-api` catch-all would also swallow
        // `/bao-api-testnet` requests.
        '/bao-api-testnet': {
          target: 'https://api-testnet.bao.markets',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/bao-api-testnet/, ''),
          secure: true,
        },
        '/bao-api-demo': {
          target: 'https://relay.bao.network',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/bao-api-demo/, '/bao-api'),
          secure: true,
        },
        // BAO Fund API. The API's CORS allowlist only trusts app.bao.network /
        // bao.fund, so the browser reaches it same-origin here; fundHttp signs
        // the NIP-98 `u` with the canonical origin (VITE_BAO_FUND_API_SIGN_ORIGIN).
        '/fund-api': {
          target: 'https://app.bao.network',
          changeOrigin: true,
          secure: true,
        },
      },
      watch: {
        ignored: [
          '**/.tools/**',
          // Scratch dirs — .tmp holds full upstream repo clones whose tens of
          // thousands of files exhaust the inotify watcher limit (ENOSPC).
          '**/.tmp/**',
          '**/.research/**',
          '**/test-results/**',
          '**/.claude/**',
          '**/.agents/**',
          '**/android/**',
          '**/ios/**',
          '**/dist/**',
          '**/node_modules/**',
        ],
      },
    },
    preview: {
      port: 3500,
      // Avoid stale chunk errors when the preview server is restarted after
      // rebuilds. The lazy-loaded chunks are content-hashed, so a cached
      // index.html can reference chunks that no longer exist.
      headers: {
        'Cache-Control': 'no-store, must-revalidate',
      },
      proxy: {
        '/api/stacker-news': {
          target: 'https://stacker.news',
          changeOrigin: true,
          rewrite: () => '/api/graphql',
        },
        // Lightning Observatory stats API (no CORS headers upstream, so the
        // in-app page fetches it same-origin here; production hosts should add
        // the equivalent rule forwarding /lo-api/* to /api/* upstream).
        '/lo-api': {
          target: 'https://lightningobservatory.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/lo-api/, '/api'),
        },
        // fal.live REST API (no CORS headers upstream; production hosts should
        // add the equivalent rule forwarding /fal-api/* to fal.ai upstream).
        '/fal-api': {
          target: 'https://fal.ai',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/fal-api/, ''),
        },
        // BAO markets APIs for local dev/preview. Demo only CORS-allows
        // `localhost` (not 127.0.0.1) and testnet allows neither local origin,
        // so both networks are reached same-origin here. Keep the testnet
        // prefix distinct from demo: a `/bao-api` catch-all would also swallow
        // `/bao-api-testnet` requests.
        '/bao-api-testnet': {
          target: 'https://api-testnet.bao.markets',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/bao-api-testnet/, ''),
          secure: true,
        },
        '/bao-api-demo': {
          target: 'https://relay.bao.network',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/bao-api-demo/, '/bao-api'),
          secure: true,
        },
        // BAO Fund API. The API's CORS allowlist only trusts app.bao.network /
        // bao.fund, so the browser reaches it same-origin here; fundHttp signs
        // the NIP-98 `u` with the canonical origin (VITE_BAO_FUND_API_SIGN_ORIGIN).
        '/fund-api': {
          target: 'https://app.bao.network',
          changeOrigin: true,
          secure: true,
        },
      },
    },
  plugins: [
    react(),
    // The ported BAO Fund wallet rails (Liquid via liquidjs-lib, testnet4 via
    // @scure/btc-signer) reach for Node globals (Buffer/process) in browser
    // code. Scope the polyfills to those globals only, and keep them OUT of the
    // vitest run: several policy tests read files via node:fs and the browser
    // fs shim would break them.
    ...(process.env.VITEST
      ? []
      : [
          nodePolyfills({
            // The plugin merges these over its own defaults (Buffer/global/
            // process all true). Injecting `globalThis.process` throws
            // "read only property 'process'" on this app's runtime and blanked
            // the page, so process/global globals are OFF; only Buffer is
            // injected. `global` is handled by the define below, and `process`
            // module imports are still shimmed by protocolImports.
            globals: { Buffer: true, global: false, process: false },
            protocolImports: true,
          }),
        ]),
    ...(process.env.ANALYZE
      ? [
          visualizer({
            filename: "dist/bundle.html",
            template: "treemap",
            gzipSize: true,
          }),
        ]
      : []),
    ...(publicDir ? [mergePublicDir(publicDir)] : []),
  ],
  define: {
    'import.meta.env.APP_CONFIG': JSON.stringify(JSON.stringify(appConfig ?? null)),
    'import.meta.env.VERSION': JSON.stringify(pkg.version),
    'import.meta.env.BUILD_DATE': JSON.stringify(new Date().toISOString()),
    'import.meta.env.COMMIT_SHA': JSON.stringify(getCommitSha()),
    'import.meta.env.COMMIT_TAG': JSON.stringify(getCommitTag()),
    // Node global shim for the ported wallet rails without injecting a global
    // (the nodePolyfills `global`/`process` globals are off — see plugins).
    global: 'globalThis',
  },
  test: {
    globals: true,
    environment: 'jsdom',
    // The property suites (fast-check) and heavy wallet/court flows can exceed
    // vitest's 5s default when the box is loaded; 20s keeps the gate reliable
    // without hiding real hangs.
    testTimeout: 20000,
    // Heavy wallet/court async flows are timing-sensitive under full-suite
    // CPU load (they pass in isolation); one retry keeps the gate signal real
    // without hiding hangs.
    retry: 1,
    setupFiles: './src/test/setup.ts',
    exclude: ['**/node_modules/**', '**/dist/**', '.idea', '.git', '.cache', 'e2e', '.tmp', 'services', '.claude', 'vendor'],
    onConsoleLog(log) {
      return !log.includes("React Router Future Flag Warning");
    },
    env: {
      DEBUG_PRINT_LIMIT: '0', // Suppress DOM output that exceeds AI context windows
    },
  },
  build: {
    target: 'esnext',
    // Never inline web fonts. index.html's CSP is `font-src 'self' https:`,
    // which blocks `data:` fonts; Vite inlines font files under its default
    // 4 KB limit, so a small @fontsource subset became a data: font and every
    // page logged a CSP font error (the whole smoke suite failed on it).
    // Emit fonts as same-origin files instead.
    assetsInlineLimit: (filePath: string) =>
      /\.(?:woff2?|ttf|otf|eot)$/i.test(filePath) ? false : undefined,
    rollupOptions: {
      output: isNsite
        ? {
            // Disable code splitting so every dynamic import folds into the single
            // entry chunk: the build emits exactly one JS file, and Vite emits one
            // CSS file alongside it.
            codeSplitting: false,
            entryFileNames: 'assets/app-[hash].js',
            assetFileNames: (assetInfo: { names?: string[] }) => {
              const name = assetInfo.names?.[0] ?? '';
              if (name.endsWith('.css')) return 'assets/app-[hash].css';
              return 'assets/[name]-[hash][extname]';
            },
          }
        : {
            manualChunks(id: string) {
              // Consolidate lucide icons into a single chunk instead of 60+ micro-chunks.
              if (id.includes('node_modules/lucide-react')) {
                return 'lucide-icons';
              }
            },
          },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // blake3-bao: the ESM entry uses Node's createRequire (unbundleable) and
      // its exports map shadows the browser field. Route the ported evidence
      // stack through the browser-safe wrapper over the vendored UMD dist.
      "blake3-bao/dist/blake3-bao.min.js": path.resolve(__dirname, "./node_modules/blake3-bao/dist/blake3-bao.min.js"),
      "blake3-bao": path.resolve(__dirname, "./src/baofund/lib/evidence/blake3BaoBrowser.ts"),
    },
    dedupe: ['react', 'react-dom', 'react/jsx-runtime'],
  },
};
});
