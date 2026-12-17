export type Format = 'hwp' | 'hwpx'
export type SaveKind = 'source' | 'compiled'
export type Draft = { id: number, name: string, bytes: Uint8Array, example: boolean }
export type Library = { name: string, bytes: Uint8Array, marker: string }
export type SaveRequest = { kind: SaveKind, name: string, format: Format, bytes: Uint8Array }
export type Choice = 'save' | 'discard' | 'cancel'

// Only the main process holds filesystem paths. The renderer can request a
// relative bibliography, but cannot specify a file to open or a save target.
export interface Files {
  open(example: boolean): Promise<Draft | null>
  activate(id: number | null): Promise<void>
  chooseBib(): Promise<Library | null>
  bib(marker: string): Promise<Library>
  save(request: SaveRequest): Promise<string | null>
  confirm(): Promise<Choice>
  close(): void
  onClose(callback: () => void): void
  onBibChange(callback: () => void): void
}

declare global {
  interface Window { manuscript: Files }
}
