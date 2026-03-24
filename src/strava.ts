import { writeJson } from "./storage.ts";
import type { StravaConfig } from "./config.ts";

const TOKEN_URL = "https://www.strava.com/oauth/token";
const API_BASE = "https://www.strava.com/api/v3";

export type StravaTokenResponse = {
  token_type: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
};

export type StravaUploadResponse = {
  id: number;
  external_id?: string;
  error?: string;
  status?: string;
  activity_id?: number;
};

export async function refreshAccessToken(config: StravaConfig): Promise<StravaTokenResponse> {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
    refresh_token: config.refreshToken
  });

  const resp = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Strava token refresh failed: ${resp.status} ${text}`);
  }

  return (await resp.json()) as StravaTokenResponse;
}

export async function uploadFitFile(params: {
  accessToken: string;
  filePath: string;
  dataType?: "fit" | "gpx" | "tcx";
  name?: string;
  description?: string;
  externalId?: string;
  activityType?: "run" | "ride" | "walk" | "hike" | "swim" | "workout" | "other";
}): Promise<StravaUploadResponse> {
  const dataType = params.dataType ?? "fit";
  const bytes = await Deno.readFile(params.filePath);
  const file = new File([bytes], "activity.fit");

  const form = new FormData();
  form.set("file", file);
  form.set("data_type", dataType);

  if (params.name) form.set("name", params.name);
  if (params.description) form.set("description", params.description);
  if (params.externalId) form.set("external_id", params.externalId);
  if (params.activityType) form.set("activity_type", params.activityType);

  const resp = await fetch(`${API_BASE}/uploads`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`
    },
    body: form
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Strava upload failed: ${resp.status} ${text}`);
  }

  return (await resp.json()) as StravaUploadResponse;
}

export async function pollUploadStatus(accessToken: string, uploadId: number): Promise<StravaUploadResponse> {
  const resp = await fetch(`${API_BASE}/uploads/${uploadId}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Strava upload status failed: ${resp.status} ${text}`);
  }

  return (await resp.json()) as StravaUploadResponse;
}

export async function persistNewRefreshToken(token: StravaTokenResponse): Promise<void> {
  await writeJson("./data/strava_token.json", token);
}
