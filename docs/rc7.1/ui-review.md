# RC7.1 UI migration and acceptance

The maintainer designated the GitHub SIAAS Design specification as authoritative. The app consumes the v0.2 tokens from commit 1e3a78385e8e81e716b9967da10fb5ba2ce809dd. [Design adoption decision](https://github.com/siaas-software/siaas-design-system/pull/2) at e613d050513059e22ed7c6c99ca8d3d80d7f5897 defines the shared rules for RC7.1 and later releases.

| Retained screen | Existing implementation | Design component or pattern to verify |
| --- | --- | --- |
| Home, projects and project assistants | workspace.tsx, overview.tsx | AppShell, Sidebar, PageHeader, ProjectCard, AssistantCard |
| Direct and project chat | workspace.tsx, project-chat.tsx, chat-composer.tsx | ChatWorkspace, ConversationHistory, Composer, RuntimeStatus |
| Knowledge, sources, structured configuration | local-knowledge.tsx, web-knowledge.tsx, structured-knowledge.tsx | KnowledgePanel, SourceRow, ResourceInspector, DataConfiguration, ColumnMapping |
| Assistant shortcuts | shortcuts.tsx | ShortcutItem, RightPanel; independent of Knowledge |
| Actions, Skills, templates | actions.tsx, project configuration and template views | ActionCard, SkillCard, TemplateCard |
| Approvals, permission rules, trace, MCP client | project settings, approvals and run history | ApprovalCard, PermissionRule, TraceEvent, MCPConnectionCard |
| Artifacts and diagnostics | chat-markdown.tsx, media-download.tsx, media-settings.tsx | ResultCard, StatusLabel, Notice |
| Settings and About | workspace.tsx, about-settings.tsx | SettingsLayout, SettingRow, Dialog. About moved to the first position. |
| Dialogs, notifications, loading | existing native dialogs and feedback components | Dialog, DestructiveDialog, Progress, EmptyState |

The shell consumes shared color, typography, spacing, focus and control tokens. The assistant workbench implements a closable Knowledge Base, independent Shortcuts, a metadata-first Resource Inspector and explicit structured-data configuration. Resource enablement persists per assistant and applies to retrieval. Keyboard checks exercised focus return, independent Shortcuts and metadata selection without content reads. Reflow checks covered 320, 390 and 768 CSS pixels. The scoped structured editor opens against the selected document.

[Measured design mapping](https://github.com/siaas-software/siaas-design-system/blob/b1a13dc53b5d393178928ca62ea9609e018c056e/implementation/rc7-1-adoption.md) · [Nine screenshots at the reviewed revision](https://github.com/siaas-software/siaas-assets/tree/c45a27118e65b90e239d861d6f4502c89fb6d3c9/application/rc7.1) · [Automated results and open manual checks](verification.md).
