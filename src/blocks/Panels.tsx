import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CircleHelp, Play, RotateCcw, Trophy } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { getScores, postScore, type HighScore, type Receipt } from './scores';
import type { Input } from './game';

export type Panel = 'pause' | 'controls' | 'leaderboard' | 'result' | null;

const shortcuts = [
  ['move', '←', '→'], ['rotate', '↑', 'X'], ['rotate left', 'Z'], ['flip', 'A'],
  ['soft drop', '↓'], ['hard drop', 'space'], ['hold', 'C', 'shift'], ['pause', 'P', 'esc'],
];

const gestures = [
  ['move', 'slide'], ['rotate', 'tap right side'], ['rotate left', 'tap left side'],
  ['soft drop', 'drag down'], ['hard drop', 'flick down'], ['hold', 'flick up'],
  ['open link', 'press and hold a block'],
];

function Controls() {
  return (
    <>
      <dl className="block-keys">
        {shortcuts.map(([action, ...keys]) => (
          <div key={action}><dt>{action}</dt><dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd></div>
        ))}
      </dl>
      <dl className="block-gestures">
        {gestures.map(([action, gesture]) => (
          <div key={action}><dt>{action}</dt><dd>{gesture}</dd></div>
        ))}
      </dl>
    </>
  );
}

export function Leaderboard({ receipt }: { receipt?: Receipt }) {
  const [scores, setScores] = useState<HighScore[] | undefined>(receipt?.scores);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getScores().then(data => {
      if (active) setScores(data.scores);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);

  if (!scores && failed) return (
    <>
      <p role="alert">Couldn’t load scores.</p>
      <button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>try again</button>
    </>
  );
  if (!scores) return <p role="status">loading scores…</p>;
  if (!scores.length) return <p>no scores yet</p>;

  return (
    <ol className="block-ranking">
      {scores.map(({ name, score }, index) => (
        <li key={name} className={receipt?.name === name ? 'mine' : undefined}>
          <span>{index + 1}</span><bdi>{name}</bdi><strong>{score.toLocaleString()}</strong>
        </li>
      ))}
    </ol>
  );
}

interface PanelProps {
  panel: Panel;
  setPanel: (panel: Panel) => void;
  restart: () => void;
  exit: () => void;
  loading: boolean;
  over: boolean;
  score: number;
  best: number;
  ticket?: string;
  duration: number;
  inputs: Input[];
}

export function Panels({ panel, setPanel, restart, exit, loading, over, score, best, ticket, duration, inputs }: PanelProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState('');
  const [returnTo, setReturnTo] = useState<Panel>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ticket || saving || receipt) return;
    setError('');
    setSaving(true);
    try {
      setReceipt(await postScore(ticket, name.trim(), duration, inputs));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t post this score.');
    } finally {
      setSaving(false);
    }
  };
  const open = (next: Panel) => {
    setReturnTo(panel);
    setPanel(next);
  };
  const close = () => {
    if (saving) return;
    setPanel(returnTo);
    setReturnTo(null);
  };
  const title = panel === 'pause' ? 'paused' : panel === 'result' ? 'game over' : panel;
  const isMenu = panel === 'pause' || panel === 'result';

  return (
    <Dialog open={!!panel} onOpenChange={visible => { if (!visible) close(); }}>
      <DialogContent className="block-dialog" aria-describedby={undefined}
        onKeyDown={event => {
          if (panel === 'pause' && event.code === 'KeyP' && !event.repeat) close();
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          const root = event.currentTarget as HTMLElement;
          (root.querySelector<HTMLElement>('[data-first]') ?? root).focus();
        }}>
        <DialogTitle tabIndex={-1} data-first={panel === 'pause' ? undefined : true}>{title}</DialogTitle>
        {panel === 'controls' && <Controls />}
        {panel === 'leaderboard' && <Leaderboard receipt={receipt} />}
        {panel === 'result' && (
          <>
            <div className="block-final">
              <strong>{score.toLocaleString()}</strong>
              {score > best && <span>new best</span>}
            </div>
            {receipt ? (
              <p role="status" className="block-receipt">
                #{receipt.rank} · <bdi>{receipt.name}</bdi> · {receipt.best.toLocaleString()}
                {!receipt.improved && <span> previous best</span>}
              </p>
            ) : ticket && score > 0 ? (
              <form onSubmit={submit}>
                <label htmlFor="block-name">public leaderboard</label>
                <input id="block-name" name="name" value={name} required minLength={2} maxLength={20}
                  disabled={saving} autoComplete="off" autoCapitalize="off" spellCheck={false}
                  aria-label="Name or username" placeholder="name or username"
                  onChange={event => { setName(event.target.value); setError(''); }} />
                {error && <p className="block-error" role="alert">{error}</p>}
                <button type="submit" className="primary" disabled={saving || name.trim().length < 2}>
                  {saving ? 'checking name…' : 'post score'}
                </button>
              </form>
            ) : !ticket && <p>Offline run. This score is saved on this device only.</p>}
          </>
        )}
        {isMenu ? (
          <div className="block-menu">
            {!over && <button className="primary" data-first onClick={close}><Play />resume</button>}
            <button onClick={restart} disabled={saving || loading} className={over && receipt ? 'primary' : ''}>
              <RotateCcw />{loading ? 'loading…' : over ? 'play again' : 'restart'}
            </button>
            <button onClick={() => open('leaderboard')} disabled={saving}><Trophy />leaderboard</button>
            {!over && <button onClick={() => open('controls')}><CircleHelp />controls</button>}
            <button onClick={exit} disabled={saving}><ArrowLeft />links</button>
          </div>
        ) : (
          <button onClick={close}>{returnTo ? 'back' : over ? 'close' : 'resume'}</button>
        )}
      </DialogContent>
    </Dialog>
  );
}
