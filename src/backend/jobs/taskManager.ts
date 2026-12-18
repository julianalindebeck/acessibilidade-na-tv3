/**
 * Backend Task Manager (Fila de Processamento Assíncrono)
 * 
 * Gerencia o ciclo de vida de tarefas de longa duração fora do ciclo HTTP:
 * POST /api/tasks -> cria tarefa em background
 * GET /api/tasks/:id -> consulta status e progresso em tempo real (%)
 */

import type { AsyncTask } from '../models/Task';
import { pluginManager } from '../plugins/PluginManager';
import { assetService } from '../services/assetService';
import { projectService } from '../services/projectService';
import { execSync } from 'child_process';
import { applyWhisperPartialUpdate, type WhisperPartialUpdate } from './whisperProgress';
import { applyAdPartialCue, isAdPartialUpdate, type AdPartialUpdate } from './adProgress';

const DEPENDENCY_POLL_MS = 100;

const DEPENDENCY_LABELS: Record<string, string> = {
  'subtitle.generate_cc': 'Legendas',
  'subtitle.generate': 'Legendas',
  'audio_description.generate_script': 'Roteiro',
};

class TaskManager {
  private tasks: Map<string, AsyncTask> = new Map();
  private abortControllers: Map<string, AbortController> = new Map();
  private activeProcesses: Map<string, Set<any>> = new Map();

