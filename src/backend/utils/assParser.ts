import { dedupeAdjacentCaptions, wrapCaptionText } from '../../frontend/utils/captionLines.js';

export type Segment = any;
export type Character = any;
export type IntonationStyle = any;

export interface AssScriptInfo {
  title?: string;
  scriptType?: string;
  wrapStyle?: string;
  scaledBorderAndShadow?: string;
  [key: string]: string | undefined;
}

export interface AssStyle {
  name: string;
  fontname: string;
  fontsize: number;
  primaryColour: string;
  secondaryColour: string;
  outlineColour: string;
  backColour: string;
  bold: number;
  italic: number;
  underline: number;
  strikeOut: number;
  scaleX: number;
  scaleY: number;
  spacing: number;
  angle: number;
  borderStyle: number;
  outline: number;
  shadow: number;
  alignment: number;
  marginL: number;
  marginR: number;
  marginV: number;
  encoding: number;
}

export interface SubtitleEvent {
  id: string;
  layer: number;
  start: string;
  end: string;
  startSeconds: number;
  endSeconds: number;
  style: string;
  name: string;
  marginL: number;
  marginR: number;
  marginV: number;
  effect: string;
  text: string;
  soundEffects: string[];
  speechText: string;
}

export interface AssValidation {
  isValid: boolean;
  hasHeaders: boolean;
  soundEffectCount: number;
  forbiddenSilenceCount: number;
  warnings: string[];
}

export interface AssParsed {
  scriptInfo: AssScriptInfo;
  styles: AssStyle[];
  events: SubtitleEvent[];
  raw: string;
  validation: AssValidation;
}

export function timeToSeconds(timeStr: string): number {
  if (!timeStr) return 0;
  // Format: H:MM:SS.cs (e.g., 0:00:01.50 or 00:00:01.50)
  const parts = timeStr.trim().split(':');
  if (parts.length < 3) return 0;
  const hours = parseFloat(parts[0]) || 0;
  const minutes = parseFloat(parts[1]) || 0;
  const seconds = parseFloat(parts[2]) || 0;
  return hours * 3600 + minutes * 60 + seconds;
}

export function secondsToAssTime(totalSeconds: number): string {
  if (isNaN(totalSeconds) || totalSeconds < 0) totalSeconds = 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  const cs = Math.floor((totalSeconds % 1) * 100);

  const mStr = minutes.toString().padStart(2, '0');
  const sStr = secs.toString().padStart(2, '0');
  const csStr = cs.toString().padStart(2, '0');

  return `${hours}:${mStr}:${sStr}.${csStr}`;
}

export const secondsToTime = secondsToAssTime;

/**
 * Sanitiza o texto de legendas removendo quebras de linha escapadas e tags de estilo ASS.
 */
