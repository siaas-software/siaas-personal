"use client";
import type { ReactNode, Ref } from "react";
import { Button } from "@fluentui/react-components";
import { PanelRightClose } from "lucide-react";

export function AppShell({
  italian,
  children,
}: {
  italian: boolean;
  children: ReactNode;
}) {
  return (
    <div className="app-shell">
      <a className="ds-skip" href="#workspace-main">
        {italian ? "Vai al contenuto" : "Skip to content"}
      </a>
      {children}
    </div>
  );
}

export function Sidebar({
  open,
  close,
  children,
}: {
  open: boolean;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      id="workspace-navigation"
      className={open ? "sidebar open" : "sidebar"}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          close();
          document.querySelector<HTMLButtonElement>(".mobile-menu")?.focus();
        }
      }}
    >
      {children}
    </aside>
  );
}

export function PageHeader({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="workspace-heading">
      {icon}
      <h1>{title}</h1>
      {children}
    </div>
  );
}

export function RightPanel({
  italian,
  open,
  heading,
  title,
  close,
  children,
}: {
  italian: boolean;
  open: boolean;
  heading: Ref<HTMLHeadingElement>;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      id="assistant-context"
      className="ds-context"
      hidden={!open}
      aria-label={italian ? "Pannello contestuale" : "Context panel"}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !(event.target as HTMLElement).closest("dialog[open]")
        ) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className="section-toolbar">
        <h2 tabIndex={-1} ref={heading}>
          {title}
        </h2>
        <Button
          appearance="subtle"
          icon={<PanelRightClose size={18} />}
          aria-label={italian ? "Chiudi pannello" : "Close panel"}
          onClick={close}
        />
      </div>
      {children}
    </aside>
  );
}
