import { readJson, writeJson } from "./storage.ts";

export type OnelapCredentials = {
  username: string;
  password: string;
  signSecret: string;
  activityTypeOverride?: string;
};

export type StravaConfig = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type ScheduleConfig = {
  enabled: boolean;
  intervalMinutes: number;
};

export type SyncConfig = {
  maxPerRun: number;
  startAfter: string;
};

export type AppConfig = {
  onelap: OnelapCredentials;
  strava: StravaConfig;
  schedule: ScheduleConfig;
  sync: SyncConfig;
};

const CONFIG_PATH = "./data/config.json";

const EMPTY_CONFIG: AppConfig = {
  onelap: { username: "", password: "", signSecret: "", activityTypeOverride: "" },
  strava: { clientId: "", clientSecret: "", refreshToken: "" },
  schedule: { enabled: false, intervalMinutes: 30 },
  sync: { maxPerRun: 10, startAfter: "" }
};

export async function loadConfig(): Promise<AppConfig> {
  const raw = await readJson<AppConfig>(CONFIG_PATH, EMPTY_CONFIG);
  return {
    onelap: {
      username: raw.onelap?.username ?? "",
      password: raw.onelap?.password ?? "",
      signSecret: raw.onelap?.signSecret ?? "",
      activityTypeOverride: raw.onelap?.activityTypeOverride ?? ""
    },
    strava: {
      clientId: raw.strava?.clientId ?? "",
      clientSecret: raw.strava?.clientSecret ?? "",
      refreshToken: raw.strava?.refreshToken ?? ""
    },
    schedule: {
      enabled: raw.schedule?.enabled ?? false,
      intervalMinutes: Number(raw.schedule?.intervalMinutes ?? 30)
    },
    sync: {
      maxPerRun: Number(raw.sync?.maxPerRun ?? 10),
      startAfter: raw.sync?.startAfter ?? ""
    }
  };
}

export async function saveConfig(config: AppConfig): Promise<void> {
  await writeJson(CONFIG_PATH, config);
}

export function isConfigComplete(config: AppConfig): boolean {
  return Boolean(
    config.onelap.username &&
      config.onelap.password &&
      config.strava.clientId &&
      config.strava.clientSecret &&
      config.strava.refreshToken
  );
}
