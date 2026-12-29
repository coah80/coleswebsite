import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, CircleHelp, MoveHorizontal, Pause, Pointer, Trophy,
} from 'lucide-react';
import { Block, Board } from './Board';
import { Panels, type Panel } from './Panels';
import type { CardLink } from './BentCard';
import { startRun, type RecheckPayload, type Run } from './scores';
import { useGame } from './useGame';
import { useTouch } from './useTouch';
import { moves, shapes, type Input } from './game';
import { bendIntoPlay, type Origin } from './entrance';

export interface BlocksProps {
  links: CardLink[];
  origins: Origin[];
  exit: () => void;
  run: Run;
}

const savedBest = () => {
  try {
    return Number(localStorage.getItem('blocks-best')) || 0;
  } catch {
    return 0;
  }
};

const hints = [
  ['move', MoveHorizontal, ['left', 'right']], ['turn', Pointer, ['turn', 'back']],
  ['drop', ArrowDown, ['drop']], ['hold', ArrowUp, ['hold']],
] as const;

function Hints({ inputs }: { inputs: Input[] }) {
  return (
    <ul className="block-hints">
      {hints.map(([label, Icon, moves]) => (
        <li key={label} data-done={inputs.some(([, move]) => moves.some(m => m === move)) || undefined}>
          <Icon />{label}
        </li>
      ))}
    </ul>
  );
}

function Session({
  run, links, origins, exit, start, loading,
}: BlocksProps & { start: () => void; loading: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [best] = useState(savedBest);
  const pause = useCallback(() => setPanel(current => current ?? 'pause'), []);
  const controls = useGame(run, !panel, pause);
  const { game, inputs, move, status, rejectReason, pausesLeft } = controls;
  const touch = useTouch(controls);
  const openLink = useCallback(() => { if (!game.over) pause(); }, [game, pause]);
  const hidden = Boolean(panel) && !game.over;

  useEffect(() => {
    if (!game.over) return;
    setPanel('result');
    if (game.score > best) {
      try {
        localStorage.setItem('blocks-best', String(game.score));
      } catch {
        return;
      }
    }
  }, [best, game.over, game.score]);

  useEffect(() => {
    const close = () => run.session?.close();
    window.addEventListener('pagehide', close);
    return () => window.removeEventListener('pagehide', close);
  }, [run.session]);

  useLayoutEffect(() => bendIntoPlay(stage.current!, origins), [origins]);

  const leave = () => {
    run.session?.close();
    exit();
  };

  const getRecheck = useCallback((): RecheckPayload => {
    game.goOffline();
    return {
      deck: run.deck,
      positions: game.positions.slice(),
      inputs: inputs.map(([at, action]) => [at, moves.indexOf(action)]),
      duration: game.now,
      ...(run.session?.startedAt !== undefined && run.session.proof
        ? { startedAt: run.session.startedAt, proof: run.session.proof }
        : {}),
    };
  }, [game, inputs, run]);

  return (
    <main className="blocks block-round" {...touch}>
      <button className="block-back" onClick={leave}><ArrowLeft /><span>links</span></button>
      <div className="block-actions">
        <button aria-label="Leaderboard" title="Leaderboard" onClick={() => setPanel('leaderboard')}>
          <Trophy />
        </button>
        <button aria-label="Controls" title="Controls" onClick={() => setPanel('controls')}>
          <CircleHelp />
        </button>
        {!game.over && <button aria-label="Pause" title="Pause" onClick={pause}><Pause /></button>}
      </div>
      <div ref={stage} className={hidden ? 'block-layout block-hidden' : 'block-layout'}>
        <aside className="block-stats">
          <div className="block-numbers">
            <div className="block-score">score<strong>{game.score.toLocaleString()}</strong></div>
            <div>best<strong>{(game.over ? Math.max(best, game.score) : best).toLocaleString()}</strong></div>
            <div>lines<strong>{game.lines}</strong></div>
            <div>level<strong>{game.level}</strong></div>
          </div>
          {status !== 'live' && (
            <span className="block-offline" title={rejectReason}>
              {status === 'reconnecting' ? 'reconnecting…' : 'offline'}
            </span>
          )}
          <div className="block-hold">
            <span>hold</span>
            {game.held === null
              ? <button aria-label="Hold piece" onClick={event => { if (event.isTrusted) move('hold'); }}>
                  <span>C</span><ArrowLeftRight />
                </button>
              : <Block kind={game.held} link={links[game.held]} pause={openLink} state="held" />}
          </div>
        </aside>
        <Board game={game} links={links} pause={openLink} move={move} />
        <aside className="block-queue">
          <span>next</span>
          {game.queue.map(kind => (
            <Block key={kind} kind={kind} link={links[kind]} pause={openLink} state="next" />
          ))}
        </aside>
      </div>
      {game.over
        ? <button className="block-result" onClick={() => setPanel('result')}>game over · score</button>
        : best === 0 && <Hints inputs={inputs} />}
      <Panels
        panel={panel}
        setPanel={setPanel}
        loading={loading}
        exit={leave}
        restart={start}
        best={best}
        session={status === 'offline' ? undefined : run.session}
        ticket={run.session?.ticket}
        offline={status === 'offline'}
        getRecheck={getRecheck}
        pausesLeft={pausesLeft}
        over={game.over}
        score={game.score}
      />
    </main>
  );
}

export default function Blocks({ links, origins, exit, run }: BlocksProps) {
  const [current, setCurrent] = useState(run);
  const [runId, setRunId] = useState(0);
  const [loading, setLoading] = useState(false);
  const cards = shapes.map((_, index) => links[index % links.length]);
  const restart = async () => {
    setLoading(true);
    current.session?.close();
    setCurrent(await startRun());
    setRunId(id => id + 1);
    setLoading(false);
  };
  return (
    <Session
      key={current.session?.ticket ?? `offline-${runId}`}
      links={cards}
      origins={current === run ? origins : []}
      run={current}
      exit={exit}
      start={restart}
      loading={loading}
    />
  );
}
