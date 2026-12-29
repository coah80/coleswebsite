import type { Body, BoxShape, CircleShape, ContactPoint, Shape } from './types';

export const speculativeDistance = 4;

export interface RawManifold {
  nx: number;
  ny: number;
  points: { x: number; y: number; separation: number; featureId: number }[];
}

interface ClipVertex {
  x: number;
  y: number;
  id: number;
}

function shapeCenter(body: Body, shape: Shape) {
  return {
    x: body.x + shape.cx * body.cos - shape.cy * body.sin,
    y: body.y + shape.cx * body.sin + shape.cy * body.cos,
  };
}

function clipSegmentToLine(
  v0: ClipVertex,
  v1: ClipVertex,
  nx: number,
  ny: number,
  offset: number,
  clipEdgeId: number,
): ClipVertex[] {
  const out: ClipVertex[] = [];
  const d0 = nx * v0.x + ny * v0.y - offset;
  const d1 = nx * v1.x + ny * v1.y - offset;
  if (d0 <= 0) out.push(v0);
  if (d1 <= 0) out.push(v1);
  if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
    const t = d0 / (d0 - d1);
    out.push({
      x: v0.x + t * (v1.x - v0.x),
      y: v0.y + t * (v1.y - v0.y),
      id: (clipEdgeId << 4) | (d0 > 0 ? v0.id & 0xf : v1.id & 0xf),
    });
  }
  return out;
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) return { x: ax, y: ay };
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return { x: ax + abx * t, y: ay + aby * t };
}

