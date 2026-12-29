import { collideShapes, initContactPoint, pointInShape, speculativeDistance, updateBodyBounds } from './collide';
import type { Body, BodyDef, Manifold, Shape } from './types';

interface SoftConstraint {
  biasRate: number;
  massScale: number;
  impulseScale: number;
}

interface MouseGrab {
  body: Body;
  localX: number;
  localY: number;
  targetX: number;
  targetY: number;
  impulseX: number;
  impulseY: number;
}

export interface WorldBounds {
  width: number;
  height: number;
}

export interface ImpactEvent {
  speed: number;
  hitWall: boolean;
}

function makeSoft(hertz: number, dampingRatio: number, h: number): SoftConstraint {
  const omega = 2 * Math.PI * hertz;
  const a1 = 2 * dampingRatio + omega * h;
  const a2 = h * omega * a1;
  const a3 = 1 / (1 + a2);
  return {
    biasRate: omega / a1,
    massScale: a2 * a3,
    impulseScale: a3,
  };
}

function computeMassProps(shapes: Shape[], density: number) {
  let totalMass = 0;
  let comX = 0;
  let comY = 0;
  const parts: { m: number; cx: number; cy: number; iLocal: number }[] = [];

  for (const shape of shapes) {
    let area: number;
    let iUnit: number;
    if (shape.kind === 'circle') {
      area = Math.PI * shape.radius * shape.radius;
      iUnit = 0.5 * shape.radius * shape.radius;
    } else {
      const w = (shape.hx + shape.radius) * 2;
      const h = (shape.hy + shape.radius) * 2;
      area = w * h;
      iUnit = (w * w + h * h) / 12;
    }
    const m = Math.max(1e-4, area * density);
    totalMass += m;
    comX += shape.cx * m;
    comY += shape.cy * m;
    parts.push({ m, cx: shape.cx, cy: shape.cy, iLocal: m * iUnit });
  }

  comX /= totalMass;
  comY /= totalMass;

  let inertia = 0;
  for (const part of parts) {
    const dx = part.cx - comX;
    const dy = part.cy - comY;
    inertia += part.iLocal + part.m * (dx * dx + dy * dy);
  }

  return { mass: totalMass, inertia: Math.max(inertia, 1), comX, comY };
}

const subSteps = 4;
const velocityIterations = 6;
const relaxIterations = 2;
const fixedDt = 1 / 60;
const contactHertz = 45;
const contactDampingRatio = 2.2;
const maxPushVelocity = 480;
const restitutionThreshold = 90;
const maxLinearSpeed = 2400;
const maxAngularSpeed = 22;
const sleepLinearSq = 14 * 14;
const sleepAngular = 0.08;
const wakeLinearSq = 24 * 24;
const wakeAngular = 0.14;
const sleepDelay = 0.4;

export class World {
  gravityX = 0;
  gravityY = 1480;
  bodies: Body[] = [];
  onImpact?: (event: ImpactEvent) => void;

  private accumulator = 0;
  private cache = new Map<string, { n: number; t: number }>();
  private grab: MouseGrab | null = null;
  private bounds: WorldBounds | null = null;

  setBounds(width: number, height: number) {
    this.bounds = { width, height };
  }

