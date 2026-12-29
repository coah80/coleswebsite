import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSocialLinks } from '@/hooks/useSocialLinks';
import { BlockLauncher } from '@/blocks/BlockLauncher';
import { getPlatformVisuals } from '@/lib/social-platforms';
import { buildNameShapes } from '@/physics/glyphs';
import type { Body } from '@/physics/types';
import { World } from '@/physics/world';

type Piece =
  | {
      id: 'coah-name';
      kind: 'name';
      label: string;
    }
  | (ReturnType<typeof useSocialLinks>[number] & {
      kind: 'link';
    });

const wallThickness = 220;
const maxKickSpeed = 1650;
const maxKickAngular = 14;
const desktopGravityY = 1120;
const mobileGravityScale = 1040;
const mobileGravityLimit = 1280;
const windowShakeThreshold = 5.5;
const windowShakeCooldown = 85;
const windowShakeVectorScale = 32;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

type DeviceMotionEventWithPermission = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<PermissionState>;
};

type DeviceOrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<PermissionState>;
};

const HomePage = () => {
  const links = useSocialLinks();
  return (
    <BlockLauncher links={links}>
      <GravityScene displayedSocialLinks={links} />
    </BlockLauncher>
  );
};

const GravityScene = ({ displayedSocialLinks }: { displayedSocialLinks: ReturnType<typeof useSocialLinks> }) => {
  const sceneRef = useRef<HTMLElement | null>(null);
  const floorRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<World | null>(null);
  const elementsRef = useRef(new Map<string, HTMLElement>());
  const bodiesByIdRef = useRef(new Map<string, Body>());
  const dynamicBodiesRef = useRef<Body[]>([]);
  const tiltPermissionRequestedRef = useRef(false);
  const motionGravityActiveRef = useRef(false);
  const lastHapticAtRef = useRef(0);
  const lastMotionSampleRef = useRef<{ x: number; y: number; z: number; at: number } | null>(null);
  const lastGravityVectorRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastTiltKickAtRef = useRef(0);
  const lastShakeAtRef = useRef(0);
  const draggingRef = useRef(false);
  const clickStateRef = useRef({
    activeId: '',
    startX: 0,
    startY: 0,
    dragged: false,
    lastDraggedId: '',
    lastDraggedAt: 0,
    lastOpenedId: '',
    lastOpenedAt: 0,
  });
  const [sceneVersion, setSceneVersion] = useState(0);

  const rotateForScreen = useCallback((rawX: number, rawY: number) => {
    const legacyOrientation = (window as Window & { orientation?: number }).orientation;
    const screenAngle = window.screen.orientation?.angle ?? legacyOrientation ?? 0;
    const normalizedAngle = ((screenAngle % 360) + 360) % 360;
    let x = rawX;
    let y = rawY;

    if (normalizedAngle === 90) {
      x = -rawY;
      y = rawX;
    } else if (normalizedAngle === 270) {
      x = rawY;
      y = -rawX;
    } else if (normalizedAngle === 180) {
      x = -rawX;
      y = -rawY;
    }

    return { x, y };
  }, []);

  const kickBodies = useCallback(
    (rawX: number, rawY: number, rawZ: number, strength: number, rotateWithScreen = true) => {
      const world = worldRef.current;
      const bodies = dynamicBodiesRef.current;
      if (!world || !bodies.length) return;

      world.wakeAll();
      const { x, y } = rotateWithScreen ? rotateForScreen(rawX, rawY) : { x: rawX, y: rawY };
      const impulseX = clamp(-x, -1.35, 1.35) * 680 * strength;
      const impulseY = clamp(-y, -1.35, 1.35) * 680 * strength;
      const zLift = -clamp(Math.abs(rawZ), 0, 1.35) * 340 * strength;

      for (const body of bodies) {
        const jitterX = (Math.random() - 0.5) * 190 * strength;
        const jitterY = (Math.random() - 0.5) * 190 * strength;
        body.vx = clamp(body.vx + impulseX + jitterX, -maxKickSpeed, maxKickSpeed);
        body.vy = clamp(body.vy + impulseY + zLift + jitterY, -maxKickSpeed, maxKickSpeed);
        body.w = clamp(body.w + (Math.random() - 0.5) * 9 * strength, -maxKickAngular, maxKickAngular);
      }
    },
    [rotateForScreen],
  );

  useEffect(() => {
    const handleMove = (event: PointerEvent | MouseEvent) => {
      const state = clickStateRef.current;
      if (!state.activeId) return;
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 7) {
        state.dragged = true;
      }
    };

    const handleUp = () => {
      const state = clickStateRef.current;
      if (state.activeId && state.dragged) {
        state.lastDraggedId = state.activeId;
        state.lastDraggedAt = performance.now();
      }
      state.activeId = '';
      state.dragged = false;
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    let resizeTimer = window.setTimeout(() => undefined, 0);
    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        setSceneVersion(version => version + 1);
      }, 140);
    });

    observer.observe(scene);
    return () => {
      window.clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) setSceneVersion(version => version + 1);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
    const canUseMotion = 'DeviceMotionEvent' in window || 'DeviceOrientationEvent' in window;
    if (!isTouchDevice || !canUseMotion) return;

    const applyScreenGravity = (rawX: number, rawY: number) => {
      const world = worldRef.current;
      if (!world) return;

      const { x, y } = rotateForScreen(rawX, rawY);
      const nextGravity = {
        x: clamp(-x * mobileGravityScale, -mobileGravityLimit, mobileGravityLimit),
        y: clamp(-y * mobileGravityScale, -mobileGravityLimit, mobileGravityLimit),
      };
      const now = performance.now();
      const previousGravity = lastGravityVectorRef.current;

      world.setGravity(nextGravity.x, nextGravity.y);

      if (previousGravity) {
        const deltaX = (nextGravity.x - previousGravity.x) / mobileGravityLimit;
        const deltaY = (nextGravity.y - previousGravity.y) / mobileGravityLimit;
        const delta = Math.hypot(deltaX, deltaY);

        if (delta > 0.18 && now - lastTiltKickAtRef.current > 70) {
          lastTiltKickAtRef.current = now;
          kickBodies(deltaX * 1.9, deltaY * 1.9, 0, clamp(delta * 2.4, 0.3, 1.35));
        }
      }

      lastGravityVectorRef.current = { ...nextGravity, at: now };
    };

    const handleMotion = (event: DeviceMotionEvent) => {
      const gravity = event.accelerationIncludingGravity;
      if (!gravity || gravity.x == null || gravity.y == null) return;

      motionGravityActiveRef.current = true;
      applyScreenGravity(clamp(gravity.x / 9.8, -1, 1), clamp(-gravity.y / 9.8, -1, 1));

      const acceleration = event.acceleration;
      if (!acceleration || acceleration.x == null || acceleration.y == null) return;

      const now = performance.now();
      const x = acceleration.x;
      const y = acceleration.y;
      const z = acceleration.z ?? 0;
      const previous = lastMotionSampleRef.current;
      const movement = Math.hypot(x, y, z);
      const jerk = previous ? Math.hypot(x - previous.x, y - previous.y, z - previous.z) : 0;
      const shake = Math.max(movement, jerk * 0.85);
      const impulseSource = previous && jerk > movement * 0.75
        ? { x: x - previous.x, y: y - previous.y, z: z - previous.z }
        : { x, y, z };

      lastMotionSampleRef.current = { x, y, z, at: now };
      if (shake < 4.1 || now - lastShakeAtRef.current < 65) return;

      lastShakeAtRef.current = now;
      kickBodies(
        impulseSource.x / 9.8,
        -impulseSource.y / 9.8,
        impulseSource.z / 9.8,
        clamp((shake - 3) / 9, 0.48, 2.15),
      );
      if ('vibrate' in navigator) navigator.vibrate(12);
    };

    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (motionGravityActiveRef.current || event.beta == null || event.gamma == null) return;
      applyScreenGravity(
        Math.sin(event.gamma * (Math.PI / 180)),
        Math.sin(Math.PI / 4 + event.beta * (Math.PI / 180)),
      );
    };

    window.addEventListener('devicemotion', handleMotion);
    window.addEventListener('deviceorientation', handleOrientation);

    return () => {
      window.removeEventListener('devicemotion', handleMotion);
      window.removeEventListener('deviceorientation', handleOrientation);
      motionGravityActiveRef.current = false;
      lastMotionSampleRef.current = null;
      lastGravityVectorRef.current = null;
    };
  }, [kickBodies, rotateForScreen]);

  useEffect(() => {
    if (window.matchMedia('(pointer: coarse)').matches) return;

    let frameId = 0;
    let lastSample: { x: number; y: number; vx: number; vy: number; at: number } | null = null;
    let lastKickAt = 0;
    const getWindowPosition = () => {
      const positioned = window as Window & { screenLeft?: number; screenTop?: number };
      return {
        x: positioned.screenX ?? positioned.screenLeft ?? 0,
        y: positioned.screenY ?? positioned.screenTop ?? 0,
      };
    };

    const sampleWindowMotion = () => {
      const { x, y } = getWindowPosition();
      const now = performance.now();

      if (lastSample) {
        const dt = Math.max(16, now - lastSample.at);
        const vx = ((x - lastSample.x) / dt) * 16.67;
        const vy = ((y - lastSample.y) / dt) * 16.67;
        const jerkX = vx - lastSample.vx;
        const jerkY = vy - lastSample.vy;
        const movement = Math.hypot(vx, vy);
        const jerk = Math.hypot(jerkX, jerkY);
        const shake = Math.max(movement * 0.65, jerk);

        if (shake > windowShakeThreshold && now - lastKickAt > windowShakeCooldown) {
          const useJerk = jerk > movement * 0.7;
          const sourceX = useJerk ? jerkX : vx;
          const sourceY = useJerk ? jerkY : vy;
          const strength = clamp((shake - 4) / 22, 0.32, 1.45);

          lastKickAt = now;
          kickBodies(
            sourceX / windowShakeVectorScale,
            sourceY / windowShakeVectorScale,
            shake / 48,
            strength,
            false,
          );
        }

        lastSample = { x, y, vx, vy, at: now };
      } else {
        lastSample = { x, y, vx: 0, vy: 0, at: now };
      }

      frameId = window.requestAnimationFrame(sampleWindowMotion);
    };

    frameId = window.requestAnimationFrame(sampleWindowMotion);
    return () => window.cancelAnimationFrame(frameId);
  }, [kickBodies]);

  const requestDeviceTilt = useCallback(async () => {
    if (tiltPermissionRequestedRef.current) return;
    tiltPermissionRequestedRef.current = true;

    const MotionEvent = window.DeviceMotionEvent as DeviceMotionEventWithPermission | undefined;
    const OrientationEvent = window.DeviceOrientationEvent as DeviceOrientationEventWithPermission | undefined;

    try {
      await Promise.all([
        MotionEvent?.requestPermission?.(),
        OrientationEvent?.requestPermission?.(),
      ].filter(Boolean));
    } catch {
      tiltPermissionRequestedRef.current = false;
    }
  }, []);

  const pieces = useMemo<Piece[]>(
    () => [
      { id: 'coah-name', kind: 'name', label: 'coah.' },
      ...displayedSocialLinks.map(link => ({ ...link, kind: 'link' as const })),
    ],
    [displayedSocialLinks],
  );

  const registerElement = useCallback(
    (id: string) => (node: HTMLElement | null) => {
      if (node) elementsRef.current.set(id, node);
      else elementsRef.current.delete(id);
    },
    [],
  );

  const linkUrlById = useMemo(
    () => new Map(displayedSocialLinks.map(link => [link.id, link.url])),
    [displayedSocialLinks],
  );

  const getScenePoint = (clientX: number, clientY: number) => {
    const scene = sceneRef.current;
    if (!scene) return null;
    const rect = scene.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  useLayoutEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const world = new World();
    world.gravityY = desktopGravityY;
    worldRef.current = world;

    const sceneRect = scene.getBoundingClientRect();
    const width = sceneRect.width;
    const floorRect = floorRef.current?.getBoundingClientRect();
    const floorHeight = floorRect ? Math.max(0, sceneRect.bottom - floorRect.top) : 40;
    const playHeight = Math.max(180, sceneRect.height - floorHeight);

    world.setBounds(width, playHeight);
    world.addBody({
      id: 'wall-floor',
      x: width / 2,
      y: playHeight + wallThickness / 2,
      isStatic: true,
      friction: 0.42,
      restitution: 0.12,
      shapes: [{ kind: 'box', cx: 0, cy: 0, hx: width / 2 + wallThickness, hy: wallThickness / 2, radius: 0 }],
    });
    world.addBody({
      id: 'wall-ceiling',
      x: width / 2,
      y: -wallThickness / 2,
      isStatic: true,
      friction: 0.25,
      restitution: 0.1,
      shapes: [{ kind: 'box', cx: 0, cy: 0, hx: width / 2 + wallThickness, hy: wallThickness / 2, radius: 0 }],
    });
    world.addBody({
      id: 'wall-left',
      x: -wallThickness / 2,
      y: playHeight / 2,
      isStatic: true,
      friction: 0.25,
      restitution: 0.12,
      shapes: [{ kind: 'box', cx: 0, cy: 0, hx: wallThickness / 2, hy: playHeight / 2 + wallThickness, radius: 0 }],
    });
    world.addBody({
      id: 'wall-right',
      x: width + wallThickness / 2,
      y: playHeight / 2,
      isStatic: true,
      friction: 0.25,
      restitution: 0.12,
      shapes: [{ kind: 'box', cx: 0, cy: 0, hx: wallThickness / 2, hy: playHeight / 2 + wallThickness, radius: 0 }],
    });

    const measured = new Map<string, { element: HTMLElement; width: number; height: number }>();
    for (const piece of pieces) {
      const element = elementsRef.current.get(piece.id);
      if (!element) continue;
      element.style.opacity = '0';
      element.style.left = '0px';
      element.style.top = '0px';
      element.style.transform = 'none';
      const rect = element.getBoundingClientRect();
      const w = element.offsetWidth || rect.width;
      const h = element.offsetHeight || rect.height;
      measured.set(piece.id, {
        element,
        width: piece.kind === 'name' ? Math.max(w, 200) : Math.max(w, 56),
        height: piece.kind === 'name' ? Math.max(h, 72) : Math.max(h, 56),
      });
    }

    const bodiesById = new Map<string, Body>();
    const dynamicBodies: Body[] = [];
    const nameMeasure = measured.get('coah-name');
    const linkPieces = pieces.filter(piece => piece.kind === 'link');
    const sampleLink = linkPieces.length ? measured.get(linkPieces[0].id) : undefined;
    const cardW = sampleLink?.width ?? 56;
    const cardH = sampleLink?.height ?? 56;

    const gapX = cardW > 100 ? 22 : 16;
    const gapY = cardW > 100 ? 18 : 16;
    const maxCols = cardW > 100 ? 3 : 5;
    const cols = Math.max(1, Math.min(maxCols, Math.floor((width - 24) / (cardW + gapX))));
    const linkRows = Math.ceil(linkPieces.length / cols);

    const nameH = nameMeasure?.height ?? 92;
    const nameY = clamp(nameH * 0.5 + 16, nameH * 0.5 + 8, Math.max(nameH * 0.5 + 8, playHeight * 0.22));
    const linksTop = nameY + nameH * 0.5 + gapY + cardH * 0.5;
    const maxLinksSpan = Math.min(playHeight - cardH * 0.5 - 12 - linksTop, (cardH + gapY) * Math.max(1, linkRows - 1));
    const stepY = linkRows > 1 ? Math.max(cardH * 0.85, maxLinksSpan / (linkRows - 1)) : 0;

    if (nameMeasure) {
      const nameShapes = buildNameShapes(nameMeasure.element, nameMeasure.width, nameMeasure.height);
      const body = world.addBody({
        id: 'coah-name',
        x: clamp(width * 0.5, nameMeasure.width * 0.5 + 10, width - nameMeasure.width * 0.5 - 10),
        y: nameY,
        angle: -0.04,
        density: 0.0011,
        friction: 0.36,
        restitution: 0.14,
        shapes: nameShapes,
      });
      body.vx = -40;
      body.vy = -30;
      body.w = -0.35;
      bodiesById.set('coah-name', body);
      dynamicBodies.push(body);
    }

    linkPieces.forEach((piece, index) => {
      const size = measured.get(piece.id);
      if (!size) return;

      const row = Math.floor(index / cols);
      const col = index % cols;
      const inRow = Math.min(cols, linkPieces.length - row * cols);
      const rowSpan = inRow * size.width + (inRow - 1) * gapX;
      const rowStart = (width - rowSpan) * 0.5 + size.width * 0.5;
      const stagger = row % 2 === 0 ? -8 : 8;
      const x = clamp(
        rowStart + col * (size.width + gapX) + stagger,
        size.width * 0.5 + 8,
        width - size.width * 0.5 - 8,
      );
      const y = clamp(
        linksTop + row * stepY + (col % 2 === 0 ? -4 : 4),
        size.height * 0.5 + 8,
        playHeight - size.height * 0.5 - 8,
      );
      const radius = Math.min(8, size.width * 0.25, size.height * 0.25);

      const body = world.addBody({
        id: piece.id,
        x,
        y,
        angle: (index % 2 === 0 ? 1 : -1) * (0.045 + (index % 4) * 0.012),
        density: 0.001,
        friction: 0.34,
        restitution: 0.15,
        shapes: [{
          kind: 'box',
          cx: 0,
          cy: 0,
          hx: Math.max(1, size.width * 0.5 - radius),
          hy: Math.max(1, size.height * 0.5 - radius),
          radius,
        }],
      });
      body.vx = (col - (inRow - 1) * 0.5) * 45;
      body.vy = -50 + row * 15;
      body.w = (index % 2 === 0 ? -1 : 1) * 0.45;
      bodiesById.set(piece.id, body);
      dynamicBodies.push(body);
    });

    bodiesByIdRef.current = bodiesById;
    dynamicBodiesRef.current = dynamicBodies;

    world.onImpact = ({ speed, hitWall }) => {
      const canVibrate = window.matchMedia('(pointer: coarse)').matches &&
        'vibrate' in navigator &&
        (!navigator.userActivation || navigator.userActivation.hasBeenActive);
      if (!canVibrate) return;
      if (speed < (hitWall ? 160 : 220)) return;
      const now = performance.now();
      if (now - lastHapticAtRef.current < 85) return;
      lastHapticAtRef.current = now;
      navigator.vibrate(12);
    };

    const syncedSleep = new Set<string>();
    const revealed = new Set<string>();
    let lastTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      world.step(dt);

      bodiesById.forEach((body, id) => {
        if (body.sleeping && syncedSleep.has(id)) return;
        const entry = measured.get(id);
        if (!entry) return;

        const visualX = body.x + body.visualOffsetX * body.cos - body.visualOffsetY * body.sin;
        const visualY = body.y + body.visualOffsetX * body.sin + body.visualOffsetY * body.cos;
        const tx = visualX - entry.width * 0.5;
        const ty = visualY - entry.height * 0.5;
        entry.element.style.transform =
          `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${body.angle.toFixed(4)}rad)`;
        if (!revealed.has(id)) {
          entry.element.style.opacity = '1';
          revealed.add(id);
        }
        if (body.sleeping) syncedSleep.add(id);
        else syncedSleep.delete(id);
      });

      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(frameId);
      world.endGrab();
      if (worldRef.current === world) worldRef.current = null;
      draggingRef.current = false;
      bodiesByIdRef.current.clear();
      dynamicBodiesRef.current = [];
    };
  }, [pieces, sceneVersion]);

  const openLink = (url: string) => {
    if (url.startsWith('mailto:')) {
      window.location.href = url;
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleScenePointerDownCapture = (event: React.PointerEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('button')) return;

    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      requestDeviceTilt();
    }

    const point = getScenePoint(event.clientX, event.clientY);
    const world = worldRef.current;
    if (!point || !world) return;

    const hit = world.queryPoint(point.x, point.y, 6);
    if (!hit) return;

    world.startGrab(hit, point.x, point.y);
    draggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);

    clickStateRef.current.activeId = hit.id;
    clickStateRef.current.startX = event.clientX;
    clickStateRef.current.startY = event.clientY;
    clickStateRef.current.dragged = false;
    event.preventDefault();
  };

  const handleScenePointerMoveCapture = (event: React.PointerEvent<HTMLElement>) => {
    if (!draggingRef.current) return;
    const point = getScenePoint(event.clientX, event.clientY);
    const world = worldRef.current;
    if (!point || !world) return;

    const clickState = clickStateRef.current;
    if (Math.hypot(event.clientX - clickState.startX, event.clientY - clickState.startY) > 7) {
      clickState.dragged = true;
    }

    world.moveGrab(point.x, point.y);
    event.preventDefault();
  };

  const maybeOpenSceneLink = (event: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => {
    const state = clickStateRef.current;
    const moved = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
    const url = linkUrlById.get(state.activeId);
    const recentlyOpened = state.lastOpenedId === state.activeId && performance.now() - state.lastOpenedAt < 700;

    if (url && !recentlyOpened && !state.dragged && moved <= 9) {
      event.preventDefault();
      event.stopPropagation();
      state.lastOpenedId = state.activeId;
      state.lastOpenedAt = performance.now();
      openLink(url);
    }
  };

  const handleScenePointerUpCapture = (event: React.PointerEvent<HTMLElement>) => {
    if (draggingRef.current) {
      worldRef.current?.endGrab();
      draggingRef.current = false;
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    maybeOpenSceneLink(event);
  };

  const handleScenePointerCancelCapture = (event: React.PointerEvent<HTMLElement>) => {
    if (draggingRef.current) {
      worldRef.current?.endGrab();
      draggingRef.current = false;
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    clickStateRef.current.activeId = '';
    clickStateRef.current.dragged = false;
  };

  const handleLinkClick = (id: string) => (event: React.MouseEvent<HTMLAnchorElement>) => {
    const state = clickStateRef.current;
    const recentlyDragged = state.lastDraggedId === id && performance.now() - state.lastDraggedAt < 450;
    const recentlyOpened = state.lastOpenedId === id && performance.now() - state.lastOpenedAt < 700;

    if (state.dragged || recentlyDragged || recentlyOpened) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <main
      ref={sceneRef}
      aria-label="coah links gravity scene"
      onPointerDownCapture={handleScenePointerDownCapture}
      onPointerMoveCapture={handleScenePointerMoveCapture}
      onPointerUpCapture={handleScenePointerUpCapture}
      onPointerCancelCapture={handleScenePointerCancelCapture}
      className="gravity-scene fixed inset-0 h-[100dvh] max-h-[100dvh] w-full overflow-hidden overscroll-none bg-ctp-base text-ctp-text touch-none select-none"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div ref={floorRef} className="gravity-floor absolute inset-x-0 bottom-0 h-10 bg-ctp-crust/35">
          <div className="absolute inset-x-0 bottom-full h-px bg-ctp-surface1/50" />
        </div>
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center whitespace-nowrap font-heading text-2xl font-black text-ctp-text/15 sm:text-4xl md:text-5xl"
      >
        18 - bad coder
      </div>

      {pieces.map(piece => {
        if (piece.kind === 'name') {
          return (
            <div
              key={piece.id}
              ref={registerElement(piece.id)}
              className="gravity-name pointer-events-none absolute left-0 top-0 z-10 cursor-grab whitespace-nowrap font-heading text-7xl font-black leading-none text-ctp-text opacity-0 will-change-transform active:cursor-grabbing sm:text-8xl md:text-9xl lg:text-[10rem]"
            >
              coah<span className="text-ctp-mauve">.</span>
            </div>
          );
        }

        const { icon: IconComponent } = getPlatformVisuals(piece.name, piece.url);

        return (
          <a
            key={piece.id}
            ref={registerElement(piece.id)}
            href={piece.url}
            target={piece.url.startsWith('mailto:') ? undefined : '_blank'}
            rel={piece.url.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
            onClick={handleLinkClick(piece.id)}
            onDragStart={event => event.preventDefault()}
            className="pointer-events-none group absolute left-0 top-0 z-10 grid h-14 w-14 cursor-grab place-items-center rounded-lg border bg-ctp-mantle text-left opacity-0 transition-colors will-change-transform hover:bg-ctp-surface0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ctp-mauve active:cursor-grabbing sm:flex sm:h-auto sm:min-h-[4.5rem] sm:w-[21rem] sm:items-center sm:gap-3 sm:px-3 sm:py-3"
            aria-label={`${piece.name}: ${piece.handle}`}
            data-gravity-link-id={piece.id}
            draggable={false}
            style={{ borderColor: piece.borderColor }}
          >
            <span className="pointer-events-none grid h-9 w-9 flex-none place-items-center">
              <IconComponent className="h-5 w-5" style={{ color: piece.solid }} />
            </span>
            <span className="pointer-events-none hidden min-w-0 flex-1 sm:block">
              <span className="block truncate font-data text-base font-bold leading-tight text-ctp-text">
                {piece.name}
              </span>
              <span className="block truncate font-body text-sm leading-tight text-ctp-overlay1">
                {piece.handle}
              </span>
            </span>
          </a>
        );
      })}
    </main>
  );
};

export default HomePage;
