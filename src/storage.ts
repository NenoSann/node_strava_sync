export async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await Deno.readTextFile(path);
    return JSON.parse(raw) as T;
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) {
      return fallback;
    }
    throw err;
  }
}

export async function writeJson(path: string, data: unknown): Promise<void> {
  const dir = path.split("/").slice(0, -1).join("/") || ".";
  await Deno.mkdir(dir, { recursive: true });
  const raw = JSON.stringify(data, null, 2);
  await Deno.writeTextFile(path, raw);
}
