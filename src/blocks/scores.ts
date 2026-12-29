import { shuffleDeck, type Move } from './game';

const turnstileSiteKey = '0x4AAAAAAHHGc_uwJ3McgKT1';
const turnstileSrc = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export interface HighScore {
  name: string;
  score: number;
  lines: number;
}

export interface ScoresResponse {
  scores: HighScore[];
  mine: string[];
}

export interface Receipt {
  name: string;
  best: number;
  rank: number;
  improved: boolean;
  scores: HighScore[];
  mine: string[];
  key?: string;
}

export class ScoreError extends Error {
  readonly taken: boolean;

  constructor(message: string, taken = false) {
    super(message);
    this.taken = taken;
  }
}

export type SessionStatus = 'live' | 'reconnecting' | 'offline';

interface FinalResult {
  ok: boolean;
  error?: string;
}

let turnstileLoader: Promise<TurnstileApi | null> | null = null;

function needsTurnstile() {
  return window.location.hostname === 'coah80.com';
}

export function preloadTurnstile(): Promise<TurnstileApi | null> {
  if (!needsTurnstile()) return Promise.resolve(null);
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoader) return turnstileLoader;
  turnstileLoader = new Promise(resolve => {
    let settled = false;
    let scriptEl: HTMLScriptElement | null = null;
    const done = (api: TurnstileApi | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!api) {
        turnstileLoader = null;
        scriptEl?.remove();
      }
      resolve(api);
    };
    const timer = window.setTimeout(() => done(null), 8000);
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${turnstileSrc}"]`);
    if (existing) existing.remove();
    const script = document.createElement('script');
    scriptEl = script;
    script.src = turnstileSrc;
    script.async = true;
    script.defer = true;
    script.onload = () => done(window.turnstile ?? null);
    script.onerror = () => done(null);
    document.head.appendChild(script);
  });
  return turnstileLoader;
}

async function renderTurnstileOnce(api: TurnstileApi, container?: HTMLElement | null): Promise<string | null> {
  let ownHost: HTMLDivElement | null = null;
  let host: HTMLElement;
  if (container) {
    container.replaceChildren();
    host = container;
  } else {
    ownHost = document.createElement('div');
    ownHost.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:60';
    document.body.appendChild(ownHost);
    host = ownHost;
  }
  let widgetId: string | null = null;
  try {
    return await new Promise<string | null>(resolve => {
      let settled = false;
      const done = (token: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(token);
      };
      const timer = window.setTimeout(() => done(null), 15000);
      try {
        widgetId = api.render(host, {
          sitekey: turnstileSiteKey,
          action: 'blocks-score',
          theme: 'dark',
          callback: (token: string) => done(token),
          'error-callback': () => done(null),
          'expired-callback': () => done(null),
          'timeout-callback': () => done(null),
        });
      } catch {
        done(null);
      }
    });
  } finally {
    if (widgetId) {
      try {
        api.remove(widgetId);
      } catch {
        widgetId = null;
      }
    }
    if (ownHost) ownHost.remove();
    else container?.replaceChildren();
  }
}

export async function getSubmitTurnstileToken(
  container?: HTMLElement | null,
): Promise<{ ok: true; token?: string } | { ok: false; error: string }> {
  if (!needsTurnstile()) return { ok: true };
  const api = await preloadTurnstile();
  if (!api) return { ok: false, error: 'Browser check didn’t load. Tap to try again.' };
  const first = await renderTurnstileOnce(api, container);
  if (first) return { ok: true, token: first };
  const second = await renderTurnstileOnce(api, container);
  if (second) return { ok: true, token: second };
  return { ok: false, error: 'Browser check timed out. Tap to try again.' };
}

