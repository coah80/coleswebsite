import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, CircleHelp, Copy, KeyRound, Play, RotateCcw, Trophy } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  getDeviceKey, getScores, getSubmitTurnstileToken, postScore, preloadTurnstile, ScoreError,
  type HighScore, type PlayClient, type Receipt, type RecheckPayload,
} from './scores';

export type Panel = 'pause' | 'controls' | 'leaderboard' | 'result' | null;

const savedName = () => {
  try {
    return localStorage.getItem('blocks-name') ?? '';
  } catch {
    return '';
  }
};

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

function KeyReveal({ initialKey }: { initialKey?: string }) {
  const [deviceKey, setDeviceKey] = useState(initialKey);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialKey) setDeviceKey(initialKey);
  }, [initialKey]);

  const reveal = async () => {
    if (deviceKey) {
      setOpen(true);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await getDeviceKey();
      setDeviceKey(data.key);
      setOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t load key.');
    } finally {
      setLoading(false);
    }
  };

  const copy = () => {
    if (!deviceKey) return;
    navigator.clipboard?.writeText(deviceKey).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }).catch(() => undefined);
  };

  if (!open) {
    return (
      <div className="block-key-box">
        <button type="button" className="block-key-toggle" onClick={reveal} disabled={loading}>
          <KeyRound />{loading ? 'loading key…' : 'device key'}
        </button>
        {error && <p className="block-error" role="alert">{error}</p>}
      </div>
    );
  }

  return (
    <div className="block-key-box">
      <div className="block-key-row">
        <code>{deviceKey}</code>
        <button type="button" onClick={copy}>
          {copied ? <Check /> : <Copy />}{copied ? 'copied' : 'copy'}
        </button>
      </div>
    </div>
  );
}

export function Leaderboard({ receipt }: { receipt?: Receipt }) {
  const [scores, setScores] = useState<HighScore[] | undefined>(receipt?.scores);
  const [mine, setMine] = useState<string[]>(receipt?.mine ?? (receipt ? [receipt.name] : []));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    getScores().then(data => {
      if (!active) return;
      setScores(data.scores);
      setMine(data.mine);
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

  const owned = new Set(mine);
  if (receipt?.name) owned.add(receipt.name);

  return (
    <>
      <ol className="block-ranking">
        {scores.map(({ name, score }, index) => (
          <li key={name} className={owned.has(name) ? 'mine' : undefined}>
            <span>{index + 1}</span><bdi>{name}</bdi><strong>{score.toLocaleString()}</strong>
          </li>
        ))}
      </ol>
      {owned.size > 0 && <KeyReveal initialKey={receipt?.key} />}
    </>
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
  session?: PlayClient;
  ticket?: string;
  offline: boolean;
  getRecheck: () => RecheckPayload;
  pausesLeft?: number;
}

export function Panels({
  panel, setPanel, restart, exit, loading, over, score, best, session, ticket, offline, getRecheck, pausesLeft,
}: PanelProps) {
  const [name, setName] = useState(savedName);
  const [key, setKey] = useState('');
  const [taken, setTaken] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState('');
  const [returnTo, setReturnTo] = useState<Panel>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const turnstileHost = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showKey) keyInput.current?.focus();
  }, [showKey]);

  useEffect(() => {
    if (panel === 'result' && score > 0 && !receipt) {
      void preloadTurnstile();
    }
  }, [panel, receipt, score]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (score <= 0 || saving || receipt) return;
    setError('');
    setSaving(true);
    try {
      let useLive = false;
      if (session) {
        const verified = await session.waitFinalized();
        useLive = verified.ok;
      }
      const check = await getSubmitTurnstileToken(turnstileHost.current);
      if (!check.ok) {
        setError(check.error);
        return;
      }
      const trimmedName = name.trim();
      const trimmedKey = showKey ? key.trim() : undefined;
      const next = await postScore(
        useLive && session
          ? { ticket: session.ticket, name: trimmedName, key: trimmedKey, turnstile: check.token }
          : { ticket, name: trimmedName, key: trimmedKey, turnstile: check.token, recheck: getRecheck() },
      );
      setReceipt(next);
      setTaken(false);
      setShowKey(false);
      try {
        localStorage.setItem('blocks-name', next.name);
      } catch {
        return;
      }
    } catch (reason) {
      if (reason instanceof ScoreError && reason.taken) setTaken(true);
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
        {panel === 'pause' && pausesLeft !== undefined && pausesLeft <= 3 && (
          <p className="block-pauses-left">
            {pausesLeft === 0 ? 'last ranked pause' : pausesLeft === 1 ? '1 ranked pause left' : `${pausesLeft} ranked pauses left`}
          </p>
        )}
        {panel === 'controls' && <Controls />}
        {panel === 'leaderboard' && <Leaderboard receipt={receipt} />}
        {panel === 'result' && (
          <>
            <div className="block-final">
              <strong>{score.toLocaleString()}</strong>
              {score > best && <span>new best</span>}
            </div>
            {receipt ? (
              <>
                <p role="status" className="block-receipt">
                  #{receipt.rank} · <bdi>{receipt.name}</bdi> · {receipt.best.toLocaleString()}
                  {!receipt.improved && <span> previous best</span>}
                </p>
                <KeyReveal initialKey={receipt.key} />
              </>
            ) : score > 0 && (
              <form onSubmit={submit}>
                <label htmlFor="block-name">public leaderboard</label>
                <input
                  id="block-name" name="name" value={name} required minLength={2} maxLength={20}
                  disabled={saving} autoComplete="off" autoCapitalize="off" spellCheck={false}
                  aria-label="Name or username" placeholder="name or username"
                  onChange={event => {
                    setName(event.target.value);
                    setError('');
                    setTaken(false);
                    setShowKey(false);
                    setKey('');
                  }}
                />
                {showKey && (
                  <input
                    ref={keyInput} id="block-key" name="key" value={key} required maxLength={40}
                    disabled={saving} autoComplete="off" autoCapitalize="characters" spellCheck={false}
                    aria-label="Device key" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
                    onChange={event => { setKey(event.target.value); setError(''); }}
                  />
                )}
                <div ref={turnstileHost} className="block-turnstile" />
                {error && <p className="block-error" role="alert">{error}</p>}
                {taken && !showKey && (
                  <button type="button" className="block-claim" onClick={() => { setShowKey(true); setError(''); }}>
                    this is my name
                  </button>
                )}
                <button
                  type="submit" className="primary"
                  disabled={saving || name.trim().length < 2 || (showKey && key.trim().length < 20)}
                >
                  {saving ? (offline ? 'rechecking…' : 'checking…') : (offline ? 'recheck & post' : 'post score')}
                </button>
              </form>
            )}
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
