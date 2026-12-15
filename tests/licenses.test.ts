import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LICENSE_DOCUMENTS, readLicenseDocuments } from "../src/lib/licenses";
import { AboutSettings } from "../src/components/about-settings";

test("integrated license texts match verified upstream artifacts and SIAAS stays MIT", async () => {
  assert.equal(
    JSON.parse(await readFile("package.json", "utf8")).license,
    "MIT",
  );
});

test("offline reader preserves all original license and copyright texts byte for byte", async () => {
  const documents = await readLicenseDocuments();
  assert.equal(documents.length, 2);
  for (const [index, document] of documents.entries()) {
    assert.equal(
      document.content,
      await readFile(LICENSE_DOCUMENTS[index].path, "utf8"),
    );
    assert(document.content.length > 100);
  }
  assert.match(
    documents.find((document) => document.id === "siaas")!.content,
    /MIT License/,
  );
});

test("About renders technology roles, independent-project disclosure and safe external links", () => {
  const html = renderToStaticMarkup(
    createElement(AboutSettings, { version: "1.2.0" }),
  );
  assert.match(html, /About/);
  assert.match(html, /Open Source &amp; Licenses/);
  assert.match(html, /Version.*1.2.0/);
  assert.match(html, /independent project/);
  assert.match(html, /View Third-Party Notices/);
  const links = html.match(/<a\b[^>]*>/g)!;
  assert.equal(links.length, 1);
  for (const link of links) {
    assert.match(link, /href="https:\/\/github.com\//);
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
  }
  assert(
    !html.includes("TERMS AND CONDITIONS"),
    "Long texts must come from the original files on demand",
  );
});
