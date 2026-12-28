import type { Square } from './game';

const unit = 100;
const step = (p: Square, d: Square, n: number): Square => ({ x: p.x + d.x * n, y: p.y + d.y * n });
const distance = (a: Square, b: Square) => Math.hypot(b.x - a.x, b.y - a.y);
const vector = (a: Square, b: Square) => ({ x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) });
const normal = ({ x, y }: Square) => ({ x: -y, y: x });
const turn = (a: Square, b: Square) => a.x * b.y - a.y * b.x;
const xy = ({ x, y }: Square) => x + ' ' + y;

function outline(cells: Square[]) {
  const edges = new Map<string, Square>();
  for (const { x, y } of cells) {
    const corners = [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }];
    corners.forEach((p, i) => {
      const end = corners[(i + 1) % 4];
      const adjacent = step({ x, y }, normal(vector(p, end)), -1);
      if (!cells.some(c => c.x === adjacent.x && c.y === adjacent.y)) edges.set(xy(p), end);
    });
  }

  const points = [edges.values().next().value!];
  while (points.length < edges.size) points.push(edges.get(xy(points[points.length - 1]))!);
  const vertices = points.filter((p, i) => {
    const prev = points[(i + points.length - 1) % points.length];
    const next = points[(i + 1) % points.length];
    return turn(vector(prev, p), vector(p, next)) !== 0;
  }).map(p => ({ x: p.x * unit, y: p.y * unit }));

  return vertices.map((p, i) => {
    const prev = vertices[(i + vertices.length - 1) % vertices.length];
    const next = vertices[(i + 1) % vertices.length];
    const into = vector(prev, p);
    const out = vector(p, next);
    const inset = 3;
    const corner = step(step(p, normal(into), inset), normal(out), inset);
    const outer = turn(into, out) > 0;
    const r = 30 + (outer ? -inset : inset);
    const start = step(corner, into, -r);
    const end = step(corner, out, r);
    return (i ? 'L' : 'M') + xy(start) + 'A' + r + ' ' + r + ' 0 0 ' + Number(outer) + ' ' + xy(end);
  }).join('') + 'Z';
}

function baseline(path: Square[], offset: number, separateIcon: boolean) {
  const first = path[0];
  const last = path[path.length - 1];
  const begin = vector(first, path[1]);
  const end = vector(path[path.length - 2], last);
  if (path.length === 4 && begin.x === 1 && end.x === 1 && Math.abs(last.y - first.y) === 100) {
    const sign = Math.sign(last.y - first.y);
    const radius = 72;
    const dx = Math.sqrt(radius ** 2 - (radius - 50) ** 2);
    const a = { x: 150 - dx, y: first.y + offset };
    const b = { x: 150 + dx, y: last.y + offset };
    const theta = Math.acos((radius - 50) / radius);
    const middle = { x: 150 - offset * sign * Math.sin(theta), y: 100 + offset * Math.cos(theta) };
    const r1 = radius - sign * offset;
    const r2 = radius + sign * offset;
    const d = 'M' + xy(a) + 'A' + r1 + ' ' + r1 + ' 0 0 ' + Number(sign > 0) + ' ' + xy(middle)
      + 'A' + r2 + ' ' + r2 + ' 0 0 ' + Number(sign < 0) + ' ' + xy(b) + 'H287';
    return { d, length: 2 * theta * radius + 287 - b.x, center: r1 * theta + 6 };
  }
  const route = path.filter((p, i) => !i || i === path.length - 1 ||
    turn(vector(path[i - 1], p), vector(p, path[i + 1])));
  route[0] = step(first, begin, separateIcon ? -38 : 36);
  route[route.length - 1] = step(last, end, 39);

  let from = step(route[0], normal(begin), offset);
  let d = 'M' + xy(from);
  let length = 0;
  const bends: number[] = [];
  for (let i = 1; i < route.length - 1; i++) {
    const p = route[i];
    const prev = route[i - 1];
    const next = route[i + 1];
    const into = vector(prev, p);
    const out = vector(p, next);
    const sign = turn(into, out);
    const radius = Math.min(84, distance(p, prev) / (i === 1 ? 1 : 2),
      distance(p, next) / (i === route.length - 2 ? 1 : 2));
    const r = radius - sign * offset;
    const a = step(step(p, into, -radius), normal(into), offset);
    const b = step(step(p, out, radius), normal(out), offset);
    d += 'L' + xy(a) + 'A' + r + ' ' + r + ' 0 0 ' + Number(sign > 0) + ' ' + xy(b);
    length += distance(from, a) + r * Math.PI / 2;
    bends.push(length - r * Math.PI / 4);
    from = b;
  }
  const finish = step(route[route.length - 1], normal(end), offset);
  d += 'L' + xy(finish);
  length += distance(from, finish);
  const center = bends.length && last.x === first.x + 100 && first.y === last.y
    ? length / 2 : bends.length ? bends[0] + (bends[0] < 75 ? 10 : -10) : length * 0.18;
  return { d, length, center };
}

export function bend(cells: Square[]) {
  const points = cells.map(({ x, y }) => ({ x: x * unit + 50, y: y * unit + 50 }));
  const tee = cells.length === 4 && distance(cells[2], cells[3]) > 1;
  const path = tee ? [points[3], points[1], points[2]] : points;
  const text = path.length > 1;
  return {
    outline: outline(cells),
    width: Math.max(...cells.map(p => p.x)) + 1,
    height: Math.max(...cells.map(p => p.y)) + 1,
    icon: points[0],
    name: text ? baseline(path, cells.length === 2 ? 10 : -3, tee) : null,
    handle: cells.length > 2 ? baseline(path, 23, tee) : null,
  };
}
