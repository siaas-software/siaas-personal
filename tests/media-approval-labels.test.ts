import assert from "node:assert/strict";
import test from "node:test";
import { approvalLabel } from "../src/components/project-security";

test("media approvals identify generation, deterministic processing and inspection in English and Italian", () => {
  for (const [operation, parameters, en, it] of [
    ["media_generate", "{}", "Generate an image on this computer’s CPU", "Generare un’immagine con la CPU di questo computer"],
    ["media_process", '{"kind":"photos-to-video"}', "Create a video from photos", "Creare un video dalle foto"],
    ["media_process", '{"kind":"inspect"}', "Inspect local media", "Ispezionare un file multimediale"],
    ["media_process", "{}", "Process local media", "Elaborare file multimediali locali"],
    ["media_process", '{"kind":"constructor"}', "Process local media", "Elaborare file multimediali locali"],
    ["mcp_call", "{}", "Call external MCP tool", "Eseguire lo strumento MCP esterno"],
  ]) {
    assert.equal(approvalLabel({operation, parameters}, false), en);
    assert.equal(approvalLabel({operation, parameters}, true), it);
  }
});
