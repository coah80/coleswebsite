import type { Input } from './game';

export interface Run {
  seed: number;
  ticket?: string;
}

export interface HighScore {
  name: string;
  score: number;
  lines: number;
}

export interface Receipt {
  name: string;
  best: number;
  rank: number;
  improved: boolean;
  scores: HighScore[];
}

async function request<T>(path: string, data?: object): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), path === 'start' ? 4000 : 18000);
  const response = await fetch('/api/blocks/' + path, {
    signal: controller.signal,
    ...(data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  }).then(async res => ({ ok: res.ok, body: await res.json() }))
    .catch(() => null).finally(() => window.clearTimeout(timer));
  if (!response?.ok) {
    throw new Error(response?.body?.error || 'Couldn’t reach the leaderboard. Try again.');
  }
  return response.body;
}

export async function startRun(): Promise<Run> {
  try {
    const run = await request<Run>('start', {});
    if (Number.isInteger(run.seed) && run.ticket) return run;
  } catch {
    return practiceRun();
  }
  return practiceRun();
}

function practiceRun() {
  return { seed: crypto.getRandomValues(new Uint32Array(1))[0] };
}

export const getScores = () => request<{ scores: HighScore[] }>('scores');

export const postScore = (ticket: string, name: string, duration: number, inputs: Input[]) =>
  request<Receipt>('scores', { ticket, name, duration, inputs });
