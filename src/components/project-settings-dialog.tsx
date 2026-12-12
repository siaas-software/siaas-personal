"use client";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Tooltip,
} from "@fluentui/react-components";
import { useState } from "react";
import { SaveStatus, SettingsPage, SettingsRow } from "./settings-controls";
import { X, Trash2 } from "lucide-react";
import type { Assistant, Project } from "@/lib/catalog";
import { PROJECT_PALETTES, resolveProjectPalette } from "@/lib/project-colors";
import { ProjectMcp } from "./project-mcp";
import { ProjectSkills } from "./project-skills";
import { ProjectGuidance } from "./project-guidance";
import { ProjectSecurity } from "./project-security";

export default function ProjectSettingsDialog({
  open,
  project,
  assistants,
  italian,
  busy,
  error,
  onSave,
  onClose,
  onRemove,
  onAfterClose,
}: {
  open: boolean;
  project: Project | null;
  assistants: Assistant[];
  italian: boolean;
  busy: boolean;
  error: string;
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  onRemove: () => void;
  onAfterClose: () => void;
}) {
  const t = (en: string, it: string) => (italian ? it : en);
  const [dirty, setDirty] = useState(false);
  const paletteNames: Record<string, string> = {
    Mint: "Menta",
    Sky: "Cielo",
    Lavender: "Lavanda",
    Peach: "Pesca",
    Rose: "Rosa",
    Lemon: "Limone",
    Aqua: "Acqua",
    Slate: "Ardesia",
  };
  const links = [
    ["identity", t("General", "Generali")],
    ["permissions", t("Permissions", "Permessi")],
    ["connections", "MCP"],
    ["actions", t("Actions", "Azioni")],
    ["skills", "Skills"],
  ];
  return (
    <Dialog
      open={open && !!project}
      surfaceMotion={{
        onMotionFinish: () => {
          if (!open) {
            setDirty(false);
            onAfterClose();
          }
        },
      }}
      onOpenChange={(_, data) => {
        if (!data.open && !busy) onClose();
      }}
    >
      <DialogSurface
        className="project-dialog"
        style={{ width: "min(928px, 96%)", maxWidth: "none" }}
      >
        <DialogBody>
          <DialogTitle
            action={
              <Tooltip
                content={italian ? "Chiudi" : "Close"}
                relationship="label"
              >
                <Button
                  appearance="subtle"
                  disabled={busy}
                  icon={<X size={20} />}
                  onClick={() => onClose()}
                />
              </Tooltip>
            }
          >
            {italian ? "Impostazioni progetto" : "Project settings"}
          </DialogTitle>
          <DialogContent className="project-body">
            {project && (
              <>
                <SettingsPage>
                  <nav
                    className="project-index"
                    aria-label={t(
                      "Settings sections",
                      "Sezioni delle impostazioni",
                    )}
                  >
                    {links.map(([id, label]) => (
                      <Button
                        key={id}
                        type="button"
                        appearance="subtle"
                        onClick={() => {
                          const target = document.getElementById(
                            "project-" + id,
                          );
                          target?.focus({ preventScroll: true });
                          target?.scrollIntoView({ block: "start" });
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  </nav>
                  <div
                    className="project-settings"
                    tabIndex={-1}
                    id="project-identity"
                  >
                    <form
                      key={project.id}
                      onSubmit={onSave}
                      onChange={() => setDirty(true)}
                    >
                      <SettingsRow
                        label={t("Name", "Nome")}
                        htmlFor="project-name"
                      >
                        <input
                          id="project-name"
                          name="name"
                          defaultValue={project.name}
                          required
                          maxLength={100}
                        />
                      </SettingsRow>
                      <SettingsRow
                        label={t("Project description", "Descrizione progetto")}
                        htmlFor="project-description"
                      >
                        <textarea
                          id="project-description"
                          name="description"
                          defaultValue={project.description}
                          maxLength={500}
                          rows={2}
                        />
                      </SettingsRow>
                      <fieldset className="project-palette-fieldset">
                        <legend>
                          {t("Project palette", "Palette progetto")}
                        </legend>
                        <div className="project-palette-grid">
                          {PROJECT_PALETTES.map((palette) => (
                            <label
                              className="project-palette-option"
                              key={palette.id}
                              style={{
                                backgroundColor: palette.background,
                                color: palette.foreground,
                              }}
                            >
                              <input
                                type="radio"
                                name="color"
                                value={palette.background}
                                defaultChecked={
                                  resolveProjectPalette(project.color).id ===
                                  palette.id
                                }
                                aria-label={t(
                                  palette.name,
                                  paletteNames[palette.name] ?? palette.name,
                                )}
                                required
                              />
                              <span
                                className="project-palette-swatch"
                                style={{ backgroundColor: palette.accent }}
                                aria-hidden="true"
                              />
                              <span>
                                {t(
                                  palette.name,
                                  paletteNames[palette.name] ?? palette.name,
                                )}
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      {error && (
                        <p className="notice error" role="alert">
                          {error}
                        </p>
                      )}
                      <div className="settings-actions">
                        <SaveStatus
                          italian={italian}
                          busy={busy}
                          dirty={dirty}
                        />
                        <Button type="button" disabled={busy} onClick={onClose}>
                          {t("Cancel", "Annulla")}
                        </Button>
                        <Button
                          type="submit"
                          appearance="primary"
                          disabled={busy}
                        >
                          {t("Save project", "Salva progetto")}
                        </Button>
                      </div>
                    </form>
                  </div>
                  <div id="project-permissions" tabIndex={-1}>
                    <ProjectSecurity
                      key={project.id}
                      projectId={project.id}
                      assistants={assistants}
                      italian={italian}
                    />
                  </div>
                  <div id="project-connections" tabIndex={-1}>
                    <ProjectMcp
                      key={project.id}
                      projectId={project.id}
                      assistants={assistants}
                      italian={italian}
                    />
                  </div>
                  <div id="project-actions" tabIndex={-1}>
                    <ProjectGuidance
                      key={project.id}
                      projectId={project.id}
                      italian={italian}
                    />
                  </div>
                  <div id="project-skills" tabIndex={-1}>
                    <ProjectSkills
                      key={project.id}
                      projectId={project.id}
                      assistants={assistants}
                      italian={italian}
                    />
                  </div>
                  <div className="project-settings-danger">
                    <button
                      className="button resource-delete"
                      disabled={busy}
                      onClick={() => void onRemove()}
                    >
                      <Trash2 size={16} />
                      {t("Delete project", "Elimina progetto")}
                    </button>
                  </div>
                </SettingsPage>
              </>
            )}
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
