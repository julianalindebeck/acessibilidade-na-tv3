/** Gera localmente um roteiro de audiodescrição com Ollama e o engine de código aberto. */

import type { PluginContract, PluginMetadata, PluginExecutionResult } from '../../backend/plugins/PluginContract';
import type { Asset } from '../../backend/models/Asset';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { localStorageManager } from '../../backend/storage/localStorage';
import { resolveLocalModelConfig, type LocalModelConfig } from './config';
import { isNonSpeechCue } from '../../backend/utils/nonSpeechCues';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_DIR = path.join(__dirname, 'python');
const SCRIPT_PATH = path.join(PYTHON_DIR, 'generate_script.py');
const EXIT_NO_GAPS = 5;

interface GeneratedCue {
  id: string;
  begin: number;
  end: number;
  text: string;
}

interface ScriptWarning {
  stage: string;
  error: string;
}

interface ScriptStreamResult {
  cues: GeneratedCue[];
  warnings: ScriptWarning[];
}

export function createAIAudioDescriptionPlugins(): AIAudioDescriptionPlugin[] {
  return [new AIAudioDescriptionPlugin()];
}

/**
 * Falas da legenda do projeto para localizar as pausas; null quando não há legenda com tempos
 * (aí o Python transcreve com o Whisper). Sons ambientes ("[passos]", "♪") contam como pausa,
 * não como fala; uma legenda só de sons gera lista vazia (vídeo inteiro é pausa).
 */
export function speechSegmentsFromSubtitle(inputAssets: Asset[]): Array<{ begin: number; end: number; text: string }> | null {
  const subtitle =
    inputAssets.find((a) => a.type === 'subtitle') ?? inputAssets.find((a) => a.type === 'caption_with_intention');
  const timed = timedSegments(subtitle);
  if (timed.length === 0) return null;
  return timed
    .filter((s) => !isNonSpeechCue({ text: s.text ?? '', cueType: s.cueType, type: s.type }))
    .map((s) => ({ begin: s.begin ?? s.start, end: s.end, text: s.text ?? '' }));
}

function timedSegments(asset: Asset | undefined): any[] {
  const segments: any[] = Array.isArray(asset?.data) ? asset.data : asset?.data?.subtitles ?? [];
  return segments.filter((s) => Number.isFinite(s?.begin ?? s?.start) && Number.isFinite(s?.end));
}

export class AIAudioDescriptionPlugin implements PluginContract {
  public readonly metadata: PluginMetadata;

  constructor() {
    this.metadata = {
      id: 'ai-audio-description',
      name: 'Audiodescrição por IA (local)',
      version: '1.1.0',
      description: 'Gera roteiros com Ollama/Gemma local; usa legendas existentes ou Whisper local.',
      capabilities: ['audio_description.generate_script'],
    };
  }

  public async execute(
    capability: string,
    inputAssets: Asset[],
    options: Record<string, any> = {},
    onProgress?: (percent: number, message: string) => void
  ): Promise<PluginExecutionResult> {
    const startTime = Date.now();
    const logs: string[] = [`[AIAudioDescription] Capacidade '${capability}'`];
    const fail = (error: string): PluginExecutionResult => {
      logs.push(`[ERRO] ${error}`);
      return { success: false, executionTimeMs: Date.now() - startTime, logs, producedAssets: [], error };
    };

    const videoAsset = inputAssets.find((a) => a.type === 'video');
    const videoPath = localStorageManager.resolveVideoFilePath(videoAsset, options.projectId || videoAsset?.projectId);
    if (!videoPath || !fs.existsSync(videoPath)) {
      return fail('Nenhum vídeo encontrado neste projeto. Faça o upload antes de gerar a audiodescrição.');
    }

    const config = resolveLocalModelConfig();
    logs.push(`Vídeo: ${videoPath}`, `Modelo: ${config.model} em ${config.baseUrl} (${config.provider})`);

    const segmentsFile = this.writeSubtitleSegments(inputAssets);
    if (segmentsFile) logs.push('Usando a legenda existente do projeto para localizar as falas.');

    let parsed: ScriptStreamResult;
    try {
      parsed = await this.runPython(videoPath, config, segmentsFile, options, logs, onProgress);
    } catch (err: any) {
      if (options.signal?.aborted) throw new Error('Processamento cancelado pelo usuário.');
      const message = String(err.message).replace(/^\[ERRO\]\s*/, '');
      if (err.exitCode === EXIT_NO_GAPS && !message.startsWith('Nenhuma descrição')) {
        return fail(`Nenhuma pausa utilizável foi encontrada no vídeo. ${message}`);
      }
      return fail(message);
    } finally {
      if (segmentsFile) fs.rmSync(segmentsFile, { force: true });
    }

    for (const warning of parsed.warnings) logs.push(`[AVISO ${warning.stage}] ${warning.error}`);

    const items = parsed.cues.map((cue) => ({ ...cue, type: 'narration' as const }));
    logs.push(`${items.length} descrições geradas.`);
    onProgress?.(100, `${items.length} descrições geradas.`);

    // Na geração progressiva do player, as descrições já foram publicadas uma a uma e o roteiro
    // pertence ao serviço do player — produzir um asset aqui duplicaria (e sobrescreveria) o dele.
    if (options.streamCues) {
      return { success: true, executionTimeMs: Date.now() - startTime, logs, producedAssets: [] };
    }

    return {
      success: true,
      executionTimeMs: Date.now() - startTime,
      logs,
      producedAssets: [
        {
          type: 'audio_description_script',
          title: `Roteiro AD (IA · ${config.model})`,
          data: { language: 'pt-BR', items, complete: true },
          parentAssetIds: videoAsset ? [videoAsset.id] : [],
          metadata: { provider: config.provider, model: config.model, warnings: parsed.warnings.length },
        },
      ],
    };
  }

