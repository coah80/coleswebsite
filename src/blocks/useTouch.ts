import { useEffect, useRef, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';
import { columns } from './game';
import type { useGame } from './useGame';

const pressTime = 420;
const flickTime = 300;
const slop = 10;

interface Touch {
  x: number;
  y: number;
  fromY: number;
  since: number;
  step: number;
  axis?: 'x' | 'y';
  falling?: boolean;
  target: HTMLElement;
  card: HTMLAnchorElement | null;
  timer?: number;
}

export function useTouch({ game, move, press, release }: ReturnType<typeof useGame>) {
  const ref = useRef<HTMLElement>(null);
  const touches = useRef(new Map<number, Touch>());
  const opening = useRef<HTMLAnchorElement | null>(null);

  const forget = (id: number) => {
    const touch = touches.current.get(id);
    if (!touch) return;
    clearTimeout(touch.timer);
    release(String(id));
    touches.current.delete(id);
    const pressed = touch.card?.hasAttribute('data-pressed');
    touch.card?.removeAttribute('data-pressed');
    return { ...touch, pressed };
  };

  const isPlay = (event: PointerEvent<HTMLElement> | TouchEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    return event.currentTarget.contains(target) && !target.closest('button');
  };

  const start = (event: PointerEvent<HTMLElement>) => {
    if (!event.isTrusted || event.pointerType === 'mouse' || !isPlay(event)) return;
    const target = event.target as HTMLElement;
    const { clientX: x, clientY: y, pointerId } = event;
    const cell = event.currentTarget.querySelector('.block-board')!.clientWidth / columns;
    const card = target.closest('a');
    event.currentTarget.setPointerCapture(pointerId);
    touches.current.set(pointerId, {
      x, y, fromY: y, since: event.timeStamp, step: Math.max(20, Math.min(32, cell)), target, card,
      timer: window.setTimeout(() => card?.setAttribute('data-pressed', ''), pressTime),
    });
  };

  const slide = (event: PointerEvent<HTMLElement>) => {
    if (!event.isTrusted) return;
    const touch = touches.current.get(event.pointerId);
    if (!touch) return;
    const { clientX: x, clientY: y } = event;
    const { step } = touch;
    const dx = x - touch.x;
    const dy = y - touch.y;

    if (!touch.axis) {
      if (Math.hypot(dx, dy) < slop) return;
      clearTimeout(touch.timer);
      touch.card?.removeAttribute('data-pressed');
      touch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      touch.since = event.timeStamp;
    } else if (touch.axis === 'x' && Math.abs(dy) > step && Math.abs(dy) > Math.abs(dx) * 1.5) {
      touch.axis = 'y';
      touch.fromY = touch.y;
      touch.since = event.timeStamp;
    } else if (touch.axis === 'y' && Math.abs(dx) > step && Math.abs(dx) > Math.abs(dy)) {
      touch.axis = 'x';
      touch.falling = false;
      release(String(event.pointerId));
    }

    if (touch.axis === 'x') {
      const steps = Math.floor(Math.abs(dx) / step + 0.35);
      if (!steps) return;
      for (let i = 0; i < steps; i++) move(dx < 0 ? 'left' : 'right');
      touch.x += Math.sign(dx) * steps * step;
      touch.y = y;
    } else if (Math.abs(dy) >= step) {
      if (dy > 0 && !touch.falling) press('down', String(event.pointerId));
      if (dy < 0 && touch.falling) release(String(event.pointerId));
      touch.falling = dy > 0;
      touch.x = x;
      touch.y = y;
    }
  };

  const end = (event: PointerEvent<HTMLElement>) => {
    if (!event.isTrusted) return;
    const touch = forget(event.pointerId);
    if (!touch) return;
    const { card, target, axis } = touch;
    if (axis === 'x') return;
    if (axis === 'y') {
      const distance = event.clientY - touch.fromY;
      if (event.timeStamp - touch.since > flickTime || Math.abs(distance) < touch.step) return;
      move(distance > 0 ? 'drop' : 'hold');
    } else if (card && (touch.pressed || game.over || card.closest('.block-queue'))) {
      opening.current = card;
    } else if (event.timeStamp - touch.since < pressTime) {
      const { left, width } = event.currentTarget.getBoundingClientRect();
      if (target.closest('.block-hold')) move('hold');
      else move(event.clientX < left + width / 2 ? 'back' : 'turn');
    }
  };

  useEffect(() => {
    const root = ref.current!;
    const stopScroll = (event: Event) => event.preventDefault();
    root.addEventListener('touchmove', stopScroll, { passive: false });
    return () => root.removeEventListener('touchmove', stopScroll);
  }, []);

  useEffect(() => {
    touches.current.forEach((touch, id) => {
      if (!touch.falling) return;
      release(String(id));
      touches.current.delete(id);
    });
  }, [game.placed, release]);

  return {
    ref,
    onPointerDown: start,
    onPointerMove: slide,
    onPointerUp: end,
    onPointerCancel: (event: PointerEvent) => { forget(event.pointerId); },
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      if (!isPlay(event)) return;
      event.preventDefault();
      opening.current?.click();
      opening.current = null;
    },
    onContextMenu: (event: MouseEvent) => { if (touches.current.size) event.preventDefault(); },
  };
}