function collideBoxBox(
  bodyA: Body,
  boxA: BoxShape,
  bodyB: Body,
  boxB: BoxShape,
): RawManifold | null {
  const cA = shapeCenter(bodyA, boxA);
  const cB = shapeCenter(bodyB, boxB);
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;

  const uAx = bodyA.cos;
  const uAy = bodyA.sin;
  const vAx = -bodyA.sin;
  const vAy = bodyA.cos;

  const uBx = bodyB.cos;
  const uBy = bodyB.sin;
  const vBx = -bodyB.sin;
  const vBy = bodyB.cos;

  const r00 = uAx * uBx + uAy * uBy;
  const r01 = uAx * vBx + uAy * vBy;
  const r10 = vAx * uBx + vAy * uBy;
  const r11 = vAx * vBx + vAy * vBy;

  const abs00 = Math.abs(r00) + 1e-6;
  const abs01 = Math.abs(r01) + 1e-6;
  const abs10 = Math.abs(r10) + 1e-6;
  const abs11 = Math.abs(r11) + 1e-6;

  const dAx = dx * uAx + dy * uAy;
  const dAy = dx * vAx + dy * vAy;
  const dBx = dx * uBx + dy * uBy;
  const dBy = dx * vBx + dy * vBy;

  const sep0 = Math.abs(dAx) - (boxA.hx + boxB.hx * abs00 + boxB.hy * abs01);
  const sep1 = Math.abs(dAy) - (boxA.hy + boxB.hx * abs10 + boxB.hy * abs11);
  const sep2 = Math.abs(dBx) - (boxB.hx + boxA.hx * abs00 + boxA.hy * abs10);
  const sep3 = Math.abs(dBy) - (boxB.hy + boxA.hx * abs01 + boxA.hy * abs11);

  const totalR = boxA.radius + boxB.radius;
  const maxSep = Math.max(sep0, sep1, sep2, sep3);
  if (maxSep - totalR > speculativeDistance) return null;

  let axis = 0;
  let bestSep = sep0;
  if (sep1 > bestSep + 1e-4) {
    bestSep = sep1;
    axis = 1;
  }
  const biasFactor = 0.98;
  const biasSlop = 0.01;
  if (sep2 > bestSep * biasFactor + biasSlop) {
    bestSep = sep2;
    axis = 2;
  }
  if (sep3 > bestSep * biasFactor + biasSlop) {
    bestSep = sep3;
    axis = 3;
  }

  const refIsA = axis < 2;
  const refCenter = refIsA ? cA : cB;
  const incCenter = refIsA ? cB : cA;
  const refBox = refIsA ? boxA : boxB;
  const incBox = refIsA ? boxB : boxA;
  const refUx = refIsA ? uAx : uBx;
  const refUy = refIsA ? uAy : uBy;
  const refVx = refIsA ? vAx : vBx;
  const refVy = refIsA ? vAy : vBy;
  const incUx = refIsA ? uBx : uAx;
  const incUy = refIsA ? uBy : uAy;
  const incVx = refIsA ? vBx : vAx;
  const incVy = refIsA ? vBy : vAy;

  let frontNx: number;
  let frontNy: number;
  let sideNx: number;
  let sideNy: number;
  let refExtent: number;
  let sideExtent: number;

  if (axis === 0) {
    const sign = dAx >= 0 ? 1 : -1;
    frontNx = uAx * sign;
    frontNy = uAy * sign;
    sideNx = -frontNy;
    sideNy = frontNx;
    refExtent = refBox.hx;
    sideExtent = refBox.hy;
  } else if (axis === 1) {
    const sign = dAy >= 0 ? 1 : -1;
    frontNx = vAx * sign;
    frontNy = vAy * sign;
    sideNx = -frontNy;
    sideNy = frontNx;
    refExtent = refBox.hy;
    sideExtent = refBox.hx;
  } else if (axis === 2) {
    const sign = dBx >= 0 ? -1 : 1;
    frontNx = uBx * sign;
    frontNy = uBy * sign;
    sideNx = -frontNy;
    sideNy = frontNx;
    refExtent = refBox.hx;
    sideExtent = refBox.hy;
  } else {
    const sign = dBy >= 0 ? -1 : 1;
    frontNx = vBx * sign;
    frontNy = vBy * sign;
    sideNx = -frontNy;
    sideNy = frontNx;
    refExtent = refBox.hy;
    sideExtent = refBox.hx;
  }

  const dotU = frontNx * incUx + frontNy * incUy;
  const dotV = frontNx * incVx + frontNy * incVy;
  let inc0: ClipVertex;
  let inc1: ClipVertex;
  let incFaceId: number;

  if (Math.abs(dotU) > Math.abs(dotV)) {
    const s = dotU > 0 ? -1 : 1;
    const fcX = incCenter.x + incUx * (s * incBox.hx);
    const fcY = incCenter.y + incUy * (s * incBox.hx);
    incFaceId = s > 0 ? 0 : 1;
    inc0 = {
      x: fcX + incVx * incBox.hy,
      y: fcY + incVy * incBox.hy,
      id: (incFaceId << 2) | 0,
    };
    inc1 = {
      x: fcX - incVx * incBox.hy,
      y: fcY - incVy * incBox.hy,
      id: (incFaceId << 2) | 1,
    };
  } else {
    const s = dotV > 0 ? -1 : 1;
    const fcX = incCenter.x + incVx * (s * incBox.hy);
    const fcY = incCenter.y + incVy * (s * incBox.hy);
    incFaceId = s > 0 ? 2 : 3;
    inc0 = {
      x: fcX + incUx * incBox.hx,
      y: fcY + incUy * incBox.hx,
      id: (incFaceId << 2) | 2,
    };
    inc1 = {
      x: fcX - incUx * incBox.hx,
      y: fcY - incUy * incBox.hx,
      id: (incFaceId << 2) | 3,
    };
  }

  const refFaceCenterX = refCenter.x + frontNx * refExtent;
  const refFaceCenterY = refCenter.y + frontNy * refExtent;
  const sideCenter = sideNx * refFaceCenterX + sideNy * refFaceCenterY;
  const frontOffset = frontNx * refFaceCenterX + frontNy * refFaceCenterY;

  const clipped1 = clipSegmentToLine(inc0, inc1, sideNx, sideNy, sideCenter + sideExtent, axis * 2 + 1);
  const clipped2 = clipped1.length === 2
    ? clipSegmentToLine(clipped1[0], clipped1[1], -sideNx, -sideNy, -(sideCenter - sideExtent), axis * 2 + 2)
    : [];

  if (bestSep > 0) {
    const s0 = sideNx * inc0.x + sideNy * inc0.y - sideCenter;
    const s1 = sideNx * inc1.x + sideNy * inc1.y - sideCenter;
    const bothPos = s0 > sideExtent && s1 > sideExtent;
    const bothNeg = s0 < -sideExtent && s1 < -sideExtent;
    if (bothPos || bothNeg || clipped2.length === 0) {
      const cornerSign = (s0 + s1) >= 0 ? 1 : -1;
      const cornerX = refFaceCenterX + sideNx * (cornerSign * sideExtent);
      const cornerY = refFaceCenterY + sideNy * (cornerSign * sideExtent);
      const closest = closestPointOnSegment(cornerX, cornerY, inc0.x, inc0.y, inc1.x, inc1.y);
      const vx = closest.x - cornerX;
      const vy = closest.y - cornerY;
      const dist = Math.hypot(vx, vy);
      if (dist - totalR > speculativeDistance) return null;
      let nx: number;
      let ny: number;
      if (dist > 1e-6) {
        nx = vx / dist;
        ny = vy / dist;
      } else {
        nx = frontNx;
        ny = frontNy;
      }
      const contactNx = refIsA ? nx : -nx;
      const contactNy = refIsA ? ny : -ny;
      const separation = dist - totalR;
      const refR = refIsA ? boxA.radius : boxB.radius;
      const px = cornerX + nx * (refR + separation * 0.5);
      const py = cornerY + ny * (refR + separation * 0.5);
      return {
        nx: contactNx,
        ny: contactNy,
        points: [{ x: px, y: py, separation, featureId: (axis << 8) | (cornerSign > 0 ? 1 : 2) }],
      };
    }
  }

  const contactNx = refIsA ? frontNx : -frontNx;
  const contactNy = refIsA ? frontNy : -frontNy;
  const points: RawManifold['points'] = [];
  const incR = incBox.radius;
  const refR = refBox.radius;

  for (const v of clipped2) {
    const faceSep = frontNx * v.x + frontNy * v.y - frontOffset;
    const separation = faceSep - totalR;
    if (separation <= speculativeDistance) {
      const shift = 0.5 * (faceSep + incR - refR);
      points.push({
        x: v.x - frontNx * shift,
        y: v.y - frontNy * shift,
        separation,
        featureId: (axis << 8) | v.id,
      });
    }
  }

  if (!points.length) return null;
  return { nx: contactNx, ny: contactNy, points };
}

