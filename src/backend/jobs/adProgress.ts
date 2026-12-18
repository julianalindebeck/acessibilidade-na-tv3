import type { AsyncTask, PartialAdCue } from '../models/Task';

export interface AdPartialUpdate {
  type: 'ad-cue';
  id: string;
  begin: number;
  end: number;
  text: string;
}

export function isAdPartialUpdate(update: unknown): update is AdPartialUpdate {
  return Boolean(update) && (update as AdPartialUpdate).type === 'ad-cue';
}

/**
 * Publica na tarefa uma descrição recém-gerada. O player consome essas cues enquanto o roteiro
 * ainda está sendo escrito, para sintetizar e liberar a audiodescrição em partes.
 */
export function applyAdPartialCue(task: AsyncTask, update: AdPartialUpdate): void {
  const begin = Number(update.begin);
  const end = Number(update.end);
  const text = String(update.text || '').trim();
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end <= begin || !text) return;

  const output = task.partialAdOutput ?? {
    version: 0,
    cues: [],
    updatedAt: new Date().toISOString(),
  };
  task.partialAdOutput = output;

  if (output.cues.some((cue) => cue.id === update.id)) return;

  const cue: PartialAdCue = { id: update.id, begin, end, text };
  output.cues.push(cue);
  output.cues.sort((left, right) => left.begin - right.begin || left.end - right.end);
  output.version += 1;
  output.updatedAt = new Date().toISOString();
}
