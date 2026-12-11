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
  return (
    <Dialog
      open={open && !!project}
      surfaceMotion={{
        onMotionFinish: () => {
          if (!open) onAfterClose();
        },
      }}
      onOpenChange={(_, data) => {
        if (!data.open && !busy) onClose();
      }}
    >
      <DialogSurface style={{ width: "min(880px, 94vw)" }}>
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
          <DialogContent>
            {project && (
              <>
                <div className="project-settings">
                  <form key={project.id} onSubmit={onSave}>
                    <label>
                      Name
                      <input
                        name="name"
                        defaultValue={project.name}
                        required
                        maxLength={100}
                      />
                    </label>
                    <label>
                      Project description
                      <textarea
                        name="description"
                        defaultValue={project.description}
                        maxLength={500}
                        rows={2}
                      />
                    </label>
                    <fieldset className="project-palette-fieldset">
                      <legend>Project palette</legend>
                      <p className="field-help">
                        Choose one of eight accessible project palettes.
                      </p>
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
                              aria-label={palette.name}
                              required
                            />
                            <span
                              className="project-palette-swatch"
                              style={{ backgroundColor: palette.accent }}
                              aria-hidden="true"
                            />
                            <span>{palette.name}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    {error && (
                      <p className="notice error" role="alert">
                        {error}
                      </p>
                    )}
                    <div className="modal-actions">
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() => onClose()}
                      >
                        Cancel
                      </button>
                      <button className="button primary" disabled={busy}>
                        Save project
                      </button>
                    </div>
                  </form>
                </div>
                <ProjectMcp
                  key={"mcp-" + project.id}
                  projectId={project.id}
                  assistants={assistants}
                  italian={italian}
                />
                <ProjectSkills
                  key={"skills-" + project.id}
                  projectId={project.id}
                  assistants={assistants}
                  italian={italian}
                />
                <ProjectGuidance
                  key={"guidance-" + project.id}
                  projectId={project.id}
                  italian={italian}
                />
                <ProjectSecurity
                  key={project.id}
                  projectId={project.id}
                  assistants={assistants}
                  italian={italian}
                />
                <div className="project-settings-danger">
                  <button
                    className="button resource-delete"
                    disabled={busy}
                    onClick={() => void onRemove()}
                  >
                    <Trash2 size={16} />
                    Delete project
                  </button>
                </div>
              </>
            )}
          </DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
