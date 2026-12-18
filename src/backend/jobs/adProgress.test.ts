import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AsyncTask } from '../models/Task';
import { applyAdPartialCue, isAdPartialUpdate } from './adProgress';

function createTask(): AsyncTask {
  return {
    id: 'task-ad-1',
    projectId: 'proj-1',
    capability: 'audio_description.generate_script',
    pluginId: 'ai-audio-description',
    status: 'processing',
    progressPercent: 10,
    statusMessage: 'Gerando roteiro',
    inputAssetIds: [],
    producedAssetIds: [],
    logs: [],
    createdAt: new Date().toISOString(),
  };
}

describe('publicação incremental das descrições de audiodescrição', () => {
  it('acumula cues em ordem de tempo e ignora repetição do mesmo id', () => {
    const task = createTask();

    applyAdPartialCue(task, { type: 'ad-cue', id: 'b', begin: 20, end: 23, text: 'Depois' });
    applyAdPartialCue(task, { type: 'ad-cue', id: 'a', begin: 4, end: 7, text: 'Antes' });
    applyAdPartialCue(task, { type: 'ad-cue', id: 'a', begin: 4, end: 7, text: 'Antes' });

    assert.deepEqual(task.partialAdOutput?.cues.map((cue) => cue.id), ['a', 'b']);
    assert.equal(task.partialAdOutput?.version, 2);
  });

  it('descarta cues sem texto ou com tempos inválidos', () => {
    const task = createTask();

    applyAdPartialCue(task, { type: 'ad-cue', id: 'vazia', begin: 1, end: 3, text: '   ' });
    applyAdPartialCue(task, { type: 'ad-cue', id: 'invertida', begin: 9, end: 2, text: 'Texto' });
    applyAdPartialCue(task, { type: 'ad-cue', id: 'ok', begin: 1, end: 3, text: 'Texto' });

    assert.deepEqual(task.partialAdOutput?.cues.map((cue) => cue.id), ['ok']);
  });

  it('distingue os updates de AD dos de legenda', () => {
    assert.equal(isAdPartialUpdate({ type: 'ad-cue', id: 'a', begin: 1, end: 2, text: 'x' }), true);
    assert.equal(isAdPartialUpdate({ type: 'segment', begin: 1, end: 2, text: 'x' }), false);
  });
});
