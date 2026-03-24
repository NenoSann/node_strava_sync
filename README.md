# Onelap -> Strava Sync

A small local service that syncs Onelap activities to Strava.

## Run

```bash
# start web UI
 deno task dev
```

Open http://localhost:8787 to configure accounts and sync.

## Build (single executable)

```bash
deno compile --allow-net --allow-read --allow-write --include=public --output=onelap-strava-sync src/server.ts
```

The service stores config and state under ./data.
