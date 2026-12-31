import { linuxOnlyRC } from "./distribution.mjs";

// Keep the Linux-only archive free of the unsupported Windows bootstrap and guide.
// Other releases retain their original archive and installer contracts.
export function archivePaths(version) {
  return linuxOnlyRC(version)
    ? ["--", ".", ":(exclude)scripts/install-rc.ps1", `:(exclude)docs/releases/${version}-windows.md`]
    : [];
}

export function releaseDocuments(version) {
  const docs = [
    [version + ".md", "RELEASE_NOTES.md"],
    [version + "-readiness.md", "READINESS.md"],
  ];
  if (!linuxOnlyRC(version))
    docs.push([version + "-windows.md", "WINDOWS_TESTING.md"]);
  return docs;
}
