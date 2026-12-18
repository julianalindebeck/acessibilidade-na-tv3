export interface LocalModelConfig {
  provider: 'local';
  baseUrl: string;
  model: string;
  maxFrames: number;
  temperature: number;
  whisperModel: string;
  /** Teto de descrições por vídeo: mantém previsível o número de chamadas ao modelo de visão. */
  maxSegments: number;
  /** Teto de tokens por descrição: narrações curtas cabem na pausa e saem muito mais rápido. */
  maxOutputTokens: number;
}

const env = (name: string, fallback = ''): string => process.env[name]?.trim() || fallback;
const temperature = (): number => {
  const raw = process.env.AIAD_LOCAL_TEMPERATURE?.trim();
  if (!raw) return 0.2;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0.2;
};

const positiveInt = (name: string, fallback: number, minimum = 1): number => {
  const value = Number(process.env[name]?.trim());
  return Number.isFinite(value) && value >= minimum ? Math.round(value) : fallback;
};

export function resolveLocalModelConfig(): LocalModelConfig {
  return {
    provider: 'local',
    baseUrl: env('AIAD_LOCAL_BASE_URL', 'http://127.0.0.1:11434/v1'),
    model: env('AIAD_LOCAL_MODEL', 'gemma3:4b'),
    // 1 quadro por pausa: num modelo de visão local, cada quadro extra custa segundos de prefill.
    maxFrames: positiveInt('AIAD_LOCAL_MAX_FRAMES', 1),
    temperature: temperature(),
    whisperModel: env('AIAD_WHISPER_MODEL', 'base'),
    maxSegments: positiveInt('AIAD_MAX_SEGMENTS', 10),
    maxOutputTokens: positiveInt('AIAD_MAX_OUTPUT_TOKENS', 80, 16),
  };
}
