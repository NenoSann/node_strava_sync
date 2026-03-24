import { readJson, writeJson } from "./storage.ts";

export type SyncState = {
  syncedIds: string[];
  baselineAt?: number;
};

const STATE_PATH = "./data/sync_state.json";

export async function loadState(): Promise<SyncState> {
  return await readJson<SyncState>(STATE_PATH, { syncedIds: [], baselineAt: undefined });
}

export async function saveState(state: SyncState): Promise<void> {
  await writeJson(STATE_PATH, state);
}