function collideCircleCircle(
  bodyA: Body,
  circleA: CircleShape,
  bodyB: Body,
  circleB: CircleShape,
): RawManifold | null {
  const cA = shapeCenter(bodyA, circleA);
  const cB = shapeCenter(bodyB, circleB);
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;
  const totalR = circleA.radius + circleB.radius;
  const distSq = dx * dx + dy * dy;
  const limit = totalR + speculativeDistance;
  if (distSq > limit * limit) return null;
  const dist = Math.sqrt(distSq);
  const nx = dist > 1e-6 ? dx / dist : 0;
  const ny = dist > 1e-6 ? dy / dist : 1;
  const separation = dist - totalR;
  const shift = circleA.radius + separation * 0.5;
  return {
    nx,
    ny,
    points: [{ x: cA.x + nx * shift, y: cA.y + ny * shift, separation, featureId: 1 }],
  };
}

function collideBoxCircle(
  bodyA: Body,
  boxA: BoxShape,
  bodyB: Body,
  circleB: CircleShape,
): RawManifold | null {
  const cA = shapeCenter(bodyA, boxA);
  const cB = shapeCenter(bodyB, circleB);
  const dx = cB.x - cA.x;
  const dy = cB.y - cA.y;

  const lx = dx * bodyA.cos + dy * bodyA.sin;
  const ly = -dx * bodyA.sin + dy * bodyA.cos;
  const clampedX = Math.max(-boxA.hx, Math.min(boxA.hx, lx));
  const clampedY = Math.max(-boxA.hy, Math.min(boxA.hy, ly));
  const totalR = boxA.radius + circleB.radius;

  const rx = lx - clampedX;
  const ry = ly - clampedY;
  const distSq = rx * rx + ry * ry;

  let localNx: number;
  let localNy: number;
  let separation: number;
  let localPx: number;
  let localPy: number;

  if (distSq > 1e-12) {
    const dist = Math.sqrt(distSq);
    separation = dist - totalR;
    if (separation > speculativeDistance) return null;
    localNx = rx / dist;
    localNy = ry / dist;
    const shift = boxA.radius + separation * 0.5;
    localPx = clampedX + localNx * shift;
    localPy = clampedY + localNy * shift;
  } else {
    const penX = boxA.hx - Math.abs(lx);
    const penY = boxA.hy - Math.abs(ly);
    if (penX < penY) {
      localNx = lx >= 0 ? 1 : -1;
      localNy = 0;
      separation = -(penX + totalR);
      localPx = localNx * boxA.hx;
      localPy = ly;
    } else {
      localNx = 0;
      localNy = ly >= 0 ? 1 : -1;
      separation = -(penY + totalR);
      localPx = lx;
      localPy = localNy * boxA.hy;
    }
  }

  const nx = localNx * bodyA.cos - localNy * bodyA.sin;
  const ny = localNx * bodyA.sin + localNy * bodyA.cos;
  const px = cA.x + localPx * bodyA.cos - localPy * bodyA.sin;
  const py = cA.y + localPx * bodyA.sin + localPy * bodyA.cos;

  return {
    nx,
    ny,
    points: [{ x: px, y: py, separation, featureId: 2 }],
  };
}

