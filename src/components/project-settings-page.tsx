"use client";
import { Button, Input, Textarea } from "@fluentui/react-components";
import { useState, useRef, useEffect } from "react";
import { ChevronLeft, Trash2 } from "lucide-react";
import { SaveStatus, SettingsRow } from "./settings-controls";
import { SettingsLayout } from "./settings-sections";
import { PageHeader } from "./workspace-layout";
import type { Assistant, Project } from "@/lib/catalog";
import { PROJECT_PALETTES, resolveProjectPalette } from "@/lib/project-colors";
import { ProjectMcp } from "./project-mcp";
import { ProjectSkills } from "./project-skills";
import { ProjectGuidance } from "./project-guidance";
import { ProjectSecurity } from "./project-security";

export default function ProjectSettingsPage({
  project,
  assistants,
  italian,
  busy,
  onSave,
  onClose,
  onRemove,
}: {
  project: Project;
  assistants: Assistant[];
  italian: boolean;
  busy: boolean;
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  onRemove: () => void;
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
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    page.current?.focus();
  }, []);
  const title = t("Project settings", "Impostazioni progetto");
  return (
    <section
      className="project-config"
      ref={page}
      tabIndex={-1}
      aria-label={title}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !busy &&
          !e.defaultPrevented &&
          !e.currentTarget.querySelector(
            '[aria-expanded="true"][role="combobox"]',
          ) &&
          !(e.target as HTMLElement).closest('dialog,[role="dialog"]')
        ) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <PageHeader title={title}>
        <Button
          appearance="subtle"
          disabled={busy}
          onClick={onClose}
          icon={<ChevronLeft size={16} />}
        >
          {project.name}
        </Button>
      </PageHeader>
      <SettingsLayout
        italian={italian}
        sections={[
          {
            id: "identity",
            label: t("General", "Generali"),
            content: (
              <section className="panel settings-panel project-settings">
                <h2>{t("General", "Generali")}</h2>
                <form
                  key={project.id}
                  onSubmit={onSave}
                  onChange={() => setDirty(true)}
                >
                  <SettingsRow label={t("Name", "Nome")} htmlFor="project-name">
                    <Input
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
                    <Textarea
                      id="project-description"
                      name="description"
                      defaultValue={project.description}
                      maxLength={500}
                      rows={2}
                    />
                  </SettingsRow>
                  <fieldset className="project-palette-fieldset">
                    <legend>{t("Project palette", "Palette progetto")}</legend>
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
                  <div className="settings-actions">
                    <SaveStatus italian={italian} busy={busy} dirty={dirty} />
                    <Button type="button" disabled={busy} onClick={onClose}>
                      {t("Cancel", "Annulla")}
                    </Button>
                    <Button type="submit" appearance="primary" disabled={busy}>
                      {t("Save project", "Salva progetto")}
                    </Button>
                  </div>
                </form>

                <div className="project-settings-danger">
                  <Button
                    appearance="subtle"
                    className="resource-delete"
                    disabled={busy}
                    onClick={onRemove}
                    icon={<Trash2 size={16} />}
                  >
                    {t("Delete project", "Elimina progetto")}
                  </Button>
                </div>
              </section>
            ),
          },
          {
            id: "permissions",
            label: t("Permissions", "Permessi"),
            content: (
              <section
                id="project-permissions"
                className="panel settings-panel"
              >
                <ProjectSecurity
                  projectId={project.id}
                  italian={italian}
                  assistants={assistants}
                />
              </section>
            ),
          },
          {
            id: "connections",
            label: "MCP",
            content: (
              <section
                id="project-connections"
                className="panel settings-panel"
              >
                <ProjectMcp
                  projectId={project.id}
                  italian={italian}
                  assistants={assistants}
                />
              </section>
            ),
          },
          {
            id: "actions",
            label: t("Actions", "Azioni"),
            content: (
              <section id="project-actions" className="panel settings-panel">
                <ProjectGuidance projectId={project.id} italian={italian} />
              </section>
            ),
          },
          {
            id: "skills",
            label: "Skills",
            content: (
              <section id="project-skills" className="panel settings-panel">
                <ProjectSkills
                  projectId={project.id}
                  italian={italian}
                  assistants={assistants}
                />
              </section>
            ),
          },
        ]}
      />
    </section>
  );
}
