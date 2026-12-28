export const columns = 10;
export const rows = 18;
export const moves = ['left', 'right', 'down', 'turn', 'back', 'flip', 'drop', 'hold'] as const;
export type Move = typeof moves[number];
export type Input = [number, Move];
export type Square = { x: number; y: number };
export type Tile = { kind: number; angle: number; id: number };
export type Piece = { kind: number; angle: number; x: number; y: number };

const patterns = [
  ['..3', '012', '...'],
  ['.3.', '012', '...'],
  ['0..', '123', '...'],
  ['....', '0123', '....', '....'],
  ['.23', '01.', '...'],
  ['03', '12'],
  ['01.', '.23', '...'],
];

const layouts = patterns.map(pattern => {
  const cells: Square[] = [];
  pattern.forEach((row, y) => [...row].forEach((value, x) => {
    if (value !== '.') cells[Number(value)] = { x, y };
  }));
  const rotations = [cells];
  while (rotations.length < 4) {
    rotations.push(rotations[rotations.length - 1].map(({ x, y }) => ({
      x: pattern.length - 1 - y, y: x,
    })));
  }
  return rotations;
});

export const shapes = [...layouts, layouts[1], layouts[2]];

export const blocks = (piece: Piece) => shapes[piece.kind][piece.angle];

const emptyRow = (): (Tile | null)[] => Array(columns).fill(null);
const offsets = [[0, 0], [-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [0, 1], [-2, 0], [2, 0], [0, -2]];
const lockTime = 480;

export class Game {
  board = Array.from({ length: rows }, emptyRow);
  piece!: Piece;
  queue: number[] = [];
  held: number | null = null;
  canHold = true;
  score = 0;
  lines = 0;
  streak = 0;
  placed = 0;
  now = 0;
  over = false;
  clear: { at: number; rows: number[]; points: number } | null = null;
  private randomState: number;
  private fallAt = 0;
  private lockAt = Infinity;
  private resets = 0;
  private deepest = 0;

  constructor(seed: number) {
    this.randomState = seed;
    this.queue = shapes.map((_, index) => index);
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = this.random(i + 1);
      [this.queue[i], this.queue[j]] = [this.queue[j], this.queue[i]];
    }
    this.spawn(this.queue.shift()!);
  }

  get level() {
    return 1 + Math.floor(this.lines / 8);
  }

  private get interval() {
    return Math.max(55, Math.round(880 * 0.82 ** (this.level - 1)));
  }

  private random(length: number) {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return Math.floor(this.randomState / 4294967296 * length);
  }

  private spawn(kind: number) {
    const width = 1 + Math.max(...shapes[kind][0].map(cell => cell.x));
    const x = Math.floor((columns - width) / 2);
    const y = -Math.min(...shapes[kind][0].map(cell => cell.y));
    this.piece = { x, y, kind, angle: 0 };
    this.resets = 0;
    this.deepest = y;
    this.fallAt = this.now + this.interval;
    this.lockAt = Infinity;
    this.over = !this.fits(this.piece);
    if (!this.over) this.checkGround();
  }

  private fits(piece: Piece, dy = 0) {
    return blocks(piece).every(cell => {
      const x = piece.x + cell.x;
      const y = piece.y + cell.y + dy;
      return x >= 0 && x < columns && y >= 0 && y < rows && !this.board[y][x];
    });
  }

  landingY() {
    let distance = 0;
    while (this.fits(this.piece, distance + 1)) distance++;
    return this.piece.y + distance;
  }

  private checkGround() {
    if (this.fits(this.piece, 1)) {
      this.lockAt = Infinity;
      if (this.fallAt === Infinity) this.fallAt = this.now + this.interval;
    } else if (this.lockAt === Infinity) {
      this.lockAt = this.now + lockTime;
    }
  }

  private shift(next: Piece) {
    if (!this.fits(next)) return false;
    this.piece = next;
    if (this.lockAt !== Infinity && this.resets < 12) {
      this.resets++;
      this.lockAt = Infinity;
    }
    this.checkGround();
    return true;
  }

  private descend(y: number, reward: number) {
    this.score += reward * Math.max(0, y - this.deepest);
    this.deepest = Math.max(this.deepest, y);
    this.piece.y = y;
    this.fallAt = this.now + this.interval;
    this.checkGround();
  }

  private lock() {
    const { x, y, kind } = this.piece;
    this.placed++;
    const tile = { kind, angle: this.piece.angle, id: this.placed };
    for (const cell of blocks(this.piece)) {
      this.board[y + cell.y][x + cell.x] = tile;
    }

    const full: number[] = [];
    const kinds = new Set<number>();
    this.board = this.board.filter((row, index) => {
      if (row.some(tile => !tile)) return true;
      full.push(index);
      row.forEach(tile => kinds.add(tile!.kind));
      return false;
    });
    this.streak = full.length ? this.streak + 1 : 0;
    if (full.length) {
      const variety = Math.max(0, kinds.size - 3) * 20;
      const points = (full.length ** 2 * 100 + variety + (this.streak - 1) * 60) * this.level;
      this.clear = { at: this.now, rows: full, points };
      this.lines += full.length;
      this.score += points;
      this.board.unshift(...full.map(emptyRow));
    }
    this.canHold = true;
    const position = 4 + this.random(this.queue.length - 3);
    this.queue.splice(position, 0, kind);
    this.spawn(this.queue.shift()!);
  }

  advance(time: number) {
    if (this.over || time < this.now) return;
    while (!this.over && Math.min(this.lockAt, this.fallAt) <= time) {
      this.now = Math.min(this.lockAt, this.fallAt);
      if (this.lockAt <= this.fallAt) this.lock();
      else if (this.fits(this.piece, 1)) this.descend(this.piece.y + 1, 0);
      else this.fallAt = Infinity;
    }
    if (!this.over) this.now = time;
  }

  move(action: Move) {
    if (this.over) return false;
    const p = this.piece;
    switch (action) {
      case 'left':
      case 'right':
        return this.shift({ ...p, x: p.x + (action === 'left' ? -1 : 1) });
      case 'turn':
      case 'back':
      case 'flip': {
        const angle = (p.angle + (action === 'turn' ? 1 : action === 'back' ? 3 : 2)) % 4;
        return offsets.some(([dx, dy]) => this.shift({ ...p, x: p.x + dx, y: p.y + dy, angle }));
      }
      case 'down':
        if (!this.fits(p, 1)) return false;
        this.descend(p.y + 1, 1);
        return true;
      case 'drop':
        this.descend(this.landingY(), 2);
        this.lock();
        return true;
      case 'hold': {
        if (!this.canHold) return false;
        const next = this.held ?? this.queue.shift()!;
        this.held = p.kind;
        this.canHold = false;
        this.spawn(next);
        return true;
      }
    }
  }
}
