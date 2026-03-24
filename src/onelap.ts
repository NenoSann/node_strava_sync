import { md5Hex } from "./md5.ts";

const SIGNIN_URL = "https://www.onelap.cn/api/login";
const ACTIVITY_URL = "https://u.onelap.cn/analysis/list";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";
const DEFAULT_SIGN_KEY = "fe9f8382418fcdeb136461cac6acae7b";

type OnelapLoginResponse = {
  data?: unknown;
  error?: string;
};

export type OnelapSession = {
  token: string;
  refreshToken: string;
  uid: string;
  cookie: string;
};

export type OnelapActivity = {
  id: string;
  startTime?: string;
  sportType: "running" | "cycling" | "other";
  name?: string;
  downloadUrl: string;
  fileKey?: string;
  raw: Record<string, unknown>;
};

function buildSignPayload(params: {
  account: string;
  nonce: string;
  passwordMd5: string;
  timestamp: string;
  signKey: string;
}): string {
  return `account=${params.account}&nonce=${params.nonce}&password=${params.passwordMd5}&timestamp=${params.timestamp}&key=${params.signKey}`;
}

function getCookie(session: OnelapSession): string {
  return `ouid=${session.uid}; XSRF-TOKEN=${session.token}; OTOKEN=${session.refreshToken}`;
}

function coerceString(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function detectSportType(raw: Record<string, unknown>): OnelapActivity["sportType"] {
  const candidates: unknown[] = [
    raw.sportType,
    raw.sport_type,
    raw.sportId,
    raw.sport,
    raw.type,
    raw.typeName,
    raw.type_name,
    raw.sportName,
    raw.sport_name
  ];

  for (const value of candidates) {
    if (typeof value === "string") {
      const lower = value.toLowerCase();
      if (lower.includes("cycle") || lower.includes("ride") || lower.includes("bike")) return "cycling";
      if (lower.includes("run")) return "running";
      if (value.includes("骑") || value.includes("自行车")) return "cycling";
      if (value.includes("跑")) return "running";
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        if (parsed === 2) return "cycling";
        if (parsed === 1) return "running";
      }
    } else if (typeof value === "number") {
      if (value === 2) return "cycling";
      if (value === 1) return "running";
    }
  }

  return "other";
}

function mapActivity(raw: Record<string, unknown>): OnelapActivity | null {
  const downloadUrl = coerceString(raw.durl) ?? "";
  if (!downloadUrl) return null;

  const id =
    coerceString(raw.fileKey) ??
    coerceString(raw.activityId) ??
    coerceString(raw.id) ??
    coerceString(raw.sid) ??
    "";

  if (!id) return null;

  const startTime =
    coerceString(raw.startTime) ??
    coerceString(raw.start_time) ??
    coerceString(raw.beginTime) ??
    coerceString(raw.start);

  const name = coerceString(raw.title) ?? coerceString(raw.name) ?? coerceString(raw.desc);
  const fileKey = coerceString(raw.fileKey);

  return {
    id,
    startTime,
    sportType: detectSportType(raw),
    name,
    downloadUrl,
    fileKey,
    raw
  };
}

export async function login(username: string, password: string, signSecret: string): Promise<OnelapSession> {
  const nonceRaw = crypto.randomUUID().replace(/-/g, "");
  const nonce = nonceRaw.slice(16); // align with dart sample (last 16 chars)
  const timestamp = String(Math.floor(Date.now() / 1000));
  const passwordMd5 = md5Hex(password);
  const signKey = signSecret || DEFAULT_SIGN_KEY;
  const signPayload = buildSignPayload({ account: username, nonce, passwordMd5, timestamp, signKey });
  const sign = md5Hex(signPayload);

  const resp = await fetch(SIGNIN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      nonce,
      timestamp,
      sign
    },
    body: JSON.stringify({
      account: username,
      password: passwordMd5
    })
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Onelap login failed: ${resp.status} ${text}`);
  }

  const payload = (await resp.json()) as OnelapLoginResponse;
  const data = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  if (!data || typeof data !== "object") {
    throw new Error(payload.error ?? "Onelap login returned no data.");
  }

  const token = coerceString((data as Record<string, unknown>).token);
  const refreshToken =
    coerceString((data as Record<string, unknown>).refresh_token) ??
    coerceString((data as Record<string, unknown>).refreshToken);
  const userinfo = (data as Record<string, unknown>).userinfo as Record<string, unknown> | undefined;
  const uid = coerceString(userinfo?.uid ?? (data as Record<string, unknown>).uid);

  if (!token || !refreshToken || !uid) {
    throw new Error("Onelap login missing token/refresh_token/uid. Check signSecret and credentials.");
  }

  const cookie = `ouid=${uid}; XSRF-TOKEN=${token}; OTOKEN=${refreshToken}`;
  return { token, refreshToken, uid, cookie };
}

export async function listActivities(session: OnelapSession): Promise<OnelapActivity[]> {
  const resp = await fetch(ACTIVITY_URL, {
    headers: {
      Cookie: getCookie(session),
      "User-Agent": USER_AGENT
    }
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Onelap list failed: ${resp.status} ${text}`);
  }

  const payload = (await resp.json()) as { data?: unknown };
  const data = Array.isArray(payload.data) ? payload.data : [];
  if (data.length === 0) {
    throw new Error("Onelap list returned no data.");
  }

  return data
    .map((item) => (typeof item === "object" && item ? mapActivity(item as Record<string, unknown>) : null))
    .filter((item): item is OnelapActivity => Boolean(item));
}

export async function downloadFit(session: OnelapSession, activity: OnelapActivity): Promise<Uint8Array> {
  const headers = {
    Cookie: getCookie(session),
    "User-Agent": USER_AGENT
  };

  const getResp = await fetch(activity.downloadUrl, { headers });
  if (getResp.ok) {
    const buffer = await getResp.arrayBuffer();
    return new Uint8Array(buffer);
  }

  const postResp = await fetch(activity.downloadUrl, { method: "POST", headers });
  if (!postResp.ok) {
    const text = await postResp.text();
    throw new Error(`Onelap download failed: ${postResp.status} ${text}`);
  }

  const buffer = await postResp.arrayBuffer();
  return new Uint8Array(buffer);
}
