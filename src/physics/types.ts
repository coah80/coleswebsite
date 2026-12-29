export interface Vec2 {
  x: number;
  y: number;
}

export interface BoxShape {
  kind: 'box';
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  radius: number;
}

export interface CircleShape {
  kind: 'circle';
  cx: number;
  cy: number;
  radius: number;
}

export type Shape = BoxShape | CircleShape;

export interface BodyDef {
  id: string;
  x: number;
  y: number;
  angle?: number;
  isStatic?: boolean;
  density?: number;
  friction?: number;
  restitution?: number;
  linearDamping?: number;
  angularDamping?: number;
  shapes: Shape[];
}

export interface Body {
  readonly id: string;
  readonly index: number;
  readonly isStatic: boolean;
  readonly shapes: Shape[];
  readonly visualOffsetX: number;
  readonly visualOffsetY: number;
  x: number;
  y: number;
  angle: number;
  cos: number;
  sin: number;
  vx: number;
  vy: number;
  w: number;
  mass: number;
  invMass: number;
  inertia: number;
  invInertia: number;
  friction: number;
  restitution: number;
  linearDamping: number;
  angularDamping: number;
  sleeping: boolean;
  sleepTime: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ContactPoint {
  x: number;
  y: number;
  separation: number;
  featureId: number;
  normalImpulse: number;
  tangentImpulse: number;
  rAx: number;
  rAy: number;
  rBx: number;
  rBy: number;
  normalMass: number;
  tangentMass: number;
  initialVn: number;
}

export interface Manifold {
  bodyA: Body;
  bodyB: Body;
  shapeIndexA: number;
  shapeIndexB: number;
  nx: number;
  ny: number;
  friction: number;
  restitution: number;
  points: ContactPoint[];
}