  addBody(def: BodyDef): Body {
    const isStatic = Boolean(def.isStatic);
    const density = def.density ?? 0.001;
    let mass = 0;
    let invMass = 0;
    let inertia = 0;
    let invInertia = 0;
    let visualOffsetX = 0;
    let visualOffsetY = 0;
    let shapes: Shape[];

    if (isStatic) {
      shapes = def.shapes.map(shape => ({ ...shape }));
    } else {
      const props = computeMassProps(def.shapes, density);
      mass = props.mass;
      invMass = 1 / mass;
      inertia = props.inertia;
      invInertia = 1 / inertia;
      visualOffsetX = -props.comX;
      visualOffsetY = -props.comY;
      shapes = def.shapes.map(shape => ({
        ...shape,
        cx: shape.cx - props.comX,
        cy: shape.cy - props.comY,
      }));
    }

    const angle = def.angle ?? 0;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x = def.x - (visualOffsetX * cos - visualOffsetY * sin);
    const y = def.y - (visualOffsetX * sin + visualOffsetY * cos);

    const body: Body = {
      id: def.id,
      index: this.bodies.length,
      isStatic,
      shapes,
      visualOffsetX,
      visualOffsetY,
      x,
      y,
      angle,
      cos,
      sin,
      vx: 0,
      vy: 0,
      w: 0,
      mass,
      invMass,
      inertia,
      invInertia,
      friction: def.friction ?? 0.34,
      restitution: def.restitution ?? 0.14,
      linearDamping: def.linearDamping ?? 0.35,
      angularDamping: def.angularDamping ?? 0.45,
      sleeping: false,
      sleepTime: 0,
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
    };

    updateBodyBounds(body);
    this.bodies.push(body);
    return body;
  }

  wake(body: Body) {
    if (body.isStatic) return;
    body.sleeping = false;
    body.sleepTime = 0;
  }

  wakeConnected(root: Body) {
    if (root.isStatic) return;
    const stack = [root];
    const seen = new Set<Body>([root]);
    const pad = speculativeDistance + 3;
    while (stack.length) {
      const current = stack.pop()!;
      this.wake(current);
      for (const other of this.bodies) {
        if (other.isStatic || seen.has(other)) continue;
        if (
          current.maxX + pad < other.minX ||
          other.maxX + pad < current.minX ||
          current.maxY + pad < other.minY ||
          other.maxY + pad < current.minY
        ) {
          continue;
        }
        seen.add(other);
        stack.push(other);
      }
    }
  }

  wakeAll() {
    for (const body of this.bodies) {
      if (!body.isStatic) {
        body.sleeping = false;
        body.sleepTime = 0;
      }
    }
  }

  setGravity(gx: number, gy: number) {
    if (Math.hypot(gx - this.gravityX, gy - this.gravityY) > 15) {
      this.wakeAll();
    }
    this.gravityX = gx;
    this.gravityY = gy;
  }

  queryPoint(x: number, y: number, padding = 0): Body | null {
    let best: Body | null = null;
    let bestDist = Infinity;
    for (const body of this.bodies) {
      if (body.isStatic) continue;
      if (x < body.minX - padding || x > body.maxX + padding || y < body.minY - padding || y > body.maxY + padding) {
        continue;
      }
      for (const shape of body.shapes) {
        if (!pointInShape(body, shape, x, y, padding)) continue;
        const d = Math.hypot(x - body.x, y - body.y);
        if (d < bestDist) {
          bestDist = d;
          best = body;
        }
        break;
      }
    }
    return best;
  }

  startGrab(body: Body, worldX: number, worldY: number) {
    if (body.isStatic) return;
    this.wakeConnected(body);
    const dx = worldX - body.x;
    const dy = worldY - body.y;
    this.grab = {
      body,
      localX: dx * body.cos + dy * body.sin,
      localY: -dx * body.sin + dy * body.cos,
      targetX: worldX,
      targetY: worldY,
      impulseX: 0,
      impulseY: 0,
    };
  }

  moveGrab(worldX: number, worldY: number) {
    if (!this.grab) return;
    this.wakeConnected(this.grab.body);
    this.grab.targetX = worldX;
    this.grab.targetY = worldY;
  }

  endGrab() {
    if (!this.grab) return;
    const body = this.grab.body;
    body.vx = Math.max(-maxLinearSpeed, Math.min(maxLinearSpeed, body.vx));
    body.vy = Math.max(-maxLinearSpeed, Math.min(maxLinearSpeed, body.vy));
    body.w = Math.max(-maxAngularSpeed, Math.min(maxAngularSpeed, body.w));
    this.grab = null;
  }

