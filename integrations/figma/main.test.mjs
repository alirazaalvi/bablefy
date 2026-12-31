import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

function harness() {
  const events = {};
  const output = [];
  const text = {
    type: "TEXT",
    id: "1:2",
    characters: "Save",
    fontName: { family: "Inter", style: "Regular" },
    getStyledTextSegments: () => [{}],
  };
  const skipped = { ...text, id: "1:3", characters: "Cancel", locked: true };
  const figma = {
    currentPage: { selection: [{ id: "1:1", children: [text, skipped] }, text] },
    ui: { postMessage: (message) => output.push(JSON.parse(JSON.stringify(message))) },
    showUI() {},
    on: (name, handler) => {
      events[name] = handler;
    },
    async loadFontAsync() {},
    commitUndo() {},
  };
  runInNewContext(readFileSync(new URL("./main.js", import.meta.url), "utf8"), {
    figma,
    __html__: "",
  });
  return { text, skipped, figma, events, output, send: figma.ui.onmessage };
}

test("exports each selected layer once and applies only eligible translated strings", async () => {
  const { text, skipped, output, send } = harness();
  await send({ type: "export" });
  const dictionary = JSON.parse(output.at(-1).json);
  assert.deepEqual(Object.values(dictionary), ["Save", "Cancel"]);
  const [first, second] = Object.keys(dictionary);
  const raw = JSON.stringify({ [first]: "Guardar", [second]: "Cancelar" });
  await send({ type: "preview", raw, request: 1 });
  assert.deepEqual(output.at(-1), { type: "preview", request: 1, changes: 1, skipped: 1 });
  await send({ type: "apply", request: 1 });
  assert.equal(text.characters, "Guardar");
  assert.equal(skipped.characters, "Cancel");
});

test("rejects stale approvals and invalid dictionaries without changing layers", async () => {
  const { text, output, events, send } = harness();
  await send({ type: "export" });
  const [key] = Object.keys(JSON.parse(output.at(-1).json));
  await send({ type: "preview", raw: JSON.stringify({ [key]: "Guardar" }), request: 1 });
  events.selectionchange();
  await send({ type: "apply", request: 1 });
  assert.equal(output.at(-1).type, "error");
  await send({ type: "preview", raw: '{"__proto__":"invalid"}', request: 2 });
  assert.equal(output.at(-1).type, "error");
  assert.equal(text.characters, "Save");
});
