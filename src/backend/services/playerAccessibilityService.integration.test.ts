import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

describe('player accessibility generation workflow', () => {
  it('deduplicates AD requests, passes the persisted script to Piper, and allows retry after failure', async () => {
    const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv3-player-accessibility-'));
    const storageDir = path.join(testRoot, 'storage');
    const dataDir = path.join(storageDir, 'data');
    const videoPath = path.join(testRoot, 'pilot.mp4');
    const projectId = 'proj-1797469525325-zihoc';
    const videoAssetId = 'asset-player-test-video';
    const project = {
      id: projectId,
      metadata: {
        title: 'Isolated player test',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      activeVideoAssetId: videoAssetId,
      assetIds: [videoAssetId],
    };
    const video = {
      id: videoAssetId,
      projectId,
      type: 'video',
      title: 'pilot.mp4',
      data: { filePath: videoPath, filename: 'pilot.mp4' },
      version: 1,
      parentAssetIds: [],
      createdBy: { type: 'user', id: 'test' },
      createdAt: new Date().toISOString(),
    };

    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(videoPath, 'video fixture');
    fs.writeFileSync(path.join(dataDir, 'projects.json'), JSON.stringify([project]));
    fs.writeFileSync(path.join(dataDir, 'assets.json'), JSON.stringify([video]));
    process.env.STORAGE_DIR = storageDir;

    try {
      const [
        { playerAccessibilityService },
        { pluginManager },
        { localStorageManager },
        { taskManager },
      ] =
        await Promise.all([
          import('./playerAccessibilityService'),
          import('../plugins/PluginManager'),
          import('../storage/localStorage'),
          import('../jobs/taskManager'),
        ]);
      const calls: Array<{ capability: string; inputAssetIds: string[] }> = [];
      let failFirstAudioAttempt = true;
      let synthesizedScriptId = '';
      const register = (id: string, capability: string) => {
        pluginManager.register({
          metadata: { id, name: id, version: 'test', description: 'test', capabilities: [capability] },
          execute: async () => ({
            success: true,
            executionTimeMs: 0,
            logs: [],
            producedAssets: [],
          }),
        });
      };
      register('ai-audio-description', 'audio_description.generate_script');
      register('piper-tts', 'audio_description.generate_audio');
      register('whisper-asr', 'subtitle.generate_cc');

      pluginManager.executeCapability = async (capability, inputAssets, options, preferredPluginId) => {
        calls.push({ capability, inputAssetIds: inputAssets.map((asset) => asset.id) });
        if (capability === 'subtitle.generate_cc') {
          options.onPartialUpdate?.({
            type: 'segment',
            begin: 0,
            end: 70,
            text: 'Legenda parcial de teste.',
          });
          await new Promise((resolve) => setTimeout(resolve, 150));
          return {
            pluginId: 'whisper-asr',
            result: {
              success: true,
              executionTimeMs: 1,
              logs: [],
              producedAssets: [
                {
                  type: 'subtitle',
                  title: 'CC de teste',
                  data: {
                    subtitles: [{ id: 'cc-1', begin: 1.5, end: 2.5, text: 'Olá.' }],
                  },
                  parentAssetIds: [videoAssetId],
                },
              ],
            },
          };
        }

        if (capability === 'audio_description.generate_script') {
          return {
            pluginId: preferredPluginId || 'ai-audio-description',
            result: {
              success: true,
              executionTimeMs: 1,
              logs: [],
              producedAssets: [
                {
                  type: 'audio_description_script',
                  title: 'Roteiro de teste',
                  data: {
                    items: [{ id: 'cue-1', begin: 2, end: 4, text: 'Uma pessoa entra.' }],
                  },
                  parentAssetIds: [videoAssetId],
                },
              ],
            },
          };
        }

        assert.equal(capability, 'audio_description.generate_audio');
        const script = inputAssets.find((asset) => asset.type === 'audio_description_script');
        assert.ok(script, 'Piper deve receber o asset de roteiro produzido pela etapa anterior');
        synthesizedScriptId = script.id;

        if (failFirstAudioAttempt) {
          failFirstAudioAttempt = false;
          return {
            pluginId: 'piper-tts',
            result: {
              success: false,
              executionTimeMs: 1,
              logs: [],
              producedAssets: [],
              error: 'Falha simulada do Piper',
            },
          };
        }

        const filename = 'ad-cue-1.mp3';
        const outputDirectory = localStorageManager.getProjectOutputsDir(projectId);
        fs.writeFileSync(path.join(outputDirectory, filename), 'audio fixture');
        const item = script.data.items[0];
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
                data: {
                  ...script.data,
                  items: [
                    {
                      ...item,
                      end: 3.5,
                      audioUrl: `/api/assets/media/${projectId}/outputs/${filename}`,
                    },
                  ],
                },
              },
            ],
          },
        };
      };

      const first = playerAccessibilityService.requestGeneration('scooby-doo', 'ad');
      const duplicate = playerAccessibilityService.requestGeneration('scooby-doo', 'ad');
      assert.equal(first.alreadyAvailable, false);
      assert.equal(duplicate.alreadyAvailable, false);
      assert.equal(first.request?.id, duplicate.request?.id);

      const waitForStatus = async (requestId: string, expected: string) => {
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const current = playerAccessibilityService.getRequest(requestId);
          if (current?.status === expected) return current;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error(`Timeout waiting for request ${requestId} to become ${expected}`);
      };

      const failedRequest = await waitForStatus(first.request!.id, 'failed');
      assert.match(failedRequest.error || '', /Falha simulada do Piper/);
      assert.equal(playerAccessibilityService.getResources('scooby-doo').resources.ad.state, 'failed');

      const retry = playerAccessibilityService.requestGeneration('scooby-doo', 'ad');
      assert.notEqual(retry.request?.id, first.request?.id);
      const completedRequest = await waitForStatus(retry.request!.id, 'completed');
      assert.equal(completedRequest.progressPercent, 100);
      assert.deepEqual(
        calls.filter((call) => call.capability.startsWith('audio_description.')).map((call) => call.capability),
        [
          'audio_description.generate_script',
          'audio_description.generate_audio',
          'audio_description.generate_audio',
        ]
      );
      assert.ok(
        calls.find((call) => call.capability === 'audio_description.generate_audio')?.inputAssetIds.includes(
          synthesizedScriptId
        )
      );

      const snapshot = playerAccessibilityService.getResources('scooby-doo');
      assert.equal(snapshot.resources.ad.state, 'available');
      assert.equal(snapshot.resources.ad.segments?.length, 1);
      assert.ok(snapshot.resources.ad.segments?.[0].audioUrl.endsWith('ad-cue-1.mp3'));

      const missingCaptionSnapshot = playerAccessibilityService.getResources('scooby-doo');
      assert.equal(missingCaptionSnapshot.resources.cc.state, 'missing');
      assert.equal(missingCaptionSnapshot.resources.cc.canGenerate, true);
      assert.equal(missingCaptionSnapshot.resources.cwi.state, 'missing');
      assert.equal(missingCaptionSnapshot.resources.cwi.canGenerate, false);

      const activeCcTask = taskManager.createTask(
        projectId,
        'subtitle.generate_cc',
        [videoAssetId],
        'whisper-asr',
        {}
      );
      const joinedCcRequest = playerAccessibilityService.requestGeneration('scooby-doo', 'cc');
      const duplicateCcRequest = playerAccessibilityService.requestGeneration('scooby-doo', 'cc');
      assert.equal(joinedCcRequest.request?.id, duplicateCcRequest.request?.id);
      const generatingSnapshot = playerAccessibilityService.getResources('scooby-doo');
      assert.equal(generatingSnapshot.resources.cc.state, 'generating');
      const ccRequestId = generatingSnapshot.resources.cc.requestId;
      assert.ok(ccRequestId);
      assert.equal(ccRequestId, joinedCcRequest.request?.id);
      assert.equal(
        taskManager
          .listTasks(projectId)
          .filter((task) => task.capability === 'subtitle.generate_cc').length,
        1
      );
      for (let attempt = 0; attempt < 20 && !activeCcTask.partialSubtitleOutput?.segments.length; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const partialRequest = playerAccessibilityService.getRequest(ccRequestId, 0, 0);
      assert.equal(partialRequest?.processedUntilSeconds, 70);
      assert.equal(partialRequest?.safeToStart, true);
      assert.equal(partialRequest?.safeToContinue, true);
      assert.deepEqual(partialRequest?.partialUpdates?.[0], {
        version: 1,
        type: 'segment',
        segment: {
          id: `${activeCcTask.id}-partial-1`,
          begin: 0,
          end: 70,
          text: 'Legenda parcial de teste.',
        },
      });
      // Com legenda ainda à frente do vídeo, a reprodução continua.
      const narrowWindow = playerAccessibilityService.getRequest(ccRequestId, 41, 1);
      assert.equal(narrowWindow?.marginSeconds, 29);
      assert.equal(narrowWindow?.safeToContinue, true);
      assert.deepEqual(narrowWindow?.partialUpdates, []);
      // Só para quando o vídeo alcança o trecho ainda não transcrito.
      const exhaustedWindow = playerAccessibilityService.getRequest(ccRequestId, 70, 1);
      assert.equal(exhaustedWindow?.marginSeconds, 0);
      assert.equal(exhaustedWindow?.safeToContinue, false);
      await waitForStatus(ccRequestId, 'completed');
      assert.equal(playerAccessibilityService.getResources('scooby-doo').resources.cc.state, 'available');
      assert.ok(activeCcTask.inputAssetIds.includes(videoAssetId));

      const persistedProject = JSON.parse(fs.readFileSync(path.join(dataDir, 'projects.json'), 'utf-8'))[0];
      const persistedAssets = JSON.parse(fs.readFileSync(path.join(dataDir, 'assets.json'), 'utf-8'));
      const persistedScript = persistedAssets.find(
        (asset: { type: string }) => asset.type === 'audio_description_script'
      );
      assert.ok(persistedProject.assetIds.includes(persistedScript.id));
      assert.ok(persistedScript.parentAssetIds.includes(videoAssetId));
      assert.ok(fs.existsSync(path.join(localStorageManager.getProjectOutputsDir(projectId), 'ad-cue-1.mp3')));

      const reopenedOutput = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '-e',
          "import { playerAccessibilityService } from './src/backend/services/playerAccessibilityService.ts'; console.log(JSON.stringify(playerAccessibilityService.getResources('scooby-doo').resources));",
        ],
        {
          cwd: process.cwd(),
          env: { ...process.env, STORAGE_DIR: storageDir },
          encoding: 'utf-8',
        }
      );
      const reopenedResources = JSON.parse(reopenedOutput);
      assert.equal(reopenedResources.ad.state, 'available');
      assert.equal(reopenedResources.cc.state, 'available');
    } finally {
      fs.rmSync(testRoot, { recursive: true, force: true });
      delete process.env.STORAGE_DIR;
    }
  });
});