export function sanitizeSubtitleText(rawText: string, preserveNewlines = false): string {
  if (!rawText) return '';

  if (preserveNewlines) {
    return rawText
      // 1. Remove tags de formatação de estilo ASS como {\an8}, {\b1}, {\i1}, etc.
      .replace(/\{[^}]*\}/g, '')
      // 2. Converte quebras de linha escapadas padrão ASS/C (\N, \n, \\n, \\N) em \n real
      .replace(/\\+[nN]/g, '\n')
      .replace(/\\[rRtThH]/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      // 3. Normaliza o espaçamento ao redor de marcações entre colchetes.
      .replace(/\]([^\s.,!?;:\]])/g, '] $1')
      .replace(/([^\s.,!?;:[(])\[/g, '$1 [')
      // 4. Limpa cada linha mantendo quebras reais
      .split('\n')
      .map((l) => l.replace(/\s{2,}/g, ' ').trim())
      .join('\n')
      .trim();
  }

  return rawText
    // 1. Remove tags de formatação de estilo ASS como {\an8}, {\b1}, {\i1}, etc.
    .replace(/\{[^}]*\}/g, '')
    // 2. Remove quebras de linha escapadas padrão ASS/C (\N, \n, \r, \t, \h, \\n, \\N)
    .replace(/\\[nNrRtThH]/g, ' ')
    .replace(/\\+[nN]/g, ' ')
    // 3. Remove variações literais de barra normal (/n, /N, //n) geradas por LLMs
    .replace(/(?:^|\s|\]|\))\s*\/+[nN]\s*(?:$|\s|\[|\()/gi, ' ')
    .replace(/\s*\/+[nN]\b/gi, ' ')
    .replace(/\b\/+[nN]\s*/gi, ' ')
    // 4. Normaliza o espaçamento ao redor de marcações entre colchetes.
    .replace(/\]([^\s.,!?;:\]])/g, '] $1')
    .replace(/([^\s.,!?;:[(])\[/g, '$1 [')
    // 5. Normalizar quebras de linha reais e espaços múltiplos
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseAssContent(rawAss: string): AssParsed {
  const lines = rawAss.split('\n').map((l) => l.trim());

  const scriptInfo: AssScriptInfo = {
    title: 'Legendas Whisper',
    scriptType: 'v4.00+',
    wrapStyle: '0',
    scaledBorderAndShadow: 'yes',
  };

  const styles: AssStyle[] = [];
  const events: SubtitleEvent[] = [];
  const warnings: string[] = [];

  let currentSection = '';
  let soundEffectCount = 0;
  let forbiddenSilenceCount = 0;

  for (const line of lines) {
    if (!line || line.startsWith(';')) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.substring(1, line.length - 1).toLowerCase();
      continue;
    }

    if (currentSection === 'script info') {
      const [key, ...valParts] = line.split(':');
      if (key && valParts.length > 0) {
        const value = valParts.join(':').trim();
        if (key.toLowerCase() === 'title') scriptInfo.title = value;
        if (key.toLowerCase() === 'scripttype') scriptInfo.scriptType = value;
      }
    } else if (currentSection === 'v4+ styles' || currentSection === 'v4 styles') {
      if (line.startsWith('Style:')) {
        const parts = line.substring(6).split(',').map((s) => s.trim());
        if (parts.length >= 10) {
          styles.push({
            name: parts[0] || 'Default',
            fontname: parts[1] || 'Arial',
            fontsize: parseFloat(parts[2]) || 20,
            primaryColour: parts[3] || '&H00FFFFFF',
            secondaryColour: parts[4] || '&H000000FF',
            outlineColour: parts[5] || '&H00000000',
            backColour: parts[6] || '&H00000000',
            bold: parseInt(parts[7]) || 0,
            italic: parseInt(parts[8]) || 0,
            underline: parseInt(parts[9]) || 0,
            strikeOut: parseInt(parts[10]) || 0,
            scaleX: parseFloat(parts[11]) || 100,
            scaleY: parseFloat(parts[12]) || 100,
            spacing: parseFloat(parts[13]) || 0,
            angle: parseFloat(parts[14]) || 0,
            borderStyle: parseInt(parts[15]) || 1,
            outline: parseFloat(parts[16]) || 2,
            shadow: parseFloat(parts[17]) || 2,
            alignment: parseInt(parts[18]) || 2,
            marginL: parseInt(parts[19]) || 10,
            marginR: parseInt(parts[20]) || 10,
            marginV: parseInt(parts[21]) || 10,
            encoding: parseInt(parts[22]) || 1,
          });
        }
      }
    } else if (currentSection === 'events') {
      if (line.startsWith('Dialogue:')) {
        const dialogueContent = line.substring(9).trim();
        const parts = dialogueContent.split(',');
        if (parts.length >= 10) {
          const layer = parseInt(parts[0]) || 0;
          const start = parts[1].trim();
          const end = parts[2].trim();
          const style = parts[3].trim();
          const name = parts[4].trim();
          const marginL = parseInt(parts[5]) || 0;
          const marginR = parseInt(parts[6]) || 0;
          const marginV = parseInt(parts[7]) || 0;
          const effect = parts[8].trim();
          const rawText = parts.slice(9).join(',');
          const text = sanitizeSubtitleText(rawText);

          // Identifica marcações de efeitos sonoros entre colchetes.
          const bracketMatches: string[] = text.match(/\[(.*?)\]/g) || [];
          const extractedSoundFX: string[] = [];

          bracketMatches.forEach((match: string) => {
            const inner = match.substring(1, match.length - 1).toLowerCase().trim();
            if (inner === 'silêncio' || inner === 'silencio' || inner === 'silence') {
              forbiddenSilenceCount++;
              warnings.push(`Regra violada: A tag [silêncio] foi encontrada no timestamp ${start}.`);
            } else {
              soundEffectCount++;
              extractedSoundFX.push(match);
            }
          });

          // Clean speech text
          const speechText = sanitizeSubtitleText(text.replace(/\[(.*?)\]/g, ''));

          events.push({
            id: `event-${events.length}-${Math.random().toString(36).substr(2, 4)}`,
            layer,
            start,
            end,
            startSeconds: timeToSeconds(start),
            endSeconds: timeToSeconds(end),
            style,
            name,
            marginL,
            marginR,
            marginV,
            effect,
            text,
            soundEffects: extractedSoundFX,
            speechText,
          });
        }
      }
    }
  }

  if (styles.length === 0) {
    styles.push({
      name: 'Default',
      fontname: 'Arial',
      fontsize: 20,
      primaryColour: '&H00FFFFFF',
      secondaryColour: '&H000000FF',
      outlineColour: '&H00000000',
      backColour: '&H00000000',
      bold: 0,
      italic: 0,
      underline: 0,
      strikeOut: 0,
      scaleX: 100,
      scaleY: 100,
      spacing: 0,
      angle: 0,
      borderStyle: 1,
      outline: 2,
      shadow: 2,
      alignment: 2,
      marginL: 10,
      marginR: 10,
      marginV: 10,
      encoding: 1,
    });
  }

  const hasHeaders = rawAss.includes('[Script Info]') && rawAss.includes('[Events]');
  const isValid = hasHeaders && events.length > 0 && forbiddenSilenceCount === 0;

  return {
    scriptInfo,
    styles,
    events,
    raw: rawAss,
    validation: {
      isValid,
      hasHeaders,
      soundEffectCount,
      forbiddenSilenceCount,
      warnings,
    },
  };
}

export function generateAssString(parsed: AssParsed): string {
  let output = `[Script Info]
Title: ${parsed.scriptInfo.title || 'Legendas Whisper'}
ScriptType: ${parsed.scriptInfo.scriptType || 'v4.00+'}
WrapStyle: ${parsed.scriptInfo.wrapStyle || '0'}
ScaledBorderAndShadow: ${parsed.scriptInfo.scaledBorderAndShadow || 'yes'}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
`;

  parsed.styles.forEach((st) => {
    output += `Style: ${st.name},${st.fontname},${st.fontsize},${st.primaryColour},${st.secondaryColour},${st.outlineColour},${st.backColour},${st.bold},${st.italic},${st.underline},${st.strikeOut},${st.scaleX},${st.scaleY},${st.spacing},${st.angle},${st.borderStyle},${st.outline},${st.shadow},${st.alignment},${st.marginL},${st.marginR},${st.marginV},${st.encoding}\n`;
  });

  output += `\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;

  parsed.events.forEach((ev) => {
    output += `Dialogue: ${ev.layer},${ev.start},${ev.end},${ev.style || 'Default'},${ev.name || ''},${ev.marginL},${ev.marginR},${ev.marginV},${ev.effect || ''},${ev.text}\n`;
  });

  return output;
}

/**
 * Converts ASS parsed structure into TTMLDocument object for app native timeline rendering.
 */
export function convertAssToTTMLDoc(parsed: AssParsed): any {
  const subtitles = dedupeAdjacentCaptions(
    parsed.events.map((ev, idx) => ({
      id: `whisper-${idx + 1}`,
      begin: ev.startSeconds,
      end: ev.endSeconds,
      text: wrapCaptionText(sanitizeSubtitleText(ev.text)),
      color: '#FFFFFF',
      style: 'sdhStyle',
      region: 'bottomCenter',
    }))
  );

  return {
    metadata: {
      title: parsed.scriptInfo.title || 'Legendas Whisper',
      language: 'pt-BR',
    },
    styles: {
      sdhStyle: {
        id: 'sdhStyle',
        fontFamily: 'Noto Sans, sansSerif',
        color: '#FFFFFF',
        fontWeight: 'medium',
        fontSize: '70%',
        textAlign: 'center',
        lineHeight: '130%',
        letterSpacing: '0.05c',
      },
    },
    regions: {
      bottomCenter: {
        id: 'bottomCenter',
        origin: '10% 65%',
        extent: '80% 30%',
        displayAlign: 'after',
        textAlign: 'center',
        // Sem isto, o TTML recorta (overflow padrão = hidden) a linha que passa da região.
        overflow: 'visible',
      },
    },
    subtitles,
  };
}
