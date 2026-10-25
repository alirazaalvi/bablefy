// @vitest-environment node
import { describe, expect, it } from "vitest";
import { outputProblems } from "../safety";

describe("outputProblems", () => {
  it("accepts ordinary translations, including ones that keep URLs and emails from the source", () => {
    expect(
      outputProblems(
        "Visit https://x.com/a or mail a@b.co",
        "Visita https://x.com/a o escribe a a@b.co",
      ),
    ).toEqual([]);
    expect(outputProblems("Hello {name}", "Hola {name}")).toEqual([]);
  });
  it("flags chatter, invented links, secrets, profanity and runaway length", () => {
    expect(outputProblems("Save", "Here is the translation: Guardar")).toHaveLength(1);
    expect(outputProblems("Save", "Guardar https://evil.example/x")[0]).toContain(
      "https://evil.example/x",
    );
    expect(outputProblems("Save", "Guardar a@evil.example")[0]).toContain("a@evil.example");
    expect(outputProblems("Save", "Guardar sk-abcdefghijklmnopqrstuv")[0]).toContain("secret");
    expect(outputProblems("Save", "Guardar, shit")[0]).toContain("profanity");
    expect(outputProblems("Hi", "x".repeat(400))[0]).toContain("longer");
  });
  it("does not flag chatter-like or profane text that the source itself contains", () => {
    expect(outputProblems("Translation: ready", "Traducción: listo")).toEqual([]);
    expect(outputProblems("Holy shit", "Santa mierda shit")).toEqual([]);
  });
});
