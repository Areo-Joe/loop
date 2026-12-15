export type Settings = {
  threshold: number
  minFrames: number
  sort: 'gap' | 'similarity' | 'quality'
}

export type Request =
  | { type: 'analyze'; file: File; settings: Settings }
  | { type: 'cancel-model' }
  | { type: 'model-count'; count: number }
  | { type: 'encode'; index: number; interpolation: number; model?: string }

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
  | { type: 'cancelled' }
  | { type: 'model-error'; message: string }
  | { type: 'matches'; frames: number; pairs: Float64Array; timeline: Timeline }
  | {
      type: 'gif'
      gif: Blob
      interpolation: number // Requested count. Identical endpoints can still yield zero added frames.
      added: number
      duration: number
      timeline: Timeline
      fallback?: string
    }
  | { type: 'error'; message: string; interpolation: number | null }

export const defaults: Settings = { threshold: 90, minFrames: 1, sort: 'gap' }
