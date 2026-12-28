import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, type Input, type Move } from './game';

const keys: Record<string, Move> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'turn',
  KeyX: 'turn', KeyZ: 'back', KeyA: 'flip', KeyC: 'hold',
  ShiftLeft: 'hold', ShiftRight: 'hold', Space: 'drop',
};

type Repeating = { move: Move; next: number };

export function useGame(seed: number, running: boolean, onPause: () => void) {
  const [game] = useState(() => new Game(seed));
  const [inputs] = useState<Input[]>(() => []);
  const [, refresh] = useState(0);
  const start = useRef(0);
  const repeating = useRef(new Map<string, Repeating>());

  const tick = useCallback((move?: Move) => {
    if (game.over || !running) return;
    const { y } = game.piece;
    const count = game.placed;
    game.advance(Math.floor(performance.now() - start.current));
    const moved = move && game.move(move);
    if (moved) inputs.push([game.now, move]);
    if (moved || y !== game.piece.y || count !== game.placed || game.over) refresh(n => n + 1);
  }, [game, inputs, running]);

  const press = useCallback((move: Move, key: string) => {
    tick(move);
    if (move === 'left' || move === 'right' || move === 'down') {
      repeating.current.set(key, { move, next: performance.now() + (move === 'down' ? 40 : 140) });
    }
  }, [tick]);

  const release = useCallback((key: string) => { repeating.current.delete(key); }, []);

  useEffect(() => {
    if (!running || game.over) return;
    const held = repeating.current;
    start.current = performance.now() - game.now;
    let frame: number;
    const update = () => {
      tick();
      const now = performance.now();
      for (const entry of held.values()) {
        if (now >= entry.next) {
          tick(entry.move);
          entry.next = now + (entry.move === 'down' ? 30 : 36);
        }
      }
      if (!game.over) frame = requestAnimationFrame(update);
    };
    const down = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      if (event.code === 'Space' && (event.target as HTMLElement)?.matches('button:focus-visible')) return;
      const move = keys[event.code];
      const pause = event.code === 'Escape' || event.code === 'KeyP';
      if (!move && !pause) return;
      event.preventDefault();
      if (event.repeat) return;
      if (pause) onPause();
      else press(move, event.code);
    };
    const up = (event: KeyboardEvent) => release(event.code);
    const visibility = () => { if (document.hidden) onPause(); };
    frame = requestAnimationFrame(update);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', onPause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      held.clear();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', onPause);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [game, game.over, onPause, press, release, running, tick]);

  return { game, inputs, press, release, move: tick };
}
