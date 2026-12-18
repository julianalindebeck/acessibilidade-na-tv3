/**
 * Formatação de linhas de legenda, compartilhada entre o conversor do backend (assParser) e o
 * caminho de legenda parcial do player. O Whisper devolve cada fala em linha única; sem quebra, o
 * texto longo estoura a região TTML e some da tela.
 */

/** Limites usuários de legenda para TV: duas linhas de até ~37 caracteres. */
export const MAX_CHARS_PER_LINE = 37;
export const MAX_CAPTION_LINES = 2;

function greedyWrap(words, maxCharsPerLine) {
  const lines = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Quebra o texto por palavra. Quando cabe em duas linhas, equilibra o tamanho delas — duas linhas
 * parecidas leem melhor que uma cheia e outra com uma palavra só.
 */
export function wrapCaptionText(
  text,
  maxCharsPerLine = MAX_CHARS_PER_LINE,
  maxLines = MAX_CAPTION_LINES
) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length <= maxCharsPerLine) return normalized;

  const words = normalized.split(" ");
  const lines = greedyWrap(words, maxCharsPerLine);

  // Cabendo em duas linhas, procura a menor largura que ainda as mantém: é o corte mais parelho.
  if (lines.length === 2 && maxLines >= 2) {
    for (let width = Math.ceil(normalized.length / 2); width <= maxCharsPerLine; width += 1) {
      const balanced = greedyWrap(words, width);
      if (balanced.length === 2) return balanced.join("\n");
    }
  }

  return lines.join("\n");
}

/**
 * Remove repetições consecutivas: quando o Whisper entra em loop, a mesma frase volta em segmentos
 * seguidos e a legenda fica travada no mesmo texto.
 */
export function dedupeAdjacentCaptions(segments) {
  const result = [];
  let previousText = "";

  for (const segment of segments) {
    const text = String(segment?.text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (text && text === previousText) continue;
    previousText = text;
    result.push(segment);
  }
  return result;
}