  step(deltaSeconds: number) {
    const clamped = Math.min(Math.max(deltaSeconds, 0), 1 / 30);
    this.accumulator += clamped;
    while (this.accumulator >= fixedDt) {
      this.stepFixed(fixedDt);
      this.accumulator -= fixedDt;
    }
  }

  stepFixed(dt: number) {
    const h = dt / subSteps;
    const soft = makeSoft(contactHertz, contactDampingRatio, h);
    const grabSoft = makeSoft(9.5, 0.9, h);
    let maxImpact = 0;
    let impactWall = false;

    let lastManifolds: Manifold[] = [];

    for (let s = 0; s < subSteps; s++) {
      this.integrateForces(h);
      const manifolds = this.detectCollisions();
      if (this.grab) {
        this.grab.impulseX = 0;
        this.grab.impulseY = 0;
      }

      for (const m of manifolds) {
        const aMoving = !m.bodyA.isStatic && !m.bodyA.sleeping &&
          (m.bodyA.vx * m.bodyA.vx + m.bodyA.vy * m.bodyA.vy > wakeLinearSq || Math.abs(m.bodyA.w) > wakeAngular);
        const bMoving = !m.bodyB.isStatic && !m.bodyB.sleeping &&
          (m.bodyB.vx * m.bodyB.vx + m.bodyB.vy * m.bodyB.vy > wakeLinearSq || Math.abs(m.bodyB.w) > wakeAngular);
        if (aMoving && m.bodyB.sleeping) this.wake(m.bodyB);
        if (bMoving && m.bodyA.sleeping) this.wake(m.bodyA);
        for (const cp of m.points) {
          if (cp.separation <= 0.5 && -cp.initialVn > maxImpact) {
            maxImpact = -cp.initialVn;
            impactWall = m.bodyA.isStatic || m.bodyB.isStatic;
          }
        }
      }

      this.warmStart(manifolds);

      for (let i = 0; i < velocityIterations; i++) {
        this.solveGrab(grabSoft, h);
        this.solveManifolds(manifolds, soft, h, true);
      }

      this.integratePositions(h);

      for (let i = 0; i < relaxIterations; i++) {
        this.solveManifolds(manifolds, soft, h, false);
      }

      this.projectPenetration(manifolds);
      this.containBounds();
      this.storeCache(manifolds);
      lastManifolds = manifolds;
    }

    if (this.onImpact && maxImpact > (impactWall ? 130 : 190)) {
      this.onImpact({ speed: maxImpact, hitWall: impactWall });
    }

    this.updateSleep(dt, lastManifolds);
  }

  private integrateForces(h: number) {
    for (const body of this.bodies) {
      if (body.isStatic || body.sleeping) continue;
      body.vx += this.gravityX * h;
      body.vy += this.gravityY * h;
      const linScale = 1 / (1 + h * body.linearDamping);
      const angScale = 1 / (1 + h * (this.grab?.body === body ? body.angularDamping + 5 : body.angularDamping));
      body.vx *= linScale;
      body.vy *= linScale;
      body.w *= angScale;

      const speedSq = body.vx * body.vx + body.vy * body.vy;
      if (speedSq > maxLinearSpeed * maxLinearSpeed) {
        const scale = maxLinearSpeed / Math.sqrt(speedSq);
        body.vx *= scale;
        body.vy *= scale;
      }
      if (Math.abs(body.w) > maxAngularSpeed) {
        body.w = Math.sign(body.w) * maxAngularSpeed;
      }
    }
  }

