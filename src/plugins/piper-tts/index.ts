
/**
 * Piper TTS Plugin (Backend Node.js + Python local)
 *
 * Sintetiza as locuções de audiodescrição utilizando o Piper TTS,
 * executado localmente com suporte a CPU e CUDA.
 * Utiliza o ambiente virtual principal do projeto (.venv).
 */

import type {
  PluginContract,
  PluginMetadata,
  PluginExecutionResult,
} from '../../backend/plugins/PluginContract';
import type { Asset } from '../../backend/models/Asset';
import { localStorageManager } from '../../backend/storage/localStorage';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import {
  selectItemsForSynthesis,
  cleanNarrationText,
  markItemSynthesized,
  buildSynthesisResult,
  resolvePythonExecutable,
  SYNTHESIS_FAILURE_PREFIX,
} from '../tts-shared/synthesisScript';

import {
  runOneShotWorker,
  type WorkerEvent,
  type SynthesisRequest,
} from './workerProcess';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VOICE_LABEL = 'Piper - pt-BR Cadu Medium';

const WORKER_SCRIPT = path.join(__dirname, 'piper_worker.py');

const MODEL_PATH = path.resolve(
  __dirname,
  '../../../pt_BR-cadu-medium.onnx'
);
const CONFIG_PATH = path.join(__dirname, 'pt_BR-cadu-medium.onnx.json');

export const PIPER_SETUP_HINT =
  'Ambiente do Python não encontrado. Verifique a instalação do Piper no .venv ou defina PIPER_PYTHON.';

export class PiperTTSPlugin implements PluginContract {
  public readonly metadata: PluginMetadata = {
    id: 'piper-tts',
    name: 'Piper',
    version: '1.0.0',
    description:
      'Gera áudio de audiodescrição localmente com o modelo Piper em português brasileiro.',
    capabilities: ['audio_description.generate_audio'],
    options: [
      {
        id: 'device',
        label: 'Dispositivo',
        type: 'select',
        defaultValue: 'cpu',
        choices: [
          { value: 'cpu', label: 'CPU' },
          { value: 'cuda', label: 'GPU (CUDA)' },
        ],
      },
    ],
  };

  public async execute(
    capability: string,
    inputAssets: Asset[],
    options: Record<string, any> = {},
    onProgress?: (percent: number, message: string) => void
  ): Promise<PluginExecutionResult> {
    const startTime = Date.now();

    const selection = selectItemsForSynthesis(
      inputAssets,
      options.targetItemId,
      options.targetItemIds
    );

    const { allItems, itemsToProcess } = selection;
    const projectId = typeof options.projectId === 'string' ? options.projectId : '';
    if (!projectId) {
      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs: ['[ERRO] Projeto não informado para armazenar os áudios de audiodescrição.'],
        producedAssets: [],
        error: 'Projeto não informado para armazenar os áudios de audiodescrição.',
      };
    }

    const logs: string[] = [
      `[Piper] Síntese de ${itemsToProcess.length} bloco(s) de audiodescrição.`,
    ];

    const pythonExe = resolvePythonExecutable(
      'PIPER_PYTHON',
      '.venv'
    );

