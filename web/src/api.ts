export type Settings = {
  threshold: number
  minFrames: number
  sort: 'gap' | 'similarity' | 'quality'
}

export type Request =
  | { type: 'analyze'; file: File; settings: Settings }
  | { type: 'encode'; index: number; interpolation: number }

export type Timeline = {
  width: number
  height: number
  header: number
  frames: {
    start: number
    end: number
    control: number
    disposal: number
    independent: boolean
    x: number
    y: number
    width: number
    height: number
    until: number
  }[]
}

export type Reply =
  | { type: 'matches'; frames: number; pairs: Float64Array; timeline: Timeline }
  | { type: 'gif'; gif: Blob; added: number; duration: number; timeline: Timeline }
  | { type: 'error'; message: string }

export const defaults: Settings = { threshold: 90, minFrames: 1, sort: 'gap' }