  private detectCollisions(): Manifold[] {
    const manifolds: Manifold[] = [];
    const count = this.bodies.length;

    for (let i = 0; i < count; i++) {
      const bodyA = this.bodies[i];
      for (let j = i + 1; j < count; j++) {
        const bodyB = this.bodies[j];
        if (bodyA.isStatic && bodyB.isStatic) continue;
        if (bodyA.sleeping && bodyB.sleeping) continue;
        if (bodyA.isStatic && bodyB.sleeping) continue;
        if (bodyB.isStatic && bodyA.sleeping) continue;
        if (
          bodyA.maxX + speculativeDistance < bodyB.minX ||
          bodyB.maxX + speculativeDistance < bodyA.minX ||
          bodyA.maxY + speculativeDistance < bodyB.minY ||
          bodyB.maxY + speculativeDistance < bodyA.minY
        ) {
          continue;
        }

        const friction = Math.sqrt(bodyA.friction * bodyB.friction);
        const restitution = Math.max(bodyA.restitution, bodyB.restitution);

        for (let si = 0; si < bodyA.shapes.length; si++) {
          const shapeA = bodyA.shapes[si];
          for (let sj = 0; sj < bodyB.shapes.length; sj++) {
            const shapeB = bodyB.shapes[sj];
            const raw = collideShapes(bodyA, shapeA, bodyB, shapeB);
            if (!raw) continue;
            const points = raw.points.map(pt => {
              const key = `${bodyA.index}:${si}:${bodyB.index}:${sj}:${pt.featureId}`;
              return initContactPoint(bodyA, bodyB, raw.nx, raw.ny, pt, this.cache.get(key));
            });
            manifolds.push({
              bodyA,
              bodyB,
              shapeIndexA: si,
              shapeIndexB: sj,
              nx: raw.nx,
              ny: raw.ny,
              friction,
              restitution,
              points,
            });
          }
        }
      }
    }

    return manifolds;
  }

  private warmStart(manifolds: Manifold[]) {
    for (const m of manifolds) {
      const a = m.bodyA;
      const b = m.bodyB;
      const nx = m.nx;
      const ny = m.ny;
      const tx = -ny;
      const ty = nx;

      for (const cp of m.points) {
        const px = cp.normalImpulse * nx + cp.tangentImpulse * tx;
        const py = cp.normalImpulse * ny + cp.tangentImpulse * ty;
        if (px === 0 && py === 0) continue;
        a.vx -= a.invMass * px;
        a.vy -= a.invMass * py;
        a.w -= a.invInertia * (cp.rAx * py - cp.rAy * px);
        b.vx += b.invMass * px;
        b.vy += b.invMass * py;
        b.w += b.invInertia * (cp.rBx * py - cp.rBy * px);
      }
    }
  }

  private solveGrab(soft: SoftConstraint, h: number) {
    const grab = this.grab;
    if (!grab) return;
    const body = grab.body;
    const rx = grab.localX * body.cos - grab.localY * body.sin;
    const ry = grab.localX * body.sin + grab.localY * body.cos;

    const k00 = body.invMass + body.invInertia * ry * ry;
    const k01 = -body.invInertia * rx * ry;
    const k11 = body.invMass + body.invInertia * rx * rx;
    const det = k00 * k11 - k01 * k01;
    if (det <= 1e-12) return;

    const invDet = 1 / det;
    const m00 = k11 * invDet;
    const m01 = -k01 * invDet;
    const m11 = k00 * invDet;

    const targetX = this.bounds ? Math.max(8, Math.min(this.bounds.width - 8, grab.targetX)) : grab.targetX;
    const targetY = this.bounds ? Math.max(8, Math.min(this.bounds.height - 8, grab.targetY)) : grab.targetY;
    const errX = body.x + rx - targetX;
    const errY = body.y + ry - targetY;

    const vx = body.vx - body.w * ry;
    const vy = body.vy + body.w * rx;

    const cdotX = vx + soft.biasRate * errX;
    const cdotY = vy + soft.biasRate * errY;

    let jx = -soft.massScale * (m00 * cdotX + m01 * cdotY) - soft.impulseScale * grab.impulseX;
    let jy = -soft.massScale * (m01 * cdotX + m11 * cdotY) - soft.impulseScale * grab.impulseY;

    const maxImpulse = body.mass * 14000 * h;
    const nextX = grab.impulseX + jx;
    const nextY = grab.impulseY + jy;
    const mag = Math.hypot(nextX, nextY);
    if (mag > maxImpulse) {
      const s = maxImpulse / mag;
      jx = nextX * s - grab.impulseX;
      jy = nextY * s - grab.impulseY;
      grab.impulseX = nextX * s;
      grab.impulseY = nextY * s;
    } else {
      grab.impulseX = nextX;
      grab.impulseY = nextY;
    }

    body.vx += body.invMass * jx;
    body.vy += body.invMass * jy;
    body.w += body.invInertia * (rx * jy - ry * jx);
  }

