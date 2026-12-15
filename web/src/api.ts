import type { RifeVersion } from './rife'

export type Engine = 'standard' | 'abc' | RifeVersion

export type Settings = {
  threshold: number
  minFrames: number
  sort: 'gap' | 'similarity' | 'quality'
}

export type Request =
  | { type: 'analyze'; file: File; settings: Settings }
  | { type: 'cancel-model'; engine: RifeVersion }
  | { type: 'model-count'; engine: RifeVersion; count: number }
  | { type: 'encode'; index: number; interpolation: number; engine: Engine; base: string }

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
  | { type: 'cancelled'; engine: Engine }
  | { type: 'model-error'; engine: Engine; message: string }
  | { type: 'matches'; frames: number; pairs: Float64Array; timeline: Timeline }
  | {
      type: 'gif'
      engine: Engine
      gif: Blob
      interpolation: number // Requested count. Identical endpoints can still yield zero added frames.
      added: number
      duration: number
      timeline: Timeline
      fallback?: string
    }
  | { type: 'error'; message: string; engine?: Engine; interpolation: number | null }

export const defaults: Settings = { threshold: 90, minFrames: 1, sort: 'gap' }
