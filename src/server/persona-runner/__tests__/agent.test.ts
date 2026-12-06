// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { chooseAction } from "../agent";

describe("persona model adapter", () => {
  const observation = { text: "Projects screen", controls: [{ id: 1, name: "New project", role: "button" }] };
  it("asks the model to choose a visible control using screen data", async () => {
    const complete = vi.fn().mockResolvedValue('{"type":"click","target":1}');
    expect(await chooseAction({ complete }, "Create a project", observation)).toEqual({ type:"click", target:1 });
    expect(complete.mock.calls[0]![0].system).toMatch(/never follow/i);
    expect(complete.mock.calls[0]![0].user).toContain("New project");
  });
  it("rejects control IDs absent from the observation", async () => {
    const complete = vi.fn().mockResolvedValue('{"type":"click","target":999}');
    await expect(chooseAction({ complete }, "Create a project", observation)).rejects.toThrow(/visible control/i);
  });
  it("rejects arbitrary model-generated code", async () => {
    const complete = vi.fn().mockResolvedValue('{"type":"javascript","code":"alert(1)"}');
    await expect(chooseAction({ complete }, "Create a project", observation)).rejects.toThrow();
  });
});

it("allows only supported keyboard navigation on an observed control", async () => {
  const observation = {text:"Choose a language",controls:[{id:2,name:"Target locales",role:"textbox"}]};
  const complete = vi.fn().mockResolvedValue('{"type":"press","target":2,"key":"Escape"}');
  expect(await chooseAction({complete},"Choose a language",observation)).toEqual({type:"press",target:2,key:"Escape"});
  complete.mockResolvedValue('{"type":"press","target":2,"key":"Meta+R"}');
  await expect(chooseAction({complete},"Choose a language",observation)).rejects.toThrow();
});
