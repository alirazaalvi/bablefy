function selectedText() {
  const found = new Map();
  const visited = new Set();
  const pending = [...figma.currentPage.selection];
  while (pending.length) {
    const node = pending.pop();
    if (node.removed || node.visible === false || visited.has(node.id)) continue;
    visited.add(node.id);
    if (node.type === "TEXT") {
      const key =
        "figma_" +
        Array.from(node.id, (character) =>
          character.charCodeAt(0).toString(16).padStart(4, "0"),
        ).join("");
      found.set(key, node);
    } else if ("children" in node) {
      pending.push(...node.children);
    }
  }
  return new Map([...found].sort(([first], [second]) => first.localeCompare(second)));
}

function validDictionary(raw) {
  if (typeof raw !== "string" || raw.length > 5_000_000)
    throw Error("Choose a JSON file under 5 MB.");
  const data = JSON.parse(raw);
  if (
    !data ||
    Array.isArray(data) ||
    typeof data !== "object" ||
    !Object.entries(data).every(
      ([key, value]) => /^figma_(?:[a-f0-9]{4})+$/.test(key) && typeof value === "string",
    )
  ) {
    throw Error("Use a flat Bablefy JSON dictionary with Figma keys.");
  }
  return new Map(Object.entries(data));
}

function translationPlan(raw) {
  const dictionary = validDictionary(raw);
  const changes = [];
  let skipped = 0;
  for (const [key, node] of selectedText()) {
    const translation = dictionary.get(key);
    if (translation === undefined || translation === "" || translation === node.characters)
      continue;
    if (
      node.locked ||
      node.hasMissingFont ||
      node.fontName === figma.mixed ||
      node.getStyledTextSegments(["fontName", "fontSize", "fills", "textStyleId"]).length > 1
    ) {
      skipped++;
      continue;
    }
    changes.push({ key, node, source: node.characters, font: node.fontName, translation });
  }
  return { changes, skipped };
}

figma.showUI(__html__, { width: 360, height: 330 });
let revision = 0;
let working = false;
let preview;
const send = (type, payload) => figma.ui.postMessage({ type, ...payload });

figma.on("selectionchange", () => {
  revision++;
  preview = undefined;
  send("selection", { count: selectedText().size });
});

figma.ui.onmessage = async (message) => {
  if (working) return;
  try {
    if (message.type === "ready") {
      send("selection", { count: selectedText().size });
    } else if (message.type === "export") {
      const entries = [...selectedText()].filter(([, node]) => node.characters.trim() !== "");
      if (!entries.length) throw Error("Select at least one layer with source text.");
      send("download", {
        json: JSON.stringify(
          Object.fromEntries(entries.map(([key, node]) => [key, node.characters])),
          null,
          2,
        ),
      });
    } else if (message.type === "preview") {
      preview = undefined;
      const { changes, skipped } = translationPlan(message.raw);
      preview = { changes, revision, request: message.request };
      send("preview", { changes: changes.length, skipped, request: message.request });
    } else if (message.type === "apply") {
      if (!preview || preview.revision !== revision || preview.request !== message.request)
        throw Error("Preview the current selection first.");
      working = true;
      const approved = preview;
      preview = undefined;
      let applied = 0;
      let failed = 0;
      for (const { node, font, source, translation } of approved.changes) {
        try {
          await figma.loadFontAsync(font);
          if (
            revision !== approved.revision ||
            node.removed ||
            node.locked ||
            node.characters !== source ||
            node.hasMissingFont ||
            node.fontName === figma.mixed ||
            node.fontName.family !== font.family ||
            node.fontName.style !== font.style ||
            node.getStyledTextSegments(["fontName", "fontSize", "fills", "textStyleId"]).length > 1
          ) {
            failed++;
            continue;
          }
          node.characters = translation;
          applied++;
        } catch {
          failed++;
        }
      }
      if (applied) figma.commitUndo();
      send("applied", { applied, failed });
    }
  } catch (error) {
    send("error", {
      message: error instanceof SyntaxError ? "The file is not valid JSON." : String(error.message),
    });
  } finally {
    working = false;
  }
};
