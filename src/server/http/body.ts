// Reads a request body without ever holding more than `max` bytes: a declared length over the limit is refused up
// front, and a body that lies about (or omits) its length is cut off as soon as it passes the limit.
export class BodyTooLarge extends Error {}

export async function readLimitedText(request: Request, max: number): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw new BodyTooLarge();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLarge();
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}

export async function readLimitedJson(request: Request, max: number): Promise<unknown> {
  const text = await readLimitedText(request, max);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
