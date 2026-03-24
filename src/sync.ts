import { loadConfig, saveConfig, isConfigComplete } from "./config.ts";
import { loadState, saveState } from "./state.ts";
import { downloadFit, listActivities, login } from "./onelap.ts";
import { pollUploadStatus, refreshAccessToken, uploadFitFile } from "./strava.ts";
import { appendSyncedActivity } from "./synced_log.ts";

const FIT_DIR = "./data/fit";

function normalizeOverride(value: string | undefined): "run" | "ride" | "workout" | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "run" || normalized === "ride" || normalized === "workout") return normalized;
  return null;
}

function mapActivityType(
  sportType: string | undefined,
  override: string | undefined
): "run" | "ride" | "workout" {
  const forced = normalizeOverride(override);
  if (forced) return forced;
  if (sportType === "cycling") return "ride";
  if (sportType === "running") return "run";
  return "workout";
}

function parseStartTime(startTime: string | undefined): number | null {
  if (!startTime) return null;
  const trimmed = startTime.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    if (numeric > 1e12) return Math.floor(numeric);
    if (numeric > 1e9) return Math.floor(numeric * 1000);
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseStartAfter(value: string | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function runSync(options?: { activityId?: string }): Promise<void> {
  const config = await loadConfig();
  if (!isConfigComplete(config)) {
    throw new Error("Config incomplete. Visit http://localhost:8787 to set Onelap + Strava credentials.");
  }

  const token = await refreshAccessToken(config.strava);
  if (token.refresh_token && token.refresh_token !== config.strava.refreshToken) {
    config.strava.refreshToken = token.refresh_token;
    await saveConfig(config);
  }

  const session = await login(config.onelap.username, config.onelap.password, config.onelap.signSecret);
  const activities = await listActivities(session);

  const state = await loadState();
  const existing = new Set(state.syncedIds);
  const uniqueActivities: typeof activities = [];
  const seen = new Set<string>();
  for (const activity of activities) {
    if (seen.has(activity.id)) continue;
    seen.add(activity.id);
    uniqueActivities.push(activity);
  }

  let newActivities = uniqueActivities.filter((activity) => !existing.has(activity.id));
  if (options?.activityId) {
    newActivities = newActivities.filter((activity) => activity.id === options.activityId);
  }

  const startAfter = parseStartAfter(config.sync?.startAfter);
  if (startAfter) {
    newActivities = newActivities.filter((activity) => {
      const ts = parseStartTime(activity.startTime);
      if (!ts) return true;
      return ts >= startAfter;
    });
  }

  const maxPerRun = Number(config.sync?.maxPerRun ?? 0);
  if (Number.isFinite(maxPerRun) && maxPerRun > 0) {
    newActivities = newActivities.slice(0, maxPerRun);
  }

  if (newActivities.length === 0) {
    console.log("No matching activities to sync.");
    return;
  }

  await Deno.mkdir(FIT_DIR, { recursive: true });

  for (const activity of newActivities) {
    console.log(`Syncing Onelap activity ${activity.id}...`);

    const fitBytes = await downloadFit(session, activity);
    const fitPath = `${FIT_DIR}/${activity.id}.fit`;
    await Deno.writeFile(fitPath, fitBytes);

    const upload = await uploadFitFile({
      accessToken: token.access_token,
      filePath: fitPath,
      dataType: "fit",
      name: activity.name ?? "Onelap Activity",
      externalId: activity.id,
      activityType: mapActivityType(activity.sportType, config.onelap.activityTypeOverride)
    });

    let status = upload;
    const started = Date.now();
    while (!status.activity_id && !status.error) {
      if (Date.now() - started > 60_000) {
        throw new Error(`Upload ${upload.id} timed out: ${status.status ?? "unknown"}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
      status = await pollUploadStatus(token.access_token, upload.id);
    }

    if (status.error) {
      throw new Error(`Upload ${upload.id} error: ${status.error}`);
    }

    state.syncedIds.push(activity.id);
    await saveState(state);
    await appendSyncedActivity(activity, status);

    console.log(`Synced ${activity.id} -> Strava activity ${status.activity_id}`);
  }
}

export async function runSyncOne(activityId: string): Promise<void> {
  await runSync({ activityId });
}

if (import.meta.main) {
  await runSync();
}