  /** Grava os segmentos de fala da legenda (se houver) num JSON temporário para o Python. */
  private writeSubtitleSegments(inputAssets: Asset[]): string | null {
    const usable = speechSegmentsFromSubtitle(inputAssets);
    if (!usable) return null;
    const file = path.join(os.tmpdir(), `aiad_segments_${randomUUID()}.json`);
    fs.writeFileSync(file, JSON.stringify(usable), 'utf-8');
    return file;
  }

  /**
   * Executa o script Python lendo o stdout linha a linha: cada descrição pronta é publicada na hora
   * via `onPartialUpdate`, sem esperar o roteiro inteiro.
   */
  private runPython(
    videoPath: string,
    config: LocalModelConfig,
    segmentsFile: string | null,
    options: Record<string, any>,
    logs: string[],
    onProgress?: (percent: number, message: string) => void
  ): Promise<ScriptStreamResult> {
    const args = [
      SCRIPT_PATH,
      '--video', videoPath,
      '--base-url', config.baseUrl,
      '--model', config.model,
      '--max-frames', String(config.maxFrames),
      '--whisper-model', config.whisperModel,
      '--max-segments', String(config.maxSegments),
      '--max-output-tokens', String(config.maxOutputTokens),
    ];
    if (segmentsFile) args.push('--segments-json', segmentsFile);
    args.push('--temperature', String(config.temperature));

    return new Promise((resolve, reject) => {
      const child = spawn(this.resolvePythonExecutable(), args, {
        cwd: PYTHON_DIR,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      options.onRegisterChildProcess?.(child);

      const cues: GeneratedCue[] = [];
      const warnings: ScriptWarning[] = [];
      let buffer = '';
      let err = '';

      const handleEvent = (event: Record<string, any>) => {
        if (event.event === 'cue') {
          const cue: GeneratedCue = {
            id: randomUUID(),
            begin: Math.round(Number(event.start) * 100) / 100,
            end: Math.round(Number(event.end) * 100) / 100,
            text: String(event.text || '').trim(),
          };
          if (!Number.isFinite(cue.begin) || !Number.isFinite(cue.end) || cue.end <= cue.begin || !cue.text) {
            return;
          }
          cues.push(cue);
          logs.push(`Descrição ${cues.length} em ${cue.begin}s: ${cue.text}`);
          options.onPartialUpdate?.({ type: 'ad-cue', ...cue });
        } else if (event.event === 'done') {
          for (const warning of event.warnings || []) {
            warnings.push({ stage: String(warning.stage), error: String(warning.error) });
          }
        }
      };

      child.stdout.on('data', (chunk: Buffer) => {
        buffer += chunk.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim().startsWith('{')) continue;
          try {
            handleEvent(JSON.parse(line));
          } catch {
            // O stdout pode trazer mensagens de bibliotecas que não são JSON.
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        err += text;
        for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
          logs.push(line);
          const match = line.match(/^\[(\d+)%\]\s*(.*)$/);
          if (match) onProgress?.(parseInt(match[1], 10), match[2]);
        }
      });

      child.on('error', reject);
      child.on('close', (code: number | null) => {
        if (code === 0) return resolve({ cues, warnings });
        const lastError = err.split(/\r?\n/).filter((l) => l.includes('[ERRO]') || l.includes('Error')).pop();
        reject(Object.assign(new Error(lastError || `Falha no script Python (código ${code}).`), { exitCode: code }));
      });
    });
  }

  private resolvePythonExecutable(): string {
    if (process.env.PYTHON_PATH) return process.env.PYTHON_PATH;
    const rootDir = path.resolve(__dirname, '../../../');
    const candidates = [path.join(rootDir, '.venv', 'Scripts', 'python.exe'), path.join(rootDir, '.venv', 'bin', 'python')];
    return candidates.find((p) => fs.existsSync(p)) ?? (process.platform === 'win32' ? 'python' : 'python3');
  }
}
