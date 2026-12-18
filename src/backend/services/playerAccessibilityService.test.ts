import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getCcPlaybackWindow,
  getReadyAudioSegments,
  getUsableAudioSegments,
  hasCwiCaptionData,
  hasTimedSubtitleData,
} from './playerAccessibilityService';

describe('player accessibility resource validation', () => {
  it('starts CC playback with the configured margin and só para quando a legenda acaba', () => {
    const initial = getCcPlaybackWindow(120, 0, false, 10);
    assert.equal(initial.safeToStart, true);
    assert.equal(initial.safeToContinue, true);
    assert.equal(getCcPlaybackWindow(120, 50, false, 10).marginSeconds, 70);
    assert.equal(getCcPlaybackWindow(120, 11, false, 10).safeToStart, true);
    assert.equal(getCcPlaybackWindow(120, 111, false, 10).safeToStart, false);
    // Enquanto houver legenda à frente, a reprodução não é interrompida.
    assert.equal(getCcPlaybackWindow(120, 119, false, 10).safeToContinue, true);
    assert.equal(getCcPlaybackWindow(120, 120, false, 10).safeToContinue, false);
    assert.equal(getCcPlaybackWindow(30, 0, true, 10).safeToStart, true);
  });

  it('accepts timed Whisper subtitle data and rejects invalid timings', () => {
    assert.equal(
      hasTimedSubtitleData({
        subtitles: [{ id: 'cc-1', begin: 1.25, end: 2.5, text: 'Olá.' }],
      }),
      true
    );
    assert.equal(
      hasTimedSubtitleData({
        subtitles: [{ id: 'cc-1', begin: 2.5, end: 1.25, text: 'Olá.' }],
      }),
      false
    );
  });

  it('accepts usable CWI data without defining a CWI generator', () => {
    assert.equal(
      hasCwiCaptionData({
        captions: [
          {
            start: 1,
            end: 2,
            words: [{ text: 'Olá', start: 1, end: 1.5 }],
          },
        ],
      }),
      true
    );
    assert.equal(hasCwiCaptionData({ captions: [] }), false);
  });

  it('requires every AD segment to have valid timing and a ready audio file', () => {
    const data = {
      items: [
        { id: 'ad-1', begin: 2, end: 4, text: 'A personagem entra.', audioUrl: '/outputs/ad-1.mp3' },
        { id: 'ad-2', begin: 8, end: 10, text: 'A porta se fecha.', audioUrl: '/outputs/ad-2.mp3' },
      ],
    };

    assert.deepEqual(
      getUsableAudioSegments(data, (url) => url.endsWith('.mp3')),
      data.items
    );
    assert.equal(
      getUsableAudioSegments(data, (url) => url.endsWith('ad-1.mp3')),
      undefined
    );
    assert.equal(
      getUsableAudioSegments({
        items: [{ id: 'ad-1', begin: 4, end: 2, text: 'Fora de ordem.', audioUrl: '/outputs/ad-1.mp3' }],
      }, () => true),
      undefined
    );
  });

  it('libera os blocos de AD já sintetizados sem esperar os que faltam', () => {
    const data = {
      items: [
        { id: 'ad-1', begin: 8, end: 10, text: 'A porta se fecha.', audioUrl: '/outputs/ad-1.mp3' },
        { id: 'ad-2', begin: 2, end: 4, text: 'A personagem entra.', audioUrl: '/outputs/ad-2.mp3' },
        // Ainda sem áudio: o roteiro cresce antes da síntese alcançá-lo.
        { id: 'ad-3', begin: 14, end: 16, text: 'Ela sobe a escada.' },
      ],
    };

    const ready = getReadyAudioSegments(data, (url) => url.endsWith('.mp3'));
    assert.deepEqual(
      ready.map((segment) => segment.id),
      ['ad-2', 'ad-1']
    );

    // Um bloco cujo arquivo falhou não derruba os demais.
    assert.deepEqual(
      getReadyAudioSegments(data, (url) => url.endsWith('ad-1.mp3')).map((item) => item.id),
      ['ad-1']
    );
    assert.deepEqual(getReadyAudioSegments({ items: [] }, () => true), []);
    assert.deepEqual(getReadyAudioSegments(undefined, () => true), []);
  });
});
