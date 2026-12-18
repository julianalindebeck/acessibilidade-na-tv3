import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedupeAdjacentCaptions, wrapCaptionText } from './captionLines.js';

describe('formatação de linhas de legenda', () => {
  it('mantém intacto o texto que já cabe em uma linha', () => {
    assert.equal(wrapCaptionText('Bom dia, pessoal.'), 'Bom dia, pessoal.');
    assert.equal(wrapCaptionText('  espaços   repetidos  '), 'espaços repetidos');
    assert.equal(wrapCaptionText(''), '');
    assert.equal(wrapCaptionText(undefined), '');
  });

  it('quebra por palavra respeitando o limite de caracteres', () => {
    const wrapped = wrapCaptionText(
      'É, tá ficando o maior breu aqui, parece que é o último treino da noite.'
    );
    const lines = wrapped.split('\n');

    assert.ok(lines.length >= 2, 'o texto longo precisa ser quebrado');
    for (const line of lines) {
      assert.ok(line.length <= 40, `linha longa demais: ${line}`);
    }
    assert.equal(lines.join(' '), 'É, tá ficando o maior breu aqui, parece que é o último treino da noite.');
  });

  it('equilibra as duas linhas em vez de deixar uma com uma palavra só', () => {
    const lines = wrapCaptionText('Quem topa encarar a descida comigo, Gretchen?').split('\n');

    assert.equal(lines.length, 2);
    assert.ok(
      Math.abs(lines[0].length - lines[1].length) < 20,
      `linhas desequilibradas: ${JSON.stringify(lines)}`
    );
  });

  it('remove repetições consecutivas do mesmo texto', () => {
    const segments = [
      { id: 1, text: 'Vamos lá' },
      { id: 2, text: 'vamos lá' },
      { id: 3, text: 'Agora sim' },
      { id: 4, text: 'Vamos lá' },
    ];

    assert.deepEqual(
      dedupeAdjacentCaptions(segments).map((segment) => segment.id),
      [1, 3, 4]
    );
  });
});