function wsEndpoint(query = '') {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/blocks/play${query}`;
}

export class PlayClient {
  readonly ticket: string;
  readonly startedAt?: number;
  readonly proof?: string;
  private readonly resume: string;
  private socket: WebSocket | null;
  private seq = 0;
  private confirmed = 0;
  private unacked: { seq: number; data: string }[] = [];
  private earlyPositions: number[] = [];
  private positionHandler?: (position: number) => void;
  private statusHandler?: (status: SessionStatus, reason?: string) => void;
  private pausesHandler?: (left: number) => void;
  private overHandler?: () => void;
  private timeGetter?: () => number;
  private finished = false;
  private closedByUser = false;
  private offline = false;
  private waitingVisible = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private resolveFinal!: (result: FinalResult) => void;
  private finalized: Promise<FinalResult>;

  private onVisible = () => {
    if (document.hidden || !this.waitingVisible) return;
    this.waitingVisible = false;
    this.reconnectAttempt = 0;
    this.tryReconnect();
  };

  constructor(ticket: string, resume: string, socket: WebSocket, startedAt?: number, proof?: string) {
    this.ticket = ticket;
    this.resume = resume;
    this.startedAt = startedAt;
    this.proof = proof;
    this.socket = socket;
    this.finalized = new Promise(resolve => {
      this.resolveFinal = resolve;
    });
    document.addEventListener('visibilitychange', this.onVisible);
    this.pingTimer = window.setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN && !this.finished && !this.offline && !this.closedByUser) {
        try {
          this.socket.send('{"t":"ping"}');
        } catch {
          return;
        }
      }
    }, 25000);
    this.bind(socket);
  }

  onPosition(handler: (position: number) => void) {
    this.positionHandler = handler;
    while (this.earlyPositions.length) {
      handler(this.earlyPositions.shift()!);
    }
  }

  onStatus(handler: (status: SessionStatus, reason?: string) => void) {
    this.statusHandler = handler;
  }

  onPauses(handler: (left: number) => void) {
    this.pausesHandler = handler;
  }

  onOver(handler: () => void) {
    this.overHandler = handler;
  }

  setTimeGetter(getter: () => number) {
    this.timeGetter = getter;
  }

  private cleanup() {
    document.removeEventListener('visibilitychange', this.onVisible);
    this.waitingVisible = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private deliverPosition(position: number) {
    this.confirmed++;
    if (this.positionHandler) this.positionHandler(position);
    else this.earlyPositions.push(position);
  }

  private pruneAcked(seq: unknown) {
    if (typeof seq !== 'number') return;
    while (this.unacked.length && this.unacked[0].seq <= seq) {
      this.unacked.shift();
    }
  }

  private fail(reason?: string) {
    if (this.offline || this.finished) return;
    this.offline = true;
    this.cleanup();
    this.socket = null;
    this.statusHandler?.('offline', reason);
    this.resolveFinal({ ok: false, error: reason || 'Connection lost during game.' });
  }

  private bind(socket: WebSocket) {
    socket.addEventListener('message', event => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.t === 'pong') {
        return;
      } else if (msg.t === 'l' && typeof msg.pos === 'number') {
        this.pruneAcked(msg.seq);
        this.deliverPosition(msg.pos);
      } else if (msg.t === 'p' && typeof msg.left === 'number') {
        this.pausesHandler?.(msg.left);
      } else if (msg.t === 'resumed' && Array.isArray(msg.positions)) {
        this.reconnectAttempt = 0;
        this.pruneAcked(msg.seq);
        if (typeof msg.pausesLeft === 'number') this.pausesHandler?.(msg.pausesLeft);
        for (const pos of msg.positions) {
          if (typeof pos === 'number') this.deliverPosition(pos);
        }
        for (const frame of this.unacked) {
          if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(frame.data);
        }
        this.statusHandler?.('live');
      } else if (msg.t === 'over') {
        this.finished = true;
        this.cleanup();
        this.overHandler?.();
        this.resolveFinal({ ok: true });
      } else if (msg.t === 'err') {
        this.fail(typeof msg.error === 'string' ? msg.error : 'This run could not be verified.');
      }
    });

    socket.addEventListener('close', event => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.closedByUser || this.finished || this.offline) return;
      if (event.code === 1008) {
        this.fail(event.reason || 'This run could not be verified.');
        return;
      }
      this.statusHandler?.('reconnecting');
      if (document.hidden) {
        this.waitingVisible = true;
      } else {
        this.tryReconnect();
      }
    });
  }

  private tryReconnect() {
    const delays = [400, 1400, 3000];
    if (this.closedByUser || this.finished || this.offline) return;
    if (document.hidden) {
      this.waitingVisible = true;
      return;
    }
    if (this.reconnectAttempt >= delays.length) {
      this.fail();
      return;
    }
    const delay = delays[this.reconnectAttempt++];
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedByUser || this.finished || this.offline) return;
      if (document.hidden) {
        this.waitingVisible = true;
        return;
      }
      const at = this.timeGetter ? `&at=${Math.max(0, Math.floor(this.timeGetter()))}` : '';
      const query = `?ticket=${encodeURIComponent(this.ticket)}&resume=${encodeURIComponent(this.resume)}&confirmed=${this.confirmed}${at}`;
      let next: WebSocket;
      try {
        next = new WebSocket(wsEndpoint(query));
      } catch {
        this.tryReconnect();
        return;
      }
      this.socket = next;
      this.bind(next);
      const timer = window.setTimeout(() => {
        if (next.readyState === WebSocket.CONNECTING) next.close();
      }, 4000);
      next.addEventListener('open', () => window.clearTimeout(timer), { once: true });
      next.addEventListener('close', () => window.clearTimeout(timer), { once: true });
    }, delay);
  }

  private send(payload: Record<string, unknown>, track = true) {
    if (this.closedByUser || this.offline || this.finished) return;
    const seq = ++this.seq;
    const data = JSON.stringify({ ...payload, seq });
    if (track) {
      this.unacked.push({ seq, data });
      if (this.unacked.length > 256) this.unacked.shift();
    }
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(data);
    }
  }

  start() {
    this.send({ t: 'go' });
  }

  move(at: number, action: Move) {
    this.send({ t: 'm', at, a: action });
  }

  sync(at: number) {
    this.send({ t: 's', at });
  }

  pause(at: number) {
    this.send({ t: 'p', at });
  }

  resumePlay() {
    this.send({ t: 'r' });
  }

  end(at: number) {
    this.send({ t: 'e', at });
  }

  close() {
    if (this.closedByUser) return;
    this.closedByUser = true;
    this.cleanup();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState === WebSocket.OPEN && !this.finished) {
      try {
        socket.send(JSON.stringify({ t: 'q' }));
      } catch {
        return;
      }
    }
    try {
      socket?.close(1000, 'exit');
    } catch {
      return;
    }
  }

  waitFinalized() {
    return new Promise<FinalResult>(resolve => {
      const timer = window.setTimeout(() => {
        resolve({ ok: false, error: 'Couldn’t verify this run in time. Try again.' });
      }, 2500);
      this.finalized.then(result => {
        window.clearTimeout(timer);
        resolve(result);
      });
    });
  }
}

export interface Run {
  deck: number[];
  session?: PlayClient;
  offlineReason?: string;
}

export interface RecheckPayload {
  deck: number[];
  positions: number[];
  inputs: [number, number][];
  duration: number;
  startedAt?: number;
  proof?: string;
}

export interface ScoreSubmission {
  ticket?: string;
  name: string;
  key?: string;
  turnstile?: string;
  recheck?: RecheckPayload;
}

async function request<T>(path: string, data?: object): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 18000);
  const response = await fetch('/api/blocks/' + path, {
    credentials: 'same-origin',
    signal: controller.signal,
    ...(data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  }).then(async res => ({ ok: res.ok, body: await res.json().catch(() => null) }))
    .catch(() => null)
    .finally(() => window.clearTimeout(timer));
  if (!response?.ok) {
    const message = response?.body?.error || 'Couldn’t reach the leaderboard. Try again.';
    throw new ScoreError(message, Boolean(response?.body?.taken));
  }
  return response.body;
}

function practiceRun(offlineReason?: string): Run {
  return { deck: shuffleDeck(), offlineReason };
}

export async function startRun(): Promise<Run> {
  return new Promise(resolve => {
    let settled = false;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsEndpoint());
    } catch {
      resolve(practiceRun('Offline run. Will recheck when you post.'));
      return;
    }
    const fallback = (reason?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        socket.close();
      } catch {
        return;
      }
      resolve(practiceRun(reason));
    };
    const timer = window.setTimeout(() => fallback('Offline run. Will recheck when you post.'), 6000);
    socket.addEventListener('message', event => {
      if (settled || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data);
        if (
          msg.t === 'init' &&
          typeof msg.ticket === 'string' &&
          typeof msg.resume === 'string' &&
          Array.isArray(msg.deck) &&
          msg.deck.length === 9
        ) {
          settled = true;
          window.clearTimeout(timer);
          const startedAt = typeof msg.startedAt === 'number' ? msg.startedAt : undefined;
          const proof = typeof msg.proof === 'string' ? msg.proof : undefined;
          resolve({ deck: msg.deck, session: new PlayClient(msg.ticket, msg.resume, socket, startedAt, proof) });
          return;
        }
      } catch {
        fallback();
        return;
      }
      fallback();
    }, { once: true });
    socket.addEventListener('error', () => fallback(), { once: true });
    socket.addEventListener('close', () => fallback(), { once: true });
  });
}

export const getScores = () => request<ScoresResponse>('scores');

export const postScore = (submission: ScoreSubmission) => request<Receipt>('scores', submission);

export const getDeviceKey = () => request<{ key: string; name: string }>('key', {});
