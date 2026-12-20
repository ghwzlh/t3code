interface BeePalette {
  readonly light: string;
  readonly main: string;
  readonly dark: string;
  readonly stripe: string;
  readonly wing: string;
}

const WORKER_BEE_PALETTES: ReadonlyArray<BeePalette> = [
  {
    light: "#a7f3d0",
    main: "#34d399",
    dark: "#059669",
    stripe: "#064e3b",
    wing: "#d1fae5",
  },
  {
    light: "#bfdbfe",
    main: "#60a5fa",
    dark: "#2563eb",
    stripe: "#1e3a8a",
    wing: "#dbeafe",
  },
  {
    light: "#e9d5ff",
    main: "#c084fc",
    dark: "#9333ea",
    stripe: "#4c1d95",
    wing: "#f3e8ff",
  },
  {
    light: "#fecdd3",
    main: "#fb7185",
    dark: "#e11d48",
    stripe: "#881337",
    wing: "#ffe4e6",
  },
  {
    light: "#fef08a",
    main: "#fbbf24",
    dark: "#d97706",
    stripe: "#78350f",
    wing: "#fef9c3",
  },
  {
    light: "#a5f3fc",
    main: "#22d3ee",
    dark: "#0891b2",
    stripe: "#164e63",
    wing: "#cffafe",
  },
];

const QUEEN_PALETTE: BeePalette = {
  light: "#fef08a",
  main: "#f59e0b",
  dark: "#b45309",
  stripe: "#451a03",
  wing: "#bae6fd",
};

// Pixel grid legend: .=empty, C=crown tip, c=crown base, W=wing, L=light face,
// M=main body, D=dark shading, S=stripe, E=eye, F=feet/stinger.
const QUEEN_GRID = [
  "..C.C.C.......",
  "..ccccc.......",
  ".......WW.....",
  ".LLLLMMWWMM...",
  "LLELMMMSMMDM..",
  "LLLLMMMSMMDMF.",
  "LLLMDDMSMMDM..",
  ".DDMMMMSMMM...",
  "..D..S..S.....",
] as const;

const WORKER_GRID = [
  "......WW....",
  ".LLLMMWWMM..",
  "LLELMMSMMDM.",
  "LLLLMMSMMDMF",
  ".DDMMMSMMM..",
  "..D..S..S...",
] as const;

function workerBeePalette(name: string): BeePalette {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return WORKER_BEE_PALETTES[Math.abs(hash) % WORKER_BEE_PALETTES.length]!;
}

function pixelColor(ch: string, palette: BeePalette): string | null {
  switch (ch) {
    case "C":
      return "#fef08a";
    case "c":
      return "#f59e0b";
    case "W":
      return palette.wing;
    case "L":
      return palette.light;
    case "M":
      return palette.main;
    case "D":
      return palette.dark;
    case "S":
      return palette.stripe;
    case "E":
      return "#18181b";
    case "F":
      return "#27272a";
    default:
      return null;
  }
}

function renderPixelGrid(
  grid: ReadonlyArray<string>,
  palette: BeePalette,
  pixelSize: number,
  x: number,
  y: number,
) {
  const cols = grid[0]?.length ?? 0;
  const rows = grid.length;
  const offsetX = x - (cols * pixelSize) / 2;
  const offsetY = y - (rows * pixelSize) / 2;
  const pixels: Array<{
    readonly key: string;
    readonly px: number;
    readonly py: number;
    readonly fill: string;
  }> = [];

  for (let row = 0; row < rows; row += 1) {
    const line = grid[row]!;
    for (let col = 0; col < line.length; col += 1) {
      const fill = pixelColor(line[col]!, palette);
      if (!fill) continue;
      pixels.push({
        key: `${row}-${col}`,
        px: offsetX + col * pixelSize,
        py: offsetY + row * pixelSize,
        fill,
      });
    }
  }

  return (
    <g shapeRendering="crispEdges">
      {pixels.map((pixel) => (
        <rect
          key={pixel.key}
          x={pixel.px}
          y={pixel.py}
          width={pixelSize}
          height={pixelSize}
          fill={pixel.fill}
        />
      ))}
    </g>
  );
}

export function QueenBeeSprite(props: {
  readonly x: number;
  readonly y: number;
  readonly pixelSize?: number;
}) {
  return renderPixelGrid(QUEEN_GRID, QUEEN_PALETTE, props.pixelSize ?? 3.5, props.x, props.y);
}

export function WorkerBeeSprite(props: {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly pixelSize?: number;
}) {
  return renderPixelGrid(
    WORKER_GRID,
    workerBeePalette(props.name),
    props.pixelSize ?? 3.2,
    props.x,
    props.y,
  );
}