  private solveManifolds(manifolds: Manifold[], soft: SoftConstraint, h: number, useBias: boolean) {
    const invH = 1 / h;

    for (const m of manifolds) {
      const a = m.bodyA;
      const b = m.bodyB;
      const nx = m.nx;
      const ny = m.ny;
      const tx = -ny;
      const ty = nx;

      for (const cp of m.points) {
        let rvx = (b.vx - b.w * cp.rBy) - (a.vx - a.w * cp.rAy);
        let rvy = (b.vy + b.w * cp.rBx) - (a.vy + a.w * cp.rAx);
        const vn = rvx * nx + rvy * ny;

        let bias = 0;
        let massScale = 1;
        let impulseScale = 0;

        if (cp.separation > 0) {
          bias = cp.separation * invH;
        } else if (useBias) {
          const push = Math.max(soft.biasRate * cp.separation, -maxPushVelocity);
          const bounce = cp.initialVn < -restitutionThreshold ? m.restitution * cp.initialVn : 0;
          bias = Math.min(push, bounce);
          massScale = soft.massScale;
          impulseScale = soft.impulseScale;
        }

        let dJn = -massScale * cp.normalMass * (vn + bias) - impulseScale * cp.normalImpulse;
        const nextJn = Math.max(cp.normalImpulse + dJn, 0);
        dJn = nextJn - cp.normalImpulse;
        cp.normalImpulse = nextJn;

        const pnx = dJn * nx;
        const pny = dJn * ny;
        a.vx -= a.invMass * pnx;
        a.vy -= a.invMass * pny;
        a.w -= a.invInertia * (cp.rAx * pny - cp.rAy * pnx);
        b.vx += b.invMass * pnx;
        b.vy += b.invMass * pny;
        b.w += b.invInertia * (cp.rBx * pny - cp.rBy * pnx);

        rvx = (b.vx - b.w * cp.rBy) - (a.vx - a.w * cp.rAy);
        rvy = (b.vy + b.w * cp.rBx) - (a.vy + a.w * cp.rAx);
        const vt = rvx * tx + rvy * ty;
        let dJt = -cp.tangentMass * vt;
        const maxFriction = m.friction * cp.normalImpulse;
        const nextJt = Math.max(-maxFriction, Math.min(maxFriction, cp.tangentImpulse + dJt));
        dJt = nextJt - cp.tangentImpulse;
        cp.tangentImpulse = nextJt;

        const ptx = dJt * tx;
        const pty = dJt * ty;
        a.vx -= a.invMass * ptx;
        a.vy -= a.invMass * pty;
        a.w -= a.invInertia * (cp.rAx * pty - cp.rAy * ptx);
        b.vx += b.invMass * ptx;
        b.vy += b.invMass * pty;
        b.w += b.invInertia * (cp.rBx * pty - cp.rBy * ptx);
      }
    }
  }

  private integratePositions(h: number) {
    for (const body of this.bodies) {
      if (body.isStatic || body.sleeping) continue;
      body.x += body.vx * h;
      body.y += body.vy * h;
      body.angle += body.w * h;
      body.cos = Math.cos(body.angle);
      body.sin = Math.sin(body.angle);
      updateBodyBounds(body);
    }
  }

