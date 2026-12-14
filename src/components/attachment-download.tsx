"use client";
import { useState } from "react";

export function AttachmentDownload({ href }: { href: string }) {
  const [error, setError] = useState(false);
  async function download() {
    setError(false);
    try {
      const response = await fetch(href, {
        cache: "no-store",
        redirect: "error",
      });
      const type = response.headers.get("content-type");
      if (!response.ok || (type !== "image/png" && type !== "video/mp4"))
        throw new Error("Attachment unavailable.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download =
        new URL(href, location.origin).pathname.split("/").pop() +
        (type === "image/png" ? ".png" : ".mp4");
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setError(true);
    }
  }
  return (
    <>
      <button type="button" onClick={() => void download()}>
        Download / Scarica
      </button>
      {error && (
        <span role="alert">
          Download unavailable / Download non disponibile
        </span>
      )}
    </>
  );
}
