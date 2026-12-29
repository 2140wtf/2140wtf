// Browser compatibility for bundled Node-style libraries:
// - @ngraveio/bc-ur's util.debuglog reads process.env.NODE_DEBUG
// - readable-stream/stream polyfills branch on process.browser and read
//   process.version (the Liquid testnet wallet loads those through liquidjs-lib).
// The global binding stays non-writable so a bundle cannot replace it; the
// shim object itself stays mutable because those libraries assign to it.
if (!("process" in globalThis)) {
  const env = Object.freeze({ NODE_DEBUG: "" });
  const nextTick = (callback, ...args) => {
    if (typeof callback !== "function") throw new TypeError("Callback must be a function");
    const run = () => callback(...args);
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else setTimeout(run, 0);
  };
  Object.defineProperty(globalThis, "process", {
    value: {
      browser: true,
      title: "browser",
      version: "",
      versions: {},
      argv: [],
      env,
      pid: 0,
      platform: "browser",
      nextTick,
      cwd: () => "/",
    },
    writable: false,
    configurable: false,
    enumerable: false,
  });
}
