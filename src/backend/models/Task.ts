/**
 * Backend Task Model for Async Processing
 */

export type TaskStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface PartialSubtitleSegment {
  id: string;
  begin: number;
  end: number;
  text: string;
}

export type PartialSubtitleUpdate =
  | { version: number; type: 'segment'; segment: PartialSubtitleSegment }
  | { version: number; type: 'invalidate'; begin: number; end: number };

export interface PartialSubtitleOutput {
  version: number;
  processedUntilSeconds: number;
  segments: PartialSubtitleSegment[];
  updates: PartialSubtitleUpdate[];
  updatedAt: string;
}

export interface PartialAdCue {
  id: string;
  begin: number;
  end: number;
  text: string;
}

/** Descrições que o roteiro de AD já produziu, publicadas antes da tarefa terminar. */
export interface PartialAdOutput {
  version: number;
  cues: PartialAdCue[];
  updatedAt: string;
}

export interface AsyncTask {
  id: string;
  projectId: string;
  capability: string;
  pluginId: string;
  status: TaskStatus;
  progressPercent: number;
  statusMessage: string;
  inputAssetIds: string[];
  producedAssetIds: string[];
  partialSubtitleOutput?: PartialSubtitleOutput;
  partialAdOutput?: PartialAdOutput;
  /** Tarefas do mesmo projeto que precisam terminar antes desta começar. */
  dependsOnTaskIds?: string[];
  logs: string[];
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}
