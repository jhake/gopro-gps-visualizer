const PATHS: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z',
  'step-back': 'M6 5v14M18 5l-9 7 9 7z',
  'step-fwd': 'M18 5v14M6 5l9 7-9 7z',
  back: 'M11 6l-6 6 6 6M19 6l-6 6 6 6',
  fwd: 'M13 6l6 6-6 6M5 6l6 6-6 6',
  volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
  fullscreen: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  panel: 'M3.5 5h17v14h-17zM14.5 5v14',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4 14v6h16v-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  crosshair: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z',
  compass: 'M12 3l4 9-4 9-4-9zM12 12h.01',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 9h6v6H9z',
  close: 'M6 6l12 12M18 6 6 18',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M4 20h16',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  flag: 'M6 21V4M6 4h11l-2 4 2 4H6',
  layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
  check: 'M5 12.5l4.5 4.5L19 7',
  warn: 'M12 4l9.5 16h-19zM12 10v4M12 17h.01',
};

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) {
  const filled = name === 'play' || name === 'pause';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.6}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden
    >
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M3 18.5c3-1 3.5-6 7-6.5s4 3 7.5 1.5S20 7 21 5.5" fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="10" cy="12" r="2.6" fill="var(--bg)" stroke="var(--accent)" strokeWidth="1.8" />
    </svg>
  );
}
