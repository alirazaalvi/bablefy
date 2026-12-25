// Local, process-scoped R2 stand-in. Only preloaded by e2e/serve.mjs.
const files = new Map();
globalThis.__env__ = {
  ...globalThis.__env__,
  SCREENSHOTS: {
    head: async (key) => (files.has(key) ? {} : null),
    put: async (key, bytes, { httpMetadata }) => files.set(key, { bytes, httpMetadata }),
    get: async (key) => {
      const file = files.get(key);
      return file ? { body: new Response(file.bytes).body, httpMetadata: file.httpMetadata } : null;
    },
    delete: async (keys) => {
      for (const key of [keys].flat()) files.delete(key);
    },
  },
};
