import { memo, useMemo, type CSSProperties } from 'react';
import { BentCard, type CardLink } from './BentCard';
import { cards, fragments, type Card } from './pieces';
import type { Game, Move } from './game';

interface CardProps {
  kind: number;
  link: CardLink;
  card?: Card;
  angle?: number;
  x?: number;
  y?: number;
  state: 'falling' | 'placed' | 'ghost' | 'held' | 'next';
  pause: () => void;
}

export const Block = memo(function Block({
  kind, link, card = cards[kind][0], angle = 0, x = 0, y = 0, state, pause,
}: CardProps) {
  const { width, height } = card;
  const style = {
    '--w': width, '--h': height,
    '--x': x + (angle % 2 ? (height - width) / 2 : 0),
    '--y': y + (angle % 2 ? (width - height) / 2 : 0),
    transform: 'rotate(' + angle * 90 + 'deg)',
  } as CSSProperties;
  const className = 'block-card block-' + state;
  if (state === 'ghost') {
    return (
      <div className={className} style={style} aria-hidden="true">
        <BentCard cells={card.cells} link={link} ghost />
      </div>
    );
  }

  return (
    <a href={link.url} target={link.url.startsWith('mailto:') ? undefined : '_blank'}
      rel="noopener noreferrer" draggable={false} onClick={pause} onAuxClick={pause}
      tabIndex={state === 'placed' ? -1 : 0} aria-label={link.name + ': ' + link.handle}
      title={link.name + ' · ' + link.handle} data-kind={kind} className={className} style={style}>
      <BentCard cells={card.cells} link={link} />
    </a>
  );
});

interface BoardProps {
  game: Game;
  links: CardLink[];
  pause: () => void;
  move: (action: Move) => void;
}

export function Board({ game, links, pause, move }: BoardProps) {
  const pieces = useMemo(() => fragments(game.board), [game.board]);
  const { kind, angle, x, y } = game.piece;
  const shape = cards[kind][angle];
  const active = { link: links[kind], pause, kind, angle, x: x + shape.x };
  const landing = game.landingY();

  return (
    <div className="block-board" role="group" aria-label="Playfield"
      onClick={event => { if (event.isTrusted && event.target === event.currentTarget) move('turn'); }}>
      {pieces.map(piece => (
        <Block {...piece} key={piece.id + '-' + piece.x + '-' + piece.y}
          state="placed" link={links[piece.kind]} pause={pause} />
      ))}
      {!game.over && landing !== y && <Block {...active} y={landing + shape.y} state="ghost" />}
      {!game.over && <Block {...active} y={y + shape.y} state="falling" />}
      {game.clear && (
        <div key={game.clear.at} aria-hidden="true" className="block-clear">
          {game.clear.rows.map(row => <i key={row} style={{ top: `calc(${row} * var(--cell))` }} />)}
          <span style={{ top: `calc(${game.clear.rows[0]} * var(--cell))` }}>+{game.clear.points}</span>
        </div>
      )}
    </div>
  );
}
