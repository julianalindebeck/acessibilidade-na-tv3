import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

/**
 * Esteira progressiva da audiodescrição: o roteiro publica cada descrição assim que fica pronta, a
 * síntese roda em cima do que já chegou e o player passa a ter blocos tocáveis antes do fim.
 */
describe('geração progressiva de audiodescrição', () => {
  it('libera cada bloco assim que é sintetizado, sem esperar o roteiro inteiro', async () => {
    const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv3-player-streaming-'));
    const storageDir = path.join(testRoot, 'storage');
    const dataDir = path.join(storageDir, 'data');
    const videoPath = path.join(testRoot, 'pilot.mp4');
    const projectId = 'proj-1797469525325-zihoc';
    const videoAssetId = 'asset-streaming-test-video';

    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(videoPath, 'video fixture');
    fs.writeFileSync(
      path.join(dataDir, 'projects.json'),
      JSON.stringify([
        {
          id: projectId,
          metadata: {
            title: 'Isolated streaming test',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          activeVideoAssetId: videoAssetId,
          assetIds: [videoAssetId],
        },
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'assets.json'),
      JSON.stringify([
        {
          id: videoAssetId,
          projectId,
          type: 'video',
          title: 'pilot.mp4',
          data: { filePath: videoPath, filename: 'pilot.mp4' },
          version: 1,
          parentAssetIds: [],
          createdBy: { type: 'user', id: 'test' },
          createdAt: new Date().toISOString(),
        },
      ])
    );
    process.env.STORAGE_DIR = storageDir;

    try {
      const [{ playerAccessibilityService }, { pluginManager }, { localStorageManager }] =
        await Promise.all([
          import('./playerAccessibilityService'),
          import('../plugins/PluginManager'),
          import('../storage/localStorage'),
        ]);

      const register = (id: string, capability: string) => {
        pluginManager.register({
          metadata: { id, name: id, version: 'test', description: 'test', capabilities: [capability] },
          execute: async () => ({ success: true, executionTimeMs: 0, logs: [], producedAssets: [] }),
        });
      };
      register('ai-audio-description', 'audio_description.generate_script');
      register('piper-tts', 'audio_description.generate_audio');

      const cues = [
        { id: 'cue-a', begin: 2, end: 5, text: 'Uma pessoa entra na sala.' },
        { id: 'cue-b', begin: 12, end: 15, text: 'Ela abre a janela.' },
      ];
      const synthesisBatches: string[][] = [];
      let releaseSecondCue = () => {};
      const secondCueGate = new Promise<void>((resolve) => {
        releaseSecondCue = resolve;
      });

      pluginManager.executeCapability = async (capability, inputAssets, options) => {
        if (capability === 'audio_description.generate_script') {
          assert.equal(options.streamCues, true, 'o player pede o roteiro em modo progressivo');
          options.onPartialUpdate?.({ type: 'ad-cue', ...cues[0] });
          // Segura a segunda descrição até o teste confirmar que a primeira já está tocável.
          await secondCueGate;
          options.onPartialUpdate?.({ type: 'ad-cue', ...cues[1] });
          return {
            pluginId: 'ai-audio-description',
            // Em modo progressivo o roteiro é do serviço do player, não do plugin.
            result: { success: true, executionTimeMs: 1, logs: [], producedAssets: [] },
          };
        }

        assert.equal(capability, 'audio_description.generate_audio');
        const script = inputAssets.find((asset) => asset.type === 'audio_description_script');
        assert.ok(script, 'o Piper recebe o roteiro em construção');
        const targets: string[] = options.targetItemIds || [];
        synthesisBatches.push(targets);

        const outputDirectory = localStorageManager.getProjectOutputsDir(projectId);
        const items = script.data.items.map((item: any) => {
          if (!targets.includes(item.id)) return item;
          const filename = `ad-${item.id}.mp3`;
          fs.writeFileSync(path.join(outputDirectory, filename), 'audio fixture');
          return {
            ...item,
            audioUrl: `/api/assets/media/${projectId}/outputs/${filename}`,
          };
        });

        return {
          pluginId: 'piper-tts',
          result: {
            success: true,
            executionTimeMs: 1,
            logs: [],
            producedAssets: [
              {
                id: script.id,
                type: 'audio_description_script',
                title: script.title,
                data: { ...script.data, items },
              },
            ],
          },
        };
      };

      const started = playerAccessibilityService.requestGeneration('scooby-doo', 'ad');
      assert.equal(started.alreadyAvailable, false);
      const requestId = started.request!.id;

      const waitFor = async (predicate: () => boolean, label: string) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (predicate()) return;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        throw new Error(`Timeout aguardando: ${label}`);
      };

      // Primeiro bloco pronto: já dá para reiniciar o vídeo com audiodescrição.
      await waitFor(
        () => (playerAccessibilityService.getRequest(requestId)?.readySegmentCount ?? 0) >= 1,
        'primeiro bloco sintetizado'
      );

      const partialRequest = playerAccessibilityService.getRequest(requestId);
      assert.equal(partialRequest?.status, 'processing');
      assert.equal(partialRequest?.safeToStart, true);

      const partialSnapshot = playerAccessibilityService.getResources('scooby-doo').resources.ad;
      assert.equal(partialSnapshot.state, 'available');
      assert.equal(partialSnapshot.partial, true);
      assert.equal(partialSnapshot.segments?.length, 1);
      assert.equal(partialSnapshot.segments?.[0].text, cues[0].text);
      // Recurso ainda incompleto não dispensa a geração em andamento.
      assert.equal(
        playerAccessibilityService.requestGeneration('scooby-doo', 'ad').alreadyAvailable,
        false
      );

      releaseSecondCue();

      await waitFor(
        () => playerAccessibilityService.getRequest(requestId)?.status === 'completed',
        'geração concluída'
      );

      const finalSnapshot = playerAccessibilityService.getResources('scooby-doo').resources.ad;
      assert.equal(finalSnapshot.state, 'available');
      assert.equal(finalSnapshot.partial, undefined);
      assert.deepEqual(
        finalSnapshot.segments?.map((segment) => segment.text),
        cues.map((cue) => cue.text)
      );
      // Cada lote foi sintetizado uma vez só, conforme as descrições chegaram.
      assert.deepEqual(synthesisBatches, [['cue-a'], ['cue-b']]);
      // Com o roteiro completo, pedir de novo não refaz nada.
      assert.equal(
        playerAccessibilityService.requestGeneration('scooby-doo', 'ad').alreadyAvailable,
        true
      );
    } finally {
      fs.rmSync(testRoot, { recursive: true, force: true });
      delete process.env.STORAGE_DIR;
    }
  });
});
