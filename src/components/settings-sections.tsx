"use client";
import { Button } from "@fluentui/react-components";
import { SettingsPage } from "./settings-controls";
import { useState, type ReactNode } from "react";

export function SettingsLayout({
  italian,
  sections,
  footer,
}: {
  italian: boolean;
  footer?: ReactNode;
  sections: {
    id: string;
    label: string;
    activeOnly?: boolean;
    content: ReactNode;
  }[];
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
          <Button
            appearance={active === s.id ? "secondary" : "subtle"}
            type="button"
            key={s.id}
            aria-current={active === s.id ? "location" : undefined}
            aria-controls={"settings-" + s.id}
            onClick={() => setActive(s.id)}
          >
            {s.label}
          </Button>
        ))}
      </nav>
      <SettingsPage>
        {sections.map((s) => (
          <div
            id={"settings-" + s.id}
            key={s.id}
            onInvalidCapture={(event) => {
              if (active !== s.id) {
                event.preventDefault();
                const field = event.target as HTMLInputElement;
                setActive(s.id);
                requestAnimationFrame(() => field.reportValidity());
              }
            }}
            hidden={active !== s.id}
          >
            {(!s.activeOnly || active === s.id) && s.content}
          </div>
        ))}
        {footer}
      </SettingsPage>
    </div>
  );
}