export function collideShapes(
  bodyA: Body,
  shapeA: Shape,
  bodyB: Body,
  shapeB: Shape,
): RawManifold | null {
  if (shapeA.kind === 'box' && shapeB.kind === 'box') {
    return collideBoxBox(bodyA, shapeA, bodyB, shapeB);
  }
  if (shapeA.kind === 'circle' && shapeB.kind === 'circle') {
    return collideCircleCircle(bodyA, shapeA, bodyB, shapeB);
  }
  if (shapeA.kind === 'box' && shapeB.kind === 'circle') {
    return collideBoxCircle(bodyA, shapeA, bodyB, shapeB);
  }
  const flipped = collideBoxCircle(bodyB, shapeB as BoxShape, bodyA, shapeA as CircleShape);
  if (!flipped) return null;
  return {
    nx: -flipped.nx,
    ny: -flipped.ny,
    points: flipped.points,
  };
}

export function pointInShape(body: Body, shape: Shape, px: number, py: number, padding = 0) {
  const c = shapeCenter(body, shape);
  const dx = px - c.x;
  const dy = py - c.y;
  if (shape.kind === 'circle') {
    const r = shape.radius + padding;
    return dx * dx + dy * dy <= r * r;
  }
  const lx = dx * body.cos + dy * body.sin;
  const ly = -dx * body.sin + dy * body.cos;
  const cx = Math.max(-shape.hx, Math.min(shape.hx, lx));
  const cy = Math.max(-shape.hy, Math.min(shape.hy, ly));
  const ex = lx - cx;
  const ey = ly - cy;
  const r = shape.radius + padding;
  return ex * ex + ey * ey <= r * r;
}

export function updateBodyBounds(body: Body) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const absCos = Math.abs(body.cos);
  const absSin = Math.abs(body.sin);

  for (const shape of body.shapes) {
    const cx = body.x + shape.cx * body.cos - shape.cy * body.sin;
    const cy = body.y + shape.cx * body.sin + shape.cy * body.cos;
    let ex: number;
    let ey: number;
    if (shape.kind === 'circle') {
      ex = shape.radius;
      ey = shape.radius;
    } else {
      ex = shape.hx * absCos + shape.hy * absSin + shape.radius;
      ey = shape.hx * absSin + shape.hy * absCos + shape.radius;
    }
    if (cx - ex < minX) minX = cx - ex;
    if (cy - ey < minY) minY = cy - ey;
    if (cx + ex > maxX) maxX = cx + ex;
    if (cy + ey > maxY) maxY = cy + ey;
  }

  body.minX = minX;
  body.minY = minY;
  body.maxX = maxX;
  body.maxY = maxY;
}

export function initContactPoint(
  bodyA: Body,
  bodyB: Body,
  nx: number,
  ny: number,
  raw: RawManifold['points'][number],
  cached?: { n: number; t: number },
): ContactPoint {
  const rAx = raw.x - bodyA.x;
  const rAy = raw.y - bodyA.y;
  const rBx = raw.x - bodyB.x;
  const rBy = raw.y - bodyB.y;
  const rnA = rAx * ny - rAy * nx;
  const rnB = rBx * ny - rBy * nx;
  const kN = bodyA.invMass + bodyB.invMass + bodyA.invInertia * rnA * rnA + bodyB.invInertia * rnB * rnB;

  const tx = -ny;
  const ty = nx;
  const rtA = rAx * ty - rAy * tx;
  const rtB = rBx * ty - rBy * tx;
  const kT = bodyA.invMass + bodyB.invMass + bodyA.invInertia * rtA * rtA + bodyB.invInertia * rtB * rtB;

  const rvx = (bodyB.vx - bodyB.w * rBy) - (bodyA.vx - bodyA.w * rAy);
  const rvy = (bodyB.vy + bodyB.w * rBx) - (bodyA.vy + bodyA.w * rAx);

  return {
    x: raw.x,
    y: raw.y,
    separation: raw.separation,
    featureId: raw.featureId,
    normalImpulse: cached ? cached.n : 0,
    tangentImpulse: cached ? cached.t : 0,
    rAx,
    rAy,
    rBx,
    rBy,
    normalMass: kN > 0 ? 1 / kN : 0,
    tangentMass: kT > 0 ? 1 / kT : 0,
    initialVn: rvx * nx + rvy * ny,
  };
}