  public createTask(
    projectId: string,
    capability: string,
    inputAssetIds: string[],
    preferredPluginId?: string,
    options: Record<string, any> = {},
    dependsOnTaskIds: string[] = []
  ): AsyncTask {
    const id = `task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const task: AsyncTask = {
      id,
      projectId,
      capability,
      pluginId: preferredPluginId || 'auto',
      status: 'pending',
      progressPercent: 0,
      statusMessage: 'Tarefa criada na fila de processamento',
      inputAssetIds,
      producedAssetIds: [],
      dependsOnTaskIds,
      logs: [`[${new Date().toLocaleTimeString()}] Tarefa ${id} inicializada para capacidade '${capability}'`],
      createdAt: new Date().toISOString(),
    };

    this.tasks.set(id, task);

    const abortController = new AbortController();
    this.abortControllers.set(id, abortController);
    this.activeProcesses.set(id, new Set());

    // Executa em segundo plano sem bloquear a resposta HTTP
    setImmediate(() => {
      this.runTask(id, options);
    });

    return task;
  }

  public getTask(id: string): AsyncTask | undefined {
    return this.tasks.get(id);
  }

  public listTasks(projectId?: string): AsyncTask[] {
    const all = Array.from(this.tasks.values());
    if (projectId) {
      return all.filter((t) => t.projectId === projectId);
    }
    return all;
  }

  /**
   * Interrompe e cancela forçadamente uma tarefa em execução no backend.
   * Envia sinal de abort e finaliza os processos filhos dos plugins locais.
   */
  public cancelTask(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task) return false;

    if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
      return false; // Já finalizado
    }

    console.log(`[TaskManager] ⛔ Interrompendo forçadamente a tarefa ${id} (${task.capability})...`);

    // 1. Aciona AbortController
    const controller = this.abortControllers.get(id);
    if (controller) {
      try {
        controller.abort();
      } catch (err) {
        console.warn(`[TaskManager] Erro ao abortar controller da tarefa ${id}:`, err);
      }
    }

    // 2. Finaliza processos filhos ativos dos plugins locais.
    const procs = this.activeProcesses.get(id);
    if (procs && procs.size > 0) {
      for (const proc of procs) {
        if (proc && proc.pid) {
          try {
            console.log(`[TaskManager] Matando processo filho PID ${proc.pid} da tarefa ${id}...`);
            if (process.platform === 'win32') {
              execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
            } else {
              proc.kill('SIGKILL');
            }
          } catch {
            try {
              proc.kill?.('SIGKILL');
            } catch {}
          }
        }
      }
    }

    // 3. Atualiza estado da tarefa para 'cancelled'
    task.status = 'cancelled';
    task.statusMessage = 'Processamento cancelado e interrompido pelo usuário';
    task.error = 'Cancelado pelo usuário';
    task.logs.push(`[${new Date().toLocaleTimeString()}] ⛔ Tarefa interrompida e cancelada forçadamente pelo usuário.`);
    task.completedAt = new Date().toISOString();

    // Limpa registros
    this.abortControllers.delete(id);
    this.activeProcesses.delete(id);

    return true;
  }

  /**
   * Mantém a tarefa na fila até as dependências terminarem. Falha ou cancelamento não impede
   * a execução: o plugin usa os recursos disponíveis.
   */
  private async waitForDependencies(task: AsyncTask): Promise<void> {
    const dependencies = (task.dependsOnTaskIds ?? [])
      .map((depId) => this.tasks.get(depId))
      .filter((dep): dep is AsyncTask => Boolean(dep));

    const isActive = (dep: AsyncTask) => dep.status === 'pending' || dep.status === 'processing';

    while (task.status !== 'cancelled' && dependencies.some(isActive)) {
      const waitingFor = dependencies
        .filter(isActive)
        .map((dep) => DEPENDENCY_LABELS[dep.capability] ?? dep.capability);
      task.statusMessage = `Aguardando ${waitingFor.join(' e ')} terminar...`;
      await new Promise((r) => setTimeout(r, DEPENDENCY_POLL_MS));
    }

    if (task.status === 'cancelled') return;

    for (const dep of dependencies) {
      if (dep.status !== 'completed') {
        task.logs.push(
          `[${new Date().toLocaleTimeString()}] AVISO: a etapa ${DEPENDENCY_LABELS[dep.capability] ?? dep.capability} (${dep.id}) terminou como '${dep.status}'. Continuando com os recursos disponíveis.`
        );
      }
    }

  }

  private async runTask(id: string, options: Record<string, any>): Promise<void> {
    const task = this.tasks.get(id);
    if (!task) return;

    await this.waitForDependencies(task);

    if (task.status === 'cancelled') return;

    task.status = 'processing';
    task.startedAt = new Date().toISOString();
    task.progressPercent = 5;
    task.statusMessage = 'Iniciando execução do plugin...';

    const abortController = this.abortControllers.get(id);
    const signal = abortController?.signal;

    try {
      // Coleta assets de entrada
      let inputAssets = task.inputAssetIds
        .map((aid) => assetService.getAsset(aid))
        .filter(Boolean) as any[];

      // Se nenhum vídeo foi explicitamente incluído, busca o vídeo cadastrado no projeto
      const hasVideo = inputAssets.some((a) => a.type === 'video');
      if (!hasVideo) {
        const projectAssets = assetService.listAssets(task.projectId);
        const videoAsset = projectAssets.find((a) => a.type === 'video');
        if (videoAsset) {
          inputAssets.push(videoAsset);
        }
      }

      // Para geração de roteiro AD, inclui automaticamente legenda do projeto se não veio nos inputs.
      // Se houver tarefa de transcrição de legenda em andamento para o mesmo projeto, aguarda sua conclusão
      // para reaproveitar as falas geradas e evitar múltiplos processos Whisper concorrentes.
      if (
        task.capability === 'audio_description.generate_script' &&
        !inputAssets.some((a) => a.type === 'subtitle' || a.type === 'caption_with_intention')
      ) {
        let projectAssets = assetService.listAssets(task.projectId);
        let subAsset =
          projectAssets.find((a) => a.type === 'subtitle') ??
          projectAssets.find((a) => a.type === 'caption_with_intention');

        if (!subAsset) {
          const siblingTasks = Array.from(this.tasks.values()).filter(
            (t) =>
              t.id !== id &&
              t.projectId === task.projectId &&
              (t.status === 'pending' || t.status === 'processing') &&
              (t.capability === 'subtitle.generate_cc' || t.capability === 'subtitle.generate')
          );
          const activeSubTask =
            siblingTasks.find((t) => t.capability === 'subtitle.generate_cc') ?? siblingTasks[0];

          if (activeSubTask) {
            task.statusMessage = 'Aguardando transcrição de legendas do projeto para localizar as falas...';
            task.logs.push(
              `[${new Date().toLocaleTimeString()}] Aguardando conclusão da tarefa de legenda (${activeSubTask.id}) para aproveitar as falas...`
            );
            while (
              (task.status as string) !== 'cancelled' &&
              !signal?.aborted &&
              (activeSubTask.status === 'pending' || activeSubTask.status === 'processing')
            ) {
              await new Promise((r) => setTimeout(r, 20));
            }
            if ((task.status as string) === 'cancelled' || signal?.aborted) return;

            projectAssets = assetService.listAssets(task.projectId);
            subAsset =
              projectAssets.find((a) => a.type === 'subtitle') ??
              projectAssets.find((a) => a.type === 'caption_with_intention');
          }
        }

        if (subAsset) {
          inputAssets.push(subAsset);
        }
      }

      const project = projectService.getProject(task.projectId);
      const projectTitle = project ? project.metadata.title : task.projectId;

      const specDetails: string[] = [];
      if (options.model) specDetails.push(`Modelo: ${options.model}`);
      if (options.modelSize) specDetails.push(`Especificação: ${options.modelSize}`);
      const specMsg = specDetails.length > 0 ? ` [${specDetails.join(', ')}]` : '';
      const startLog = `[${new Date().toLocaleTimeString()}] Iniciando execução da capacidade '${task.capability}' no plugin '${task.pluginId}' para o projeto '${projectTitle}' (${task.projectId})${specMsg}...`;
      task.logs.push(startLog);
      console.log(`[TaskManager] 🚀 Tarefa ${id} [Projeto: "${projectTitle}" (${task.projectId})]: ${task.capability} via '${task.pluginId}'${specMsg}`);

      // Callback de progresso enviado pelo plugin
      const onProgress = (percent: number, message: string) => {
        if (task.status === 'cancelled') return;
        task.progressPercent = Math.min(99, Math.max(1, percent));
        task.statusMessage = message;
        const pLog = `[${new Date().toLocaleTimeString()}] (${percent}%) ${message}`;
        task.logs.push(pLog);
        console.log(`[TaskManager] ⏳ Tarefa ${id} [${percent}%]: ${message}`);
      };

      const executionOptions = {
        ...options,
        projectId: task.projectId,
        projectName: projectTitle,
        signal,
        taskId: id,
        onPartialUpdate: (update: WhisperPartialUpdate | AdPartialUpdate) => {
          if (task.status === 'cancelled') return;
          if (isAdPartialUpdate(update)) applyAdPartialCue(task, update);
          else applyWhisperPartialUpdate(task, update);
        },
        onRegisterChildProcess: (child: any) => {
          if (child && child.pid) {
            const set = this.activeProcesses.get(id) || new Set();
            set.add(child);
            this.activeProcesses.set(id, set);
          }
        },
      };

      const { pluginId, result } = await pluginManager.executeCapability(
        task.capability,
        inputAssets,
        executionOptions,
        task.pluginId !== 'auto' ? task.pluginId : undefined,
        onProgress
      );

      if (task.status === 'cancelled') {
        return; // Ignora se foi cancelado durante o await
      }

      task.pluginId = pluginId;

      if (!result.success) {
        throw new Error(result.error || 'Falha na execução da capacidade do plugin.');
      }

      // Persiste assets produzidos, atualizando o existente quando a síntese modifica um roteiro AD.
      const createdAssetIds: string[] = [];
      for (const item of result.producedAssets) {
        const existingAsset = item.id ? assetService.getAsset(item.id) : undefined;
        let savedAsset = existingAsset
          ? assetService.updateAssetData(
              existingAsset.id,
              item.title,
              item.data,
              { type: 'plugin', id: pluginId },
              item.metadata
            )
          : undefined;

        if (!savedAsset) {
          savedAsset = assetService.createAsset(
            task.projectId,
            item.type,
            item.title,
            item.data,
            { type: 'plugin', id: pluginId },
            item.parentAssetIds || task.inputAssetIds,
            item.metadata
          );
        }

        projectService.addAssetToProject(task.projectId, savedAsset.id);
        createdAssetIds.push(savedAsset.id);
      }

      const elapsedSec = ((Date.now() - new Date(task.startedAt!).getTime()) / 1000).toFixed(1);
      task.status = 'completed';
      task.progressPercent = 100;
      task.statusMessage = 'Processamento concluído com sucesso';
      task.producedAssetIds = createdAssetIds;
      task.completedAt = new Date().toISOString();
      if (result.logs) task.logs.push(...result.logs);
      console.log(`[TaskManager] ✅ Tarefa ${id} (${task.capability} / ${pluginId}) CONCLUÍDA com sucesso em ${elapsedSec}s! Produzidos ${createdAssetIds.length} asset(s).`);
    } catch (err: any) {
      if (task.status === 'cancelled') {
        console.log(`[TaskManager] ⛔ Tarefa ${id} foi cancelada pelo usuário.`);
        return;
      }
      console.error(`[TaskManager] ❌ Erro na tarefa ${id}:`, err);
      task.status = 'failed';
      task.error = err.message || 'Erro inesperado no processamento da tarefa.';
      task.statusMessage = `Falha: ${task.error}`;
      task.logs.push(`[${new Date().toLocaleTimeString()}] ERRO: ${task.error}`);
      task.completedAt = new Date().toISOString();
    } finally {
      this.abortControllers.delete(id);
      this.activeProcesses.delete(id);
    }
  }
}

export const taskManager = new TaskManager();
