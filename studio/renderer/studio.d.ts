// Exposed only by the pinned Studio build in build.mjs.
declare module '@/core/wasm-bridge' {
  export function withCanvasFontResolution<T>(session: null, paint: () => T): T
}