  private projectPenetration(manifolds: Manifold[]) {
    const slop = 0.2;
    for (const m of manifolds) {
      const a = m.bodyA;
      const b = m.bodyB;
      const invTotal = a.invMass + b.invMass;
      if (invTotal <= 0) continue;
      let deepest = 0;
      for (const cp of m.points) {
        if (-cp.separation > deepest) deepest = -cp.separation;
      }
      if (deepest <= slop) continue;
      const push = Math.min((deepest - slop) * 0.45, 4) / invTotal;
      const dx = m.nx * push;
      const dy = m.ny * push;
      if (!a.isStatic) {
        a.x -= dx * a.invMass;
        a.y -= dy * a.invMass;
        updateBodyBounds(a);
      }
      if (!b.isStatic) {
        b.x += dx * b.invMass;
        b.y += dy * b.invMass;
        updateBodyBounds(b);
      }
    }
  }

  private containBounds() {
    if (!this.bounds) return;
    const { width, height } = this.bounds;
    for (const body of this.bodies) {
      if (body.isStatic || body.sleeping) continue;
      let shifted = false;
      if (body.minX < 0) {
        body.x -= body.minX;
        if (body.vx < 0) body.vx = 0;
        shifted = true;
      } else if (body.maxX > width) {
        body.x -= body.maxX - width;
        if (body.vx > 0) body.vx = 0;
        shifted = true;
      }
      if (body.minY < 0) {
        body.y -= body.minY;
        if (body.vy < 0) body.vy = 0;
        shifted = true;
      } else if (body.maxY > height) {
        body.y -= body.maxY - height;
        if (body.vy > 0) body.vy = 0;
        shifted = true;
      }
      if (shifted) updateBodyBounds(body);
    }
  }

  private storeCache(manifolds: Manifold[]) {
    this.cache.clear();
    for (const m of manifolds) {
      for (const cp of m.points) {
        const key = `${m.bodyA.index}:${m.shapeIndexA}:${m.bodyB.index}:${m.shapeIndexB}:${cp.featureId}`;
        this.cache.set(key, { n: cp.normalImpulse, t: cp.tangentImpulse });
      }
    }
  }

  private updateSleep(dt: number, manifolds: Manifold[]) {
    if (this.grab) {
      this.wake(this.grab.body);
    }
    const adjacency = new Map<Body, Body[]>();
    for (const m of manifolds) {
      if (m.bodyA.isStatic || m.bodyB.isStatic) continue;
      if (!m.points.some(cp => cp.separation <= 1)) continue;
      let listA = adjacency.get(m.bodyA);
      if (!listA) { listA = []; adjacency.set(m.bodyA, listA); }
      listA.push(m.bodyB);
      let listB = adjacency.get(m.bodyB);
      if (!listB) { listB = []; adjacency.set(m.bodyB, listB); }
      listB.push(m.bodyA);
    }

    const visited = new Set<Body>();
    for (const root of this.bodies) {
      if (root.isStatic || root.sleeping || visited.has(root)) continue;
      const island: Body[] = [];
      const stack = [root];
      visited.add(root);
      while (stack.length) {
        const current = stack.pop()!;
        island.push(current);
        for (const neighbor of adjacency.get(current) ?? []) {
          if (!neighbor.isStatic && !neighbor.sleeping && !visited.has(neighbor)) {
            visited.add(neighbor);
            stack.push(neighbor);
          }
        }
      }

      let minSleep = Infinity;
      for (const body of island) {
        const speedSq = body.vx * body.vx + body.vy * body.vy;
        if (this.grab?.body === body || speedSq >= sleepLinearSq || Math.abs(body.w) >= sleepAngular) {
          body.sleepTime = 0;
          minSleep = 0;
        } else {
          body.sleepTime += dt;
          if (body.sleepTime < minSleep) minSleep = body.sleepTime;
        }
      }

      if (minSleep >= sleepDelay) {
        for (const body of island) {
          body.sleeping = true;
          body.vx = 0;
          body.vy = 0;
          body.w = 0;
        }
      }
    }
  }
}
