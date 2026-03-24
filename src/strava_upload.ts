import { loadConfig, isConfigComplete } from "./config.ts";
import { pollUploadStatus, refreshAccessToken, uploadFitFile } from "./strava.ts";

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const match = Deno.args.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

const filePath = getArg("file");
if (!filePath) {
  console.error("Usage: deno task strava-upload --file=./path/to/file.fit");
  Deno.exit(1);
}

const config = await loadConfig();
if (!isConfigComplete(config)) {
  console.error("Config incomplete. Visit http://localhost:8787 to set Strava credentials.");
  Deno.exit(1);
}

const token = await refreshAccessToken(config.strava);
const upload = await uploadFitFile({
  accessToken: token.access_token,
  filePath,
  dataType: "fit",
  name: "Manual Upload"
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

console.log(`Uploaded -> Strava activity ${status.activity_id}`);
