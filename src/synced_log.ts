import { readJson, writeJson } from "./storage.ts";
import type { OnelapActivity } from "./onelap.ts";

export type SyncedActivityLog = {
  onelapId: string;
  onelapFileKey?: string;
  name?: string;
  startTime?: string;
  sportType?: string;
  stravaActivityId?: number;
  stravaUploadId?: number;
  syncedAt: number;
};

const LOG_PATH = "./data/synced_activities.json";
const MAX_LOGS = 200;

export async function appendSyncedActivity(
  activity: OnelapActivity,
  upload: { id?: number; activity_id?: number }
): Promise<void> {
  const current = await readJson<SyncedActivityLog[]>(LOG_PATH, []);
  const entry: SyncedActivityLog = {
    onelapId: activity.id,
    onelapFileKey: activity.fileKey,
    name: activity.name,
    startTime: activity.startTime,
    sportType: activity.sportType,
    stravaActivityId: upload.activity_id,
    stravaUploadId: upload.id,
    syncedAt: Date.now()
  };
  current.unshift(entry);
  const trimmed = current.slice(0, MAX_LOGS);
  await writeJson(LOG_PATH, trimmed);
}

export async function listSyncedActivities(limit = 20): Promise<SyncedActivityLog[]> {
  const current = await readJson<SyncedActivityLog[]>(LOG_PATH, []);
  return current.slice(0, Math.max(1, Math.min(limit, MAX_LOGS)));
}
