import type { Scene } from './story';
// Graph coordinates use each board’s own viewBox. Each wire has a route, an arrowhead
// and, on a traversed path, the edge to highlight.
type Board = {
  layout: string;
  size: [number, number];
  nodes: [Scene | 'locked', number, number, number, number][];
  ports: number[];
  wires: [string, string, string][];
  flag: [number, number];
};
type Point = [number, number];
type Wire = { id?: string; p: Point[]; hp?: Point[]; r?: number };
const f = (n: number) => Math.round(n * 10) / 10;
function roundPath(pts: Point[], r = 8) {
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (i === pts.length - 1) {
      d += `L${f(x)} ${f(y)}`;
      break;
    }
    const [px, py] = pts[i - 1];
    const [nx, ny] = pts[i + 1];
    const l1 = Math.hypot(x - px, y - py);
    const l2 = Math.hypot(nx - x, ny - y);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    d += `L${f(x - ((x - px) / l1) * rr)} ${f(y - ((y - py) / l1) * rr)}Q${f(x)} ${f(y)} ${f(
      x + ((nx - x) / l2) * rr
    )} ${f(y + ((ny - y) / l2) * rr)}`;
  }
  return d;
}

function arrow(pts: Point[]) {
  const [x, y] = pts[pts.length - 1];
  const [px, py] = pts[pts.length - 2];
  const l = Math.hypot(x - px, y - py);
  const dx = (x - px) / l,
    dy = (y - py) / l;
  const bx = x - dx * 3.8,
    by = y - dy * 3.8;
  return `M${f(bx - dy * 2.8)} ${f(by + dx * 2.8)}L${f(x)} ${f(y)}L${f(bx + dy * 2.8)} ${f(by - dx * 2.8)}`;
}
// Draw a second path over a traversed wire, including its shared trunk at a fork.
function paths(wires: Wire[]): Board['wires'] {
  return [
    ...wires.map(({ p, r }): [string, string, string] => [roundPath(p, r ?? 9), arrow(p), '']),
    ...wires.flatMap(({ id, p, hp = p, r }): [string, string, string][] =>
      id ? [[roundPath(hp, r ?? 9), arrow(hp), id]] : []
    ),
  ];
}
function wideBoard(): Board {
  const s = 92;
  const top = 26;
  const cy = top + s;
  const bot = cy + s;
  const X = { note: 0, mid: 188, it: 346, end: 594 };
  const Wd = { note: 150, mid: 138, it: 126, end: 126 };
  const noteTop = cy - 65;
  const rowY = (i: number) => noteTop + 32 + 11 + i * 22;
  const nR = X.note + Wd.note;
  const mR = X.mid + Wd.mid;
  const iR = X.it + Wd.it;
  const W = X.end + Wd.end;
  const H = bot + 15;
  const ports = [32, 54, 76];
  const nodes: Board['nodes'] = [
    ['note', X.note, noteTop, Wd.note, 108],
    ['spread', X.mid, top - 26, Wd.mid, 52],
    ['more', X.mid, bot - 15, Wd.mid, 30],
    ['it', X.it, cy - 15, Wd.it, 30],
    ['locked', X.end, top - 15, Wd.end, 30],
    ['ok', X.end, cy - 15, Wd.end, 30],
    ['gone', X.end, bot - 15, Wd.end, 30],
  ];
  const fork = iR + 16;
  const wires: Wire[] = [
    {
      id: 'a',
      p: [
        [nR + 4, rowY(0)],
        [nR + 19, rowY(0)],
        [nR + 19, top],
        [X.mid - 1, top],
      ],
    },
    {
      p: [
        [nR + 4, rowY(1)],
        [X.it - 1, cy],
      ],
    },
    {
      id: 'd',
      p: [
        [nR + 4, rowY(2)],
        [nR + 19, rowY(2)],
        [nR + 19, bot],
        [X.mid - 1, bot],
      ],
    },
    {
      id: 'b',
      p: [
        [mR, top],
        [X.it + 63, top],
        [X.it + 63, cy - 16],
      ],
    },
    {
      p: [
        [mR - 26, bot - 15],
        [mR - 26, bot - 31],
        [mR - 54, bot - 31],
        [mR - 54, bot - 16],
      ],
      r: 7,
    },
    {
      id: 'e',
      p: [
        [mR, bot],
        [X.end - 1, bot],
      ],
    },
    {
      id: 'c',
      p: [
        [iR, cy],
        [X.end - 1, cy],
      ],
    },
    {
      p: [
        [fork, cy],
        [fork, top],
        [X.end - 1, top],
      ],
    },
  ];
  return {
    layout: 'wide',
    size: [W, H],
    nodes,
    ports,
    wires: paths(wires),
    flag: [(fork + X.end) / 2 - 2, cy],
  };
}
function tallBoard(
  layout: string,
  W: number,
  cw: number,
  Y: { note: number; r2: number; it: number; fork: number; end: number }
): Board {
  const cL = cw / 2;
  const cM = W / 2;
  const cR = W - cw / 2;
  const H = Y.end + 30;
  const ports = [cL, cM, cR];
  const nodes: Board['nodes'] = [
    ['note', 0, Y.note, W, 58],
    ['spread', 0, Y.r2, cw, 50],
    ['more', W - cw, Y.r2, cw, 30],
    ['it', cM - cw / 2, Y.it, cw, 30],
    ['ok', 0, Y.end, cw, 30],
    ['locked', cM - cw / 2, Y.end, cw, 30],
    ['gone', W - cw, Y.end, cw, 30],
  ];
  const nb = Y.note + 58 + 4;
  const wires: Wire[] = [
    {
      id: 'a',
      p: [
        [cL, nb],
        [cL, Y.r2 - 1],
      ],
    },
    {
      p: [
        [cM, nb],
        [cM, Y.it - 1],
      ],
    },
    {
      id: 'd',
      p: [
        [cR, nb],
        [cR, Y.r2 - 1],
      ],
    },
    {
      id: 'b',
      p: [
        [cL, Y.r2 + 50],
        [cL, Y.it + 15],
        [cM - cw / 2 - 1, Y.it + 15],
      ],
    },
    {
      p: [
        [cR + 44, Y.r2],
        [cR + 44, Y.r2 - 13],
        [cR + 24, Y.r2 - 13],
        [cR + 24, Y.r2 - 1],
      ],
      r: 6,
    },
    {
      id: 'e',
      p: [
        [cR, Y.r2 + 30],
        [cR, Y.end - 1],
      ],
    },
    {
      p: [
        [cM, Y.it + 30],
        [cM, Y.end - 1],
      ],
    },
    {
      id: 'c',
      p: [
        [cM, Y.fork],
        [cL, Y.fork],
        [cL, Y.end - 1],
      ],
      hp: [
        [cM, Y.it + 30],
        [cM, Y.fork],
        [cL, Y.fork],
        [cL, Y.end - 1],
      ],
    },
  ];
  return {
    layout,
    size: [W, H],
    nodes,
    ports,
    wires: paths(wires),
    flag: [(cL + cM) / 2 + 2, Y.fork],
  };
}
export const boards = [
  wideBoard(),
  tallBoard('roomy', 420, 124, { note: 0, r2: 86, it: 150, fork: 198, end: 222 }),
  tallBoard('tight', 334, 107, { note: 0, r2: 78, it: 117, fork: 157, end: 177 }),
];
