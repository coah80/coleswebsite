import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, Play, Trophy } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { BlocksProps } from './Blocks';
import type { CardLink } from './BentCard';
import { Leaderboard } from './Panels';
import { preloadTurnstile, startRun } from './scores';
import './blocks.css';

const load = () => import('./Blocks');

export function BlockLauncher({ links, children }: { links: CardLink[]; children: ReactNode }) {
  const [session, setSession] = useState<{ Blocks: Awaited<ReturnType<typeof load>>['default']; props: BlocksProps }>();
  const [expanded, setExpanded] = useState(false);
  const [scores, setScores] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded || scores) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setExpanded(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExpanded(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded, scores]);

  const play = async () => {
    setOpening(true);
    setError(false);
    try {
      const { default: Blocks } = await load();
      const run = await startRun();
      const origins = Array.from(document.querySelectorAll<HTMLElement>('[data-gravity-link-id]'), el => {
        const rect = el.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
          angle: el.style.transform, width: el.offsetWidth, height: el.offsetHeight,
        };
      });
      setExpanded(false);
      setSession({ Blocks, props: {
        run, origins, links,
        exit() {
          setSession(undefined);
          requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
        },
      } });
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  };

  if (session) return <session.Blocks {...session.props} />;

  return (
    <>
      {children}
      <div className="block-launch" ref={root}>
        <button type="button" aria-label="Blocks" title="Blocks" ref={toggle}
          aria-expanded={expanded} disabled={opening}
          onClick={() => {
            if (!expanded) void preloadTurnstile();
            setExpanded(!expanded);
            setError(false);
          }}>
          <svg width="24" height="22" viewBox="0 0 24 22" fill="none" aria-hidden="true">
            {[[1, 4], [9, 4], [17, 4], [9, 12]].map(([x, y]) => (
              <rect key={x + '-' + y} x={x} y={y} width="6" height="6" rx="1.35" fill="currentColor" />
            ))}
          </svg>
        </button>
        {expanded && <>
          <button type="button" aria-label="Play" title="Play" onClick={play} disabled={opening}>
            {opening ? <LoaderCircle className="animate-spin" /> : <Play fill="currentColor" />}
          </button>
          <button type="button" aria-label="Leaderboard" title="Leaderboard" disabled={opening}
            onClick={() => setScores(true)}><Trophy /></button>
        </>}
        {error && <span role="alert">Couldn’t load blocks. Try again.</span>}
      </div>
      <Dialog open={scores} onOpenChange={setScores}>
        <DialogContent className="block-dialog" aria-describedby={undefined}>
          <DialogTitle>leaderboard</DialogTitle>
          <Leaderboard />
        </DialogContent>
      </Dialog>
    </>
  );
}