    if (!pythonExe) {
      logs.push(`[ERRO] ${PIPER_SETUP_HINT}`);

      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs,
        producedAssets: [],
        error: PIPER_SETUP_HINT,
      };
    }

    if (!fs.existsSync(MODEL_PATH)) {
      const error = `Modelo Piper não encontrado: ${MODEL_PATH}`;

      logs.push(`[ERRO] ${error}`);

      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs,
        producedAssets: [],
        error,
      };
    }

    if (!fs.existsSync(CONFIG_PATH)) {
      const error = `Configuração do modelo Piper não encontrada: ${CONFIG_PATH}`;

      logs.push(`[ERRO] ${error}`);

      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs,
        producedAssets: [],
        error,
      };
    }

    if (!fs.existsSync(WORKER_SCRIPT)) {
      const error = `Worker Python não encontrado: ${WORKER_SCRIPT}`;

      logs.push(`[ERRO] ${error}`);

      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs,
        producedAssets: [],
        error,
      };
    }

    const outputsDir = localStorageManager.getProjectOutputsDir(projectId);

    if (!fs.existsSync(outputsDir)) {
      fs.mkdirSync(outputsDir, { recursive: true });
    }

    const basePath = (process.env.BASE_PATH || '').replace(/\/+$/, '');
    const stamp = Date.now();

    const jobs = itemsToProcess.map((item) => {
      const audioFileName = `ad_${item.id}_${stamp}.mp3`;

      return {
        id: item.id,
        text: cleanNarrationText(item.text),
        output: path.join(outputsDir, audioFileName),
        audioFileName,
        window: Math.max(0, item.end - item.begin),
      };
    });

    const device =
      options.device || process.env.PIPER_DEVICE || 'cpu';

    const request: SynthesisRequest = {
      jobs: jobs.map(({ id, text, output, window }) => ({
        id,
        text,
        output,
        window,
      })),
    };

    let done = 0;

    onProgress?.(5, 'Carregando o modelo Piper...');

    const onEvent = (evt: WorkerEvent) => {
      if (evt.event === 'loaded') {
        logs.push(`Modelo Piper carregado em ${String(evt.device).toUpperCase()}.`);

        onProgress?.(
          10,
          `Modelo pronto (${evt.device}). Sintetizando...`
        );
      } else if (evt.event === 'log') {
        logs.push(String(evt.message));
      } else if (evt.event === 'item') {
        done++;

        const job = jobs.find((j) => j.id === evt.id);
        const item = itemsToProcess.find((it) => it.id === evt.id);

        if (
          job &&
          item &&
          evt.success &&
          fs.existsSync(job.output) &&
          fs.statSync(job.output).size > 0
        ) {
          const audioUrl = `${basePath}/api/assets/media/${encodeURIComponent(projectId)}/outputs/${encodeURIComponent(job.audioFileName)}`;
          markItemSynthesized(
            allItems,
            item,
            job.audioFileName,
            evt.duration,
            VOICE_LABEL,
            audioUrl
          );

          const sped =
            evt.tempo > 1.001
              ? ` (acelerado ${evt.tempo}x para caber em ${job.window.toFixed(1)}s)`
              : '';

          logs.push(
            `Item "${evt.id}" sintetizado: ${job.audioFileName} (${evt.duration}s)${sped}`
          );
        } else {
          logs.push(
            `${SYNTHESIS_FAILURE_PREFIX} do item "${evt.id}": ${
              evt.error || 'Arquivo de áudio vazio ou inválido'
            }`
          );
        }

        const percent = Math.min(
          95,
          Math.round(10 + (done / jobs.length) * 85)
        );

        onProgress?.(
          percent,
          `Sintetizando locução ${done}/${jobs.length}...`
        );
      }
    };

    const outcome = await this.runOneShot(
      pythonExe,
      device,
      request,
      options,
      onEvent,
      outputsDir
    );

    if (!outcome.success) {
      const error = outcome.error || 'Falha no worker do Piper.';

      logs.push(`[ERRO] ${error}`);

      return {
        success: false,
        executionTimeMs: Date.now() - startTime,
        logs,
        producedAssets: [],
        error,
      };
    }

    const result = buildSynthesisResult(
      selection,
      logs,
      startTime,
      {
        voice: VOICE_LABEL,
        ttsProvider: this.metadata.id,
      }
    );

    if (result.success) {
      onProgress?.(
        100,
        'Síntese de audiodescrição concluída com sucesso!'
      );
    }

    return result;
  }

  /** Executa um lote de síntese e encerra o processo Python ao concluir. */
  private async runOneShot(
    pythonExe: string,
    device: string,
    request: SynthesisRequest,
    options: Record<string, any>,
    onEvent: (evt: WorkerEvent) => void,
    outputsDir: string
  ) {
    const jobsPath = path.join(
      outputsDir,
      `piper_jobs_${Date.now()}.json`
    );

    fs.writeFileSync(
      jobsPath,
      JSON.stringify(request.jobs),
      'utf-8'
    );

    const args = [
      WORKER_SCRIPT,
      '--jobs',
      jobsPath,
      '--model',
      MODEL_PATH,
      '--config',
      CONFIG_PATH,
      '--device',
      device,
    ];

    try {
      return await runOneShotWorker(
        pythonExe,
        args,
        options,
        onEvent
      );
    } finally {
      fs.rmSync(jobsPath, { force: true });
    }
  }
}
