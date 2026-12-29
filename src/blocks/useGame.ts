import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, type Input, type Move } from './game';
import type { Run, SessionStatus } from './scores';

const keys: Record<string, Move> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'turn',
  KeyX: 'turn', KeyZ: 'back', KeyA: 'flip', KeyC: 'hold',
  ShiftLeft: 'hold', ShiftRight: 'hold', Space: 'drop',
};

type Repeating = { move: Move; next: number };

export function useGame(run: Run, running: boolean, onPause: () => void) {
  const [game] = useState(() => new Game(run.deck, Boolean(run.session)));
  const [inputs] = useState<Input[]>(() => []);
  const [status, setStatus] = useState<SessionStatus>(() => (run.session ? 'live' : 'offline'));
  const [rejectReason, setRejectReason] = useState<string | undefined>(run.offlineReason);
  const [pausesLeft, setPausesLeft] = useState<number>();
  const [, refresh] = useState(0);
  const start = useRef(0);
  const repeating = useRef(new Map<string, Repeating>());
  const started = useRef(false);
  const paused = useRef(false);
  const ended = useRef(false);

  const active = running && status !== 'reconnecting' && !game.over;

  useEffect(() => {
    const session = run.session;
    if (!session) return;
    session.setTimeGetter(() => game.now);
    session.onPosition(position => {
      if (game.applyPosition(position)) refresh(n => n + 1);
    });
    session.onPauses(left => setPausesLeft(left));
    session.onOver(() => {
      if (!game.over) {
        game.over = true;
        refresh(n => n + 1);
      }
    });
    session.onStatus((next, reason) => {
      setStatus(next);
      if (next === 'offline') {
        if (reason) setRejectReason(reason);
        game.goOffline();
        refresh(n => n + 1);
      }
    });
  }, [game, run.session]);

  useEffect(() => {
    const session = run.session;
    if (!session || status === 'offline' || game.over) return;
    if (running) {
      if (!started.current) {
        started.current = true;
        session.start();
      } else if (paused.current) {
        paused.current = false;
        session.resumePlay();
      }
    } else if (started.current && !paused.current) {
      if (status === 'live') {
        game.advance(Math.floor(performance.now() - start.current));
      }
      if (game.over) {
        if (!ended.current) {
          ended.current = true;
          session.end(game.now);
        }
        refresh(n => n + 1);
      } else {
        paused.current = true;
        session.pause(game.now);
      }
    }
  }, [game, run.session, running, status]);

  const tick = useCallback((move?: Move) => {
    if (game.over || !active) return;
    const { y } = game.piece;
    const count = game.placed;
    game.advance(Math.floor(performance.now() - start.current));
    const moved = Boolean(move && !game.over && game.move(move));
    if (moved && move) {
      inputs.push([game.now, move]);
      run.session?.move(game.now, move);
    } else if (game.placed > count) {
      run.session?.sync(game.now);
    }
    if (game.over && !ended.current) {
      ended.current = true;
      run.session?.end(game.now);
    }
    if (moved || y !== game.piece.y || count !== game.placed || game.over) refresh(n => n + 1);
  }, [active, game, inputs, run.session]);

  const press = useCallback((move: Move, key: string) => {
    tick(move);
    if (move === 'left' || move === 'right' || move === 'down') {
      repeating.current.set(key, { move, next: performance.now() + (move === 'down' ? 40 : 140) });
    }
  }, [tick]);

  const release = useCallback((key: string) => {
    repeating.current.delete(key);
  }, []);

  useEffect(() => {
    if (!active) return;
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
      if (!event.isTrusted || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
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
  }, [active, game, onPause, press, release, tick]);

  return { game, inputs, press, release, move: tick, status, rejectReason, pausesLeft };
}
