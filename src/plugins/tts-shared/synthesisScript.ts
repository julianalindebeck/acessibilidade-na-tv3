/**
 * Lógica comum à síntese local de audiodescrição com Chatterbox:
 * seleção dos blocos a sintetizar, registro do áudio gerado e montagem do roteiro resultante.
 */

import type { Asset } from '../../backend/models/Asset';
import type { PluginExecutionResult } from '../../backend/plugins/PluginContract';
import path from 'path';
import fs from 'fs';

/** Prefixo de log que marca falha de um bloco (usado para detectar "nenhum áudio gerado"). */
export const SYNTHESIS_FAILURE_PREFIX = 'Falha na sintese';

export interface SynthesisSelection {
  scriptAsset: Asset;
  allItems: any[];
  itemsToProcess: any[];
}

/**
 * Localiza o roteiro de AD e escolhe os blocos alvo: um (targetItemId), um lote (targetItemIds)
 * ou todos. O lote é o que permite sintetizar a audiodescrição em partes, conforme o roteiro cresce.
 */
export function selectItemsForSynthesis(
  inputAssets: Asset[],
  targetItemId?: string,
  targetItemIds?: string[]
): SynthesisSelection {
  const scriptAsset = inputAssets.find((a) => a.type === 'audio_description_script');
  if (!scriptAsset || !scriptAsset.data || !scriptAsset.data.items) {
    throw new Error('Asset de Roteiro de Audiodescricao nao encontrado para sintese de audio.');
  }

  const wanted = targetItemIds?.length ? new Set(targetItemIds) : undefined;
  const allItems: any[] = JSON.parse(JSON.stringify(scriptAsset.data.items));
  const itemsToProcess = wanted
    ? allItems.filter((it) => wanted.has(it.id))
    : targetItemId
      ? allItems.filter((it) => it.id === targetItemId)
      : allItems;

  if (itemsToProcess.length === 0) {
    const requested = wanted ? [...wanted].join(', ') : targetItemId;
    throw new Error(
      requested
        ? `Item com ID "${requested}" nao foi encontrado no roteiro.`
        : 'Nenhum item disponivel para sintese.'
    );
  }
  return { scriptAsset, allItems, itemsToProcess };
}

/** Remove anotações entre colchetes que não devem ser lidas pela voz. */
export function cleanNarrationText(text: string): string {
  return text.replace(/\[.*?\]/g, '').trim() || text;
}

/** Atualiza o bloco com o áudio recém-gerado (o hash do texto marca o áudio como atual). */
export function markItemSynthesized(
  allItems: any[],
  item: any,
  audioFileName: string,
  duration: number,
  voice: string,
  audioUrl = `/outputs/${audioFileName}`
): void {
  const index = allItems.findIndex((it) => it.id === item.id);
  if (index === -1) return;
  allItems[index] = {
    ...allItems[index],
    audioUrl,
    audioDuration: duration,
    // Áudio novo começa na velocidade normal, e o bloco passa a ter o tamanho dele
    audioSpeed: undefined,
    end: allItems[index].begin + duration,
    audioTextHash: item.text.trim(),
    isAudioStale: false,
    // O bloco mostra a voz do áudio atual: um nome antigo aqui diria que outro narrador está falando
    speaker: voice,
  };
}

/** Resultado da síntese: falha só quando nenhum bloco gerou áudio. */
export function buildSynthesisResult(
  selection: SynthesisSelection,
  logs: string[],
  startTime: number,
  metadata: Record<string, any>
): PluginExecutionResult {
  const { scriptAsset, allItems, itemsToProcess } = selection;
  const failed = logs.filter((l) => l.startsWith(SYNTHESIS_FAILURE_PREFIX));
  if (itemsToProcess.length > 0 && failed.length === itemsToProcess.length) {
    const error = `Nenhum audio foi gerado (${itemsToProcess.length} falha(s)). ${failed[0]}`;
    return { success: false, executionTimeMs: Date.now() - startTime, logs, producedAssets: [], error };
  }

  return {
    success: true,
    executionTimeMs: Date.now() - startTime,
    logs,
    producedAssets: [
      {
        id: scriptAsset.id,
        type: 'audio_description_script',
        title: scriptAsset.title,
        data: { ...scriptAsset.data, items: allItems },
        metadata: { ...scriptAsset.metadata, lastSynthesizedAt: new Date().toISOString(), ...metadata },
      } as PluginExecutionResult['producedAssets'][number],
    ],
  };
}

/**
 * Usa somente o Python configurado ou o ambiente virtual local do Chatterbox.
 */
export function resolvePythonExecutable(envVar: string, venvDir: string): string | null {
  const fromEnv = process.env[envVar];
  if (fromEnv) return fromEnv;
  const venvPython =
    process.platform === 'win32' ? path.resolve(venvDir, 'Scripts', 'python.exe') : path.resolve(venvDir, 'bin', 'python');
  if (fs.existsSync(venvPython)) return venvPython;
  return null;
}
