const paths = {
  upload: 'M12 16V3m-6 6 6-6 6 6M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  download: 'M12 3v13m-6-6 6 6 6-6M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4.5 2.6c-1.2.6-1.5 1.1-1.5 2.4m0 3h.01',
  external: 'M6 18 18 6M6 6h12v12',
  lock: 'M7 10V8a5 5 0 0 1 10 0v2M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2M12 14v3',
  close: 'M6 6l12 12M18 6 6 18',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  back: 'M21 12H3m7-7-7 7 7 7',
  check: 'm4 12 5 5 11-11',
  sliders: 'M3 7h3m4 0h11M3 17h10m4 0h4M6 5v4h4V5zM13 15v4h4v-4z',
  reset: 'M4 10a8.5 8.5 0 1 1 1 7M4 4v6h6',
  play: 'M6 4v16l14-8z',
  pause: 'M6 4h3v16H6zM15 4h3v16h-3z',
  previousFrame: 'M5 5v14M19 5 8 12l11 7z',
  nextFrame: 'M19 5v14M5 5l11 7L5 19z',
  speed: 'M3.3 18a10 10 0 1 1 17.4 0H3.3ZM12 13l5-5M6 12h1m5-6v1',
  down: 'm6 9 6 6 6-6',
  sort: 'M4 6h10M4 12h7M4 18h4M18 5v14m-4-4 4 4 4-4',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5m0-9h.01',
  refresh: 'M20 11a8 8 0 0 0-13-5l-3 3m0-5v5h5m-5 4a8 8 0 0 0 13 5l3-3m0 5v-5h-5',
}
export function Icon(p: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={p.size || 20}
      height={p.size || 20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.1"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={paths[p.name]} />
    </svg>
  )
}
export function GitHub() {
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58l-.02-2.23c-3.34.72-4.04-1.42-4.04-1.42-.54-1.39-1.33-1.76-1.33-1.76-1.09-.75.08-.73.08-.73 1.21.09 1.84 1.24 1.84 1.24 1.07 1.84 2.81 1.31 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.31-.54-1.53.12-3.18 0 0 1.01-.32 3.3 1.23a11.52 11.52 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.65.25 2.87.12 3.18a4.62 4.62 0 0 1 1.24 3.22c0 4.61-2.81 5.62-5.49 5.92.43.37.82 1.11.82 2.24l-.01 3.28c0 .32.21.69.83.58A12 12 0 0 0 12 .5Z" />
    </svg>
  )
}
export function Spark() {
  return (
    <svg viewBox="0 0 17 17" width="32" height="32" aria-hidden="true" shape-rendering="crispEdges">
      <path
        d="M7 1h3v4h2v2h4v3h-4v2h-2v4H7v-4H5v-2H1V7h4V5h2Z"
        stroke="#181914"
        stroke-width="1.4"
        fill="#ffda32"
      />
    </svg>
  )
}
