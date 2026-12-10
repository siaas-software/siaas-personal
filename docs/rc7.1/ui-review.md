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

The shell consumes shared color, typography, spacing, focus and control tokens. The assistant workbench implements a closable Knowledge Base, independent Shortcuts, a metadata-first Resource Inspector and explicit structured-data configuration. Resource enablement persists per assistant and applies to retrieval. Screen-by-screen visual qualification remains open. Compare retained screens with the repository layouts and responsive states, then verify correct focus/return, Escape, keyboard-only actions, 320 CSS px reflow, no heavy content request on resource selection and right panel initially closed. Test both assistant and project boundaries. Resource enablement must be enforced during retrieval/execution; record any missing backend support before presenting a switch. Verify state during live approval, cancellation, pane changes and errors.

Only measured checks and screenshots from an actual build count as acceptance. Existing UI snapshots and proposed token values do not qualify the redesign.
