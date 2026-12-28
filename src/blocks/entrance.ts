export type Origin = { x: number; y: number; angle: string; width: number; height: number };

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function sample(path: SVGPathElement, count: number, closed: boolean) {
  const length = path.getTotalLength();
  const points = Array.from({ length: count }, (_, i) =>
    path.getPointAtLength(length * i / (closed ? count : count - 1)));
  if (!closed) return points;
  const first = points.reduce((a, b) => a.x + a.y < b.x + b.y ? a : b);
  return points.slice(points.indexOf(first)).concat(points.slice(0, points.indexOf(first)));
}

function curve(path: SVGPathElement, from: string, closed = false) {
  const source = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  source.setAttribute('d', from);
  const d = path.getAttribute('d')!;
  const count = closed ? 96 : 32;
  const a = sample(source, count, closed);
  const b = sample(path, count, closed);
  return (t: number) => {
    if (t === 1) path.setAttribute('d', d);
    else {
      const line = a.map((p, i) => mix(p.x, b[i].x, t).toFixed(1) + ',' + mix(p.y, b[i].y, t).toFixed(1));
      path.setAttribute('d', 'M' + line.join('L') + (closed ? 'Z' : ''));
    }
  };
}

function unfold(el: HTMLAnchorElement, origin: Origin) {
  const rect = el.getBoundingClientRect();
  const svg = el.querySelector('svg')!;
  const { width, height } = svg.viewBox.baseVal;
  const unit = width / rect.width;
  const left = (width - origin.width * unit) / 2;
  const top = (height - origin.height * unit) / 2;
  const right = width - left;
  const bottom = height - top;
  const r = 10 * unit;
  const outline = curve(svg.querySelector('path')!,
    `M${left + r} ${top}H${right - r}q${r} 0 ${r} ${r}V${bottom - r}q0 ${r} ${-r} ${r}` +
    `H${left + r}q${-r} 0 ${-r} ${-r}V${top + r}q0 ${-r} ${r} ${-r}Z`, true);
  const icon = svg.querySelector('svg')!;
  const initial = [left + (origin.width < 100 ? 18 : 21) * unit, height / 2 - 10 * unit, 20 * unit, 20 * unit];
  const dimensions = ['x', 'y', 'width', 'height'].map((key, i) => ({ key, from: initial[i], to: Number(icon.getAttribute(key)) }));
  const captions = Array.from(svg.querySelectorAll('text'), (text, i) => {
    if (origin.width < 100) return (t: number) => { text.style.opacity = String(t); };
    const path = svg.querySelectorAll('defs path')[i] as SVGPathElement;
    const y = height / 2 + (i === 0 ? -4 : 14) * unit;
    const change = curve(path, `M${left + 61 * unit} ${y}H${right - 12 * unit}`);
    const label = text.querySelector('textPath')!;
    const size = Number(text.getAttribute('font-size'));
    const offset = Number(label.getAttribute('startOffset'));
    const original = (i === 0 ? 16 : 14) * unit;
    const start = text.getComputedTextLength() * original / size / 2;
    return (t: number) => {
      change(t);
      text.setAttribute('font-size', String(mix(original, size, t)));
      label.setAttribute('startOffset', String(mix(start, offset, t)));
    };
  });
  const dx = origin.x - rect.x - rect.width / 2;
  const dy = origin.y - rect.y - rect.height / 2;
  const angle = new DOMMatrix(origin.angle);
  const radians = Math.atan2(angle.b, angle.a);
  const resting = el.style.transform;
  return (t: number) => {
    const distance = (1 - t) ** 2;
    const lift = Math.sin(Math.PI * t) * 46;
    el.style.transform = t === 1 ? resting :
      `translate(${dx * distance}px, ${dy * distance - lift}px) rotate(${radians * distance}rad)`;
    const flex = 1 - (1 - Math.min(1, t * 1.6)) ** 3;
    outline(flex);
    dimensions.forEach(({ key, from, to }) => icon.setAttribute(key, String(mix(from, to, flex))));
    captions.forEach(draw => draw(flex));
  };
}

export function bendIntoPlay(stage: HTMLElement, origins: Origin[]) {
  if (!origins.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cards = Array.from(stage.querySelectorAll<HTMLAnchorElement>('a[data-kind]'), card => {
    const origin = origins[Number(card.dataset.kind)];
    if (origin && card.offsetWidth) return unfold(card, origin);
  });
  let frame: number;
  const start = performance.now();
  const finish = () => {
    cancelAnimationFrame(frame);
    cards.forEach(draw => draw?.(1));
    window.removeEventListener('keydown', finish);
    window.removeEventListener('pointerdown', finish);
    window.removeEventListener('resize', finish);
  };
  const animate = (now: number) => {
    const time = now - start;
    if (time >= 570) return finish();
    cards.forEach((draw, i) => draw?.(Math.max(0, Math.min(1, (time - 12 * i) / 470))));
    frame = requestAnimationFrame(animate);
  };
  animate(start);
  window.addEventListener('keydown', finish);
  window.addEventListener('pointerdown', finish);
  window.addEventListener('resize', finish);
  return finish;
}
