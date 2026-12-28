import { memo, useId } from 'react';
import { getPlatformVisuals } from '../lib/social-platforms';
import type { Square } from './game';
import { bend } from './bend';

export interface CardLink {
  name: string;
  handle: string;
  url: string;
  solid: string;
  borderColor: string;
}

type Track = { d: string; length: number; center: number };

function Label({ value, track, title }: { value: string; track: Track; title?: boolean }) {
  const id = useId();
  const width = [...value].reduce((n, char) => n + (/[ilI.]/.test(char) ? 0.32 : /[MW@mw]/.test(char) ? 0.92 : 0.6), 0);
  const size = Math.min(title ? 28 : 22, (track.length - 10) / width);
  const half = Math.min(width * size / 2 + 5, track.length / 2);
  const at = Math.max(half, Math.min(track.center, track.length - half));
  return (
    <>
      <defs><path id={id} d={track.d} /></defs>
      <text fontSize={size} letterSpacing={title ? 2.3 : 0.45} fontWeight={title ? 700 : 400} textAnchor="middle"
        fontFamily={title ? 'MN Varia, sans-serif' : 'MintSans, sans-serif'}
        fill={title ? 'var(--ctp-text)' : 'var(--ctp-overlay2)'}>
        <textPath href={'#' + id} startOffset={at}>{value}</textPath>
      </text>
    </>
  );
}

export const BentCard = memo(function BentCard({ cells, link, ghost = false }: {
  cells: Square[]; link: CardLink; ghost?: boolean;
}) {
  const card = bend(cells);
  const { icon: Icon } = getPlatformVisuals(link.name, link.url);
  const iconSize = cells.length === 1 ? 54 : 38;
  return (
    <svg aria-hidden="true" className="bent-card" viewBox={`0 0 ${card.width * 100} ${card.height * 100}`}
      width="100%" height="100%" style={{ color: link.solid, overflow: 'visible' }}>
      <path d={card.outline} stroke={link.borderColor} vectorEffect="non-scaling-stroke"
        strokeWidth="1.25" fill={ghost ? 'none' : 'var(--piece-fill, var(--ctp-mantle))'}
        strokeDasharray={ghost ? '4 4' : undefined} />
      {!ghost && (
        <g pointerEvents="none">
          <svg x={card.icon.x - iconSize / 2} y={card.icon.y - iconSize / 2}
            width={iconSize} height={iconSize} viewBox="0 0 24 24">
            <Icon />
          </svg>
          {card.name && <Label track={card.name} value={link.name} title />}
          {card.handle && <Label track={card.handle} value={link.handle} />}
        </g>
      )}
    </svg>
  );
});
