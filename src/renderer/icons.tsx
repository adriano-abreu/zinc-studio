const PATHS: Record<string, string> = {
  record: 'M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10Z',
  stop: 'M7 7h10v10H7z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  back: 'M15 18l-6-6 6-6',
  monitor: 'M3 5h18v11H3zM8 20h8M12 16v4',
  window: 'M3 5h18v14H3zM3 9h18',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3',
  speaker: 'M4 9v6h4l5 4V5L8 9H4ZM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  zoom: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14ZM20 20l-4-4M11 8v6M8 11h6',
  export: 'M12 3v12M7 8l5-5 5 5M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4',
  plus: 'M12 5v14M5 12h14',
  image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01',
  cursor: 'M5 3l14 7-6 2-2 6z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  folder: 'M3 6h6l2 2h10v11H3z',
  close: 'M6 6l12 12M18 6L6 18',
  area: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4',
  'mic-off': 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 5 2.2M15 9V6M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 4l16 16',
  'speaker-off': 'M4 9v6h4l5 4V5L8 9H4ZM17 9l5 6M22 9l-5 6',
  timer: 'M12 8v5l3 2M12 4a9 9 0 1 0 0 18a9 9 0 0 0 0-18ZM10 2h4',
  scissors: 'M6 6a2 2 0 1 0 0 4a2 2 0 0 0 0-4ZM6 14a2 2 0 1 0 0 4a2 2 0 0 0 0-4ZM8 9l12 9M8 15l12-9',
  'skip-back': 'M6 5h2v14H6zM20 5v14L9 12z',
  'skip-fwd': 'M16 5h2v14h-2zM4 5v14l11-7z',
  expand: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const filled = name === 'record' || name === 'stop' || name === 'play' || name === 'pause' || name === 'skip-back' || name === 'skip-fwd';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
