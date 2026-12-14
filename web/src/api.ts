export type Settings = {
  threshold: number
  minFrames: number
  sort: 'gap' | 'similarity'
}

export type Request =
  | { type: 'analyze'; file: File; settings: Settings }
  | { type: 'encode'; index: number; interpolation: number }

export type Reply =
  | { type: 'matches'; frames: number; pairs: Float64Array; width: number; height: number }
  | { type: 'gif'; gif: Blob; added: number; duration: number }
  | { type: 'error'; message: string }

export const defaults: Settings = { threshold: 90, minFrames: 1, sort: 'gap' }
