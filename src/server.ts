import { loadConfig, saveConfig } from "./config.ts";
import { downloadFit, listActivities, login } from "./onelap.ts";
import { runSync, runSyncOne } from "./sync.ts";
import { listSyncedActivities } from "./synced_log.ts";
import { loadState, saveState } from "./state.ts";

const PORT = 8787;
const STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
const STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token";
const STRAVA_REDIRECT_URI = `http://localhost:${PORT}/strava/callback`;
const INDEX_PATH = "./public/index.html";
const STATUS_PATH = "./data/status.json";

let scheduleTimer: number | null = null;
let syncInProgress = false;
let lastSyncAt: number | null = null;
let lastSyncError: string | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function serveIndex(): Promise<Response> {
  try {
    const html = await Deno.readTextFile(INDEX_PATH);
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch (err) {
    return new Response(`Failed to load ${INDEX_PATH}: ${err}`, { status: 500 });
  }
}

function getStatus() {
  return {
    syncInProgress,
    lastSyncAt,
    lastSyncError
  };
}

async function withSyncLock(task: () => Promise<void>): Promise<void> {
  if (syncInProgress) {
    throw new Error("Sync already running.");
  }
  syncInProgress = true;
  lastSyncError = null;
  try {
    await task();
    lastSyncAt = Date.now();
  } catch (err) {
    lastSyncError = String(err);
    throw err;
  } finally {
    syncInProgress = false;
  }
}

function clearSchedule() {
  if (scheduleTimer !== null) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
}

async function applySchedule(config?: Awaited<ReturnType<typeof loadConfig>>) {
  const resolvedConfig = config ?? (await loadConfig());
  clearSchedule();
  if (!resolvedConfig.schedule?.enabled) {
    return;
  }
  const minutes = Number(resolvedConfig.schedule.intervalMinutes || 30);
  const interval = Math.max(1, Math.floor(minutes)) * 60_000;
  scheduleTimer = setInterval(() => {
    void (async () => {
      try {
        await withSyncLock(async () => {
          await runSync();
        });
        await Deno.writeTextFile(STATUS_PATH, JSON.stringify(getStatus(), null, 2));
      } catch (err) {
        console.error("Scheduled sync failed:", err);
        await Deno.writeTextFile(STATUS_PATH, JSON.stringify(getStatus(), null, 2));
      }
    })();
  }, interval);
}

Deno.serve({ port: PORT }, async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET" && url.pathname === "/") {
    return await serveIndex();
  }

  if (req.method === "GET" && url.pathname === "/config") {
    const config = await loadConfig();
    return jsonResponse(config);
  }

  if (req.method === "GET" && url.pathname === "/status") {
    const config = await loadConfig();
    return jsonResponse({
      schedule: config.schedule,
      status: getStatus()
    });
  }

  if (req.method === "GET" && url.pathname === "/synced") {
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) : 20;
    const list = await listSyncedActivities(Number.isFinite(limit) ? limit : 20);
    return jsonResponse({ items: list });
  }

  if (req.method === "POST" && url.pathname === "/config") {
    const body = await req.json();
    const current = await loadConfig();
    const merged = {
      ...current,
      ...body,
      onelap: { ...current.onelap, ...(body?.onelap ?? {}) },
      strava: { ...current.strava, ...(body?.strava ?? {}) },
      schedule: { ...current.schedule, ...(body?.schedule ?? {}) },
      sync: { ...current.sync, ...(body?.sync ?? {}) }
    };
    await saveConfig(merged);
    await applySchedule(merged);
    return jsonResponse({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/config/onelap") {
    const body = await req.json();
    const config = await loadConfig();
    if (body?.onelap) {
      config.onelap = body.onelap;
      await saveConfig(config);
    }
    return jsonResponse({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/schedule") {
    const body = await req.json();
    const config = await loadConfig();
    if (body?.schedule) {
      config.schedule.enabled = Boolean(body.schedule.enabled);
      config.schedule.intervalMinutes = Number(body.schedule.intervalMinutes ?? config.schedule.intervalMinutes);
      await saveConfig(config);
      await applySchedule(config);
    }
    return jsonResponse({ ok: true, schedule: config.schedule });
  }

  if (req.method === "POST" && url.pathname === "/baseline") {
    try {
      const body = await req.json();
      const onelap = body?.onelap ?? body;
      const username = onelap?.username ?? "";
      const password = onelap?.password ?? "";
      const signSecret = onelap?.signSecret ?? "";

      if (!username || !password) {
        return new Response("Missing username or password", { status: 400 });
      }

      const session = await login(username, password, signSecret);
      const activities = await listActivities(session);
      const ids = activities.map((activity) => activity.id);

      const state = await loadState();
      state.syncedIds = Array.from(new Set(ids));
      state.baselineAt = Date.now();
      await saveState(state);

      return jsonResponse({ ok: true, count: state.syncedIds.length });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  }

  if (req.method === "POST" && url.pathname === "/onelap-test") {
    try {
      const body = await req.json();
      const onelap = body?.onelap ?? body;
      const username = onelap?.username ?? "";
      const password = onelap?.password ?? "";
      const signSecret = onelap?.signSecret ?? "";

      if (!username || !password) {
        return new Response("Missing username or password", { status: 400 });
      }

      const session = await login(username, password, signSecret);
      const activities = await listActivities(session);
      const sample = activities[0]
        ? {
            id: activities[0].id,
            fileKey: activities[0].fileKey ?? null,
            sportType: activities[0].sportType,
            startTime: activities[0].startTime
          }
        : null;
      return jsonResponse({ ok: true, count: activities.length, sample });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  }

  if (req.method === "POST" && url.pathname === "/onelap-download-test") {
    try {
      const body = await req.json();
      const onelap = body?.onelap ?? body;
      const username = onelap?.username ?? "";
      const password = onelap?.password ?? "";
      const signSecret = onelap?.signSecret ?? "";
      const activityId = body?.activityId ?? "";

      if (!username || !password) {
        return new Response("Missing username or password", { status: 400 });
      }

      const session = await login(username, password, signSecret);
      const activities = await listActivities(session);
      const target = activityId
        ? activities.find((activity) => activity.id === activityId)
        : activities[0];

      if (!target) {
        return new Response("Activity not found", { status: 404 });
      }

      const fitBytes = await downloadFit(session, target);
      const dir = "./data/fit_test";
      await Deno.mkdir(dir, { recursive: true });
      const safeName = (target.fileKey ?? `${target.id}.fit`).replaceAll("/", "_").replaceAll("\\\\", "_");
      const filePath = `${dir}/${safeName}`;
      await Deno.writeFile(filePath, fitBytes);

      return jsonResponse({
        ok: true,
        id: target.id,
        file: filePath,
        bytes: fitBytes.length
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  }

  if (req.method === "GET" && url.pathname === "/strava-auth") {
    const config = await loadConfig();
    const clientId = config.strava?.clientId ?? "";
    const clientSecret = config.strava?.clientSecret ?? "";
    if (!clientId || !clientSecret) {
      return new Response("Missing Strava client_id/client_secret. Save config first.", { status: 400 });
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: STRAVA_REDIRECT_URI,
      response_type: "code",
      scope: "activity:write,activity:read_all",
      approval_prompt: "auto"
    });

    return Response.redirect(`${STRAVA_AUTHORIZE_URL}?${params.toString()}`, 302);
  }

  if (req.method === "GET" && url.pathname === "/strava/callback") {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    if (error) {
      return new Response(`Strava authorization failed: ${error}`, { status: 400 });
    }
    if (!code) {
      return new Response("Missing code from Strava authorization.", { status: 400 });
    }

    const config = await loadConfig();
    const clientId = config.strava?.clientId ?? "";
    const clientSecret = config.strava?.clientSecret ?? "";
    if (!clientId || !clientSecret) {
      return new Response("Missing Strava client_id/client_secret. Save config first.", { status: 400 });
    }

    const tokenResp = await fetch(STRAVA_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code"
      })
    });

    if (!tokenResp.ok) {
      const text = await tokenResp.text();
      return new Response(`Strava token exchange failed: ${tokenResp.status} ${text}`, { status: 500 });
    }

    const tokenData = await tokenResp.json();
    const refreshToken = tokenData?.refresh_token ?? "";
    if (!refreshToken) {
      return new Response("Strava token exchange succeeded but refresh_token missing.", { status: 500 });
    }

    config.strava.refreshToken = refreshToken;
    await saveConfig(config);

    const body = [
      "<!doctype html>",
      "<html lang=\"zh\">",
      "<head><meta charset=\"utf-8\"><title>Strava 授权成功</title></head>",
      "<body>",
      "<h1>Strava 授权成功</h1>",
      "<p>Refresh Token 已写入 <code>./data/config.json</code>。</p>",
      `<pre>${JSON.stringify({ refresh_token: refreshToken, expires_at: tokenData?.expires_at }, null, 2)}</pre>`,
      "<p>现在可以回到主页面进行同步。</p>",
      "</body></html>"
    ].join("");

    return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (req.method === "POST" && url.pathname === "/sync") {
    try {
      await withSyncLock(async () => {
        await runSync();
      });
      return new Response("同步完成\n");
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  }

  if (req.method === "POST" && url.pathname === "/sync-one") {
    try {
      const body = await req.json();
      const activityId = body?.activityId ?? "";
      if (!activityId) {
        return new Response("Missing activityId", { status: 400 });
      }
      await withSyncLock(async () => {
        await runSyncOne(activityId);
      });
      return new Response("单个活动同步完成\n");
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  }

  return new Response("Not Found", { status: 404 });
});

await applySchedule();
console.log(`Server running on http://localhost:${PORT}`);
