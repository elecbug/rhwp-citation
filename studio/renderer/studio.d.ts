// Exposed only by the pinned Studio build in build.mjs.
declare module '@/core/wasm-bridge' {
  export function withCanvasFontResolution<T>(session: null, paint: () => T): T
}
declare module '@/core/font-loader' {
  export function loadWebFonts(families: string[], progress?: undefined, options?: { disableExternalWebFonts: boolean }): Promise<void>
}
