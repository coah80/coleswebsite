import { shapes, type Square, type Tile } from './game';

function bounds(cells: Square[]) {
  const x = Math.min(...cells.map(p => p.x));
  const y = Math.min(...cells.map(p => p.y));
  const width = Math.max(...cells.map(p => p.x)) - x + 1;
  const height = Math.max(...cells.map(p => p.y)) - y + 1;
  return { x, y, width, height, cells: cells.map(p => ({ x: p.x - x, y: p.y - y })) };
}

export const cards = shapes.map(shape => shape.map(bounds));
export type Card = ReturnType<typeof bounds>;

function adjacent(a: Square, b: Square) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

function trace(cells: Square[]) {
  const neighbors = (p: Square) => cells.filter(c => adjacent(p, c));
  const middle = cells.find(p => neighbors(p).length === 3);
  if (middle) {
    const [first, second, third] = neighbors(middle);
    return [first, middle, second, third];
  }
  const ordered = [cells.find(c => neighbors(c).length <= 1) ?? cells[0]];
  while (ordered.length < cells.length) {
    const next = neighbors(ordered[ordered.length - 1]).find(c => !ordered.includes(c));
    if (!next) break;
    ordered.push(next);
  }
  return ordered;
}

interface Fragment extends Tile {
  x: number;
  y: number;
  card: Card;
}

export function fragments(board: (Tile | null)[][]) {
  const groups = new Map<Tile, Square[]>();
  board.forEach((row, y) => row.forEach((tile, x) => {
    if (!tile) return;
    if (!groups.has(tile)) groups.set(tile, []);
    groups.get(tile)!.push({ x, y });
  }));

  const result: Fragment[] = [];
  groups.forEach((remaining, tile) => {
    const original = cards[tile.kind][0];
    if (remaining.length === original.cells.length) {
      const { x, y } = bounds(remaining);
      result.push({ ...tile, x, y, card: original });
      return;
    }
    while (remaining.length) {
      const part = [remaining.shift()!];
      for (const cell of part) {
        for (let i = remaining.length - 1; i >= 0; i--) {
          if (adjacent(cell, remaining[i])) part.push(remaining.splice(i, 1)[0]);
        }
      }
      const card = bounds(trace(part));
      result.push({ ...tile, angle: 0, x: card.x, y: card.y, card });
    }
  });
  return result;
}
