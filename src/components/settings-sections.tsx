"use client";
import { useState, type ReactNode } from "react";

export function SettingsSections({
  italian,
  sections,
}: {
  italian: boolean;
  sections: { id: string; label: string; content: ReactNode }[];
}) {
  const [active, setActive] = useState(sections[0].id);
  return (
    <div className="ds-settings">
      <nav
        aria-label={
          italian ? "Sezioni delle impostazioni" : "Settings sections"
        }
      >
        {sections.map((s) => (
          <button
            type="button"
            className="button"
            key={s.id}
            aria-current={active === s.id ? "location" : undefined}
            aria-controls={"settings-" + s.id}
            onClick={() => setActive(s.id)}
          >
            {s.label}
          </button>
        ))}
      </nav>
      <div>
        {sections.map((s) => (
          <div id={"settings-" + s.id} key={s.id} hidden={active !== s.id}>
            {s.content}
          </div>
        ))}
      </div>
    </div>
  );
}
