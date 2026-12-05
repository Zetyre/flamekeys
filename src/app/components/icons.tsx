/** Icons drawn for Flamekeys: 16 px, one stroke weight. */
const PATHS: Record<string, string> = {
  play: 'M5 3.5v9l7.5-4.5z',
  pause: 'M5 3.5v9M11 3.5v9',
  stepBack: 'M11.5 3.5v9L5 8zM4 3.5v9',
  stepFwd: 'M4.5 3.5v9L11 8zM12 3.5v9',
  toStart: 'M12.5 3.5v9L6 8zM3.5 3.5v9',
  toEnd: 'M3.5 3.5v9L10 8zM12.5 3.5v9',
  loop: 'M3 8a4 4 0 0 1 4-4h5M10 2l2 2-2 2M13 8a4 4 0 0 1-4 4H4M6 14l-2-2 2-2',
  key: 'M8 2.5 13.5 8 8 13.5 2.5 8z',
  eye: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
  eyeOff: 'M2 2l12 12M6.5 3.8A6 6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-2 2.4M4.2 5A11 11 0 0 0 1.5 8S4 12.5 8 12.5a6 6 0 0 0 2-.4',
  lock: 'M4.5 7.5h7v5.5h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2',
  chevron: 'M6 3.5 10.5 8 6 12.5',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5 14 14',
  undo: 'M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7',
  redo: 'M10.5 3l3 3-3 3M13.5 6h-7a4 4 0 0 0 0 8H9',
  open: 'M2 12.5V4h4l1.5 2H14v6.5z',
  save: 'M3 2.5h8l2.5 2.5v8.5H3zM5.5 2.5v3.5h5V2.5M5 13.5V9.5h6v4',
  export: 'M8 10V2.5M5 5.5l3-3 3 3M3 9.5v4h10v-4',
  sliders: 'M3 4.5h6M12 4.5h1M3 11.5h1M7 11.5h6M9 3v3M5.5 10v3',
  plus: 'M8 3v10M3 8h10',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9',
  graph: 'M2 12.5c3 0 3-9 6-9s3 9 6 9',
  dope: 'M4 3.5 5.8 5.3 4 7.1 2.2 5.3zM11 3.5l1.8 1.8L11 7.1 9.2 5.3zM7.5 9l1.8 1.8-1.8 1.8-1.8-1.8z',
  magnet: 'M4 2.5v6a4 4 0 0 0 8 0v-6h-2.5v6a1.5 1.5 0 0 1-3 0v-6zM4 5h2.5M9.5 5H12',
  close: 'M4 4l8 8M12 4l-8 8',
  help: 'M6 6.2a2 2 0 1 1 3.2 1.6c-.7.5-1.2 1-1.2 1.9M8 12.2v.3',
  warn: 'M8 2.5 14.5 13.5h-13zM8 6.5v3.5M8 11.8v.2',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  up: 'M4 10l4-4 4 4',
  down: 'M4 6l4 4 4-4',
  dice: 'M3 3h10v10H3zM5.8 5.8h.01M10.2 5.8h.01M8 8h.01M5.8 10.2h.01M10.2 10.2h.01',
  wave: 'M1.5 8h1.5l1.5-4 2 8 2-10 2 9 1.5-3H14.5',
  marker: 'M4 14V2.5h8l-2 3 2 3H4',
  link: 'M6.5 9.5l3-3M5 7.5 3.8 8.7a2.5 2.5 0 0 0 3.5 3.5L8.5 11M11 8.5l1.2-1.2a2.5 2.5 0 0 0-3.5-3.5L7.5 5',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3',
  frame: 'M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3',
  camera: 'M2 5h3l1-1.5h4L11 5h3v7.5H2zM8 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  path: 'M2.5 12.5c2-7 5 2 7-5s3-3 4-5',
  triangle: 'M8 3 13.5 12.5h-11z',
  flame: 'M8 1.5c.5 2.5 3.5 4 3.5 7.5a3.5 3.5 0 0 1-7 0c0-1.5.8-2.3 1.5-3 .3 1 .8 1.5 1.3 1.5C7.8 6 7 3.800 8 1.5z',
  morph: 'M2.5 5.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0zM8.5 10.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0zM7 7.5l2 1.5',
  music: 'M6 12V3.5l6.5-1.5V10M6 12a1.8 1.8 0 1 1-3.600 0A1.800 1.800 0 0 1 6 12zM12.500 10a1.800 1.800 0 1 1-3.600 0 1.800 1.800 0 0 1 3.600 0z',
  fit: 'M8 2v12M5.500 4.500 8 2l2.500 2.500M5.500 11.500 8 14l2.500-2.500M2.500 8h2M11.500 8h2',
  plug: 'M6 2v3.500M10 2v3.500M4 5.500h8V8a4 4 0 0 1-8 0zM8 12v2.500',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" style={filled ? { fill: 'currentColor' } : undefined}>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 14.5 8 8 14.5 1.500 8z" fill="none" stroke="#ff9a3d" strokeWidth="1.500" strokeLinejoin="round" />
      <path d="M8 5.200 10.800 8 8 10.800 5.200 8z" fill="#ff9a3d" />
    </svg>
  );
}
