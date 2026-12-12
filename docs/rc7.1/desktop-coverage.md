# RC7.1 · Desktop presentation coverage

The maintainer accepted the earlier references on 12 December 2026. [Shared design rules](https://github.com/siaas-software/siaas-design-system/blob/3abba3784b0c97aaf59d26a1c3faaa097cd8ba32/implementation/independent-sidebars.md) apply from RC7.1 onward. Functional ownership remains in the existing application modules. The scope below describes implementation and review coverage. No row implies native acceptance.

| Route or component family | Integration and retained behavior | Review path |
|---|---|---|
| / and /app | FluentWorkspace, AppShell, Sidebar, PageHeader. The public setup message and non-desktop redirect remain restricted. Desktop icon rail above 900px, compact drawer below. | guest-ui, knowledge-models-review |
| /external and /documentation | Theme and Fluent fields for existing local quote demo, no provider connection. Documentation keeps the existing redirect. | guest-ui, source review |
| Overview, project and assistant lists, creation | Common typography, compact panels and modal fields, Fluent buttons, inputs and selects. Keep palette contrast and existing keyboard menu. | project-flows, fluent-qualification |
| Direct chat, knowledge, shortcuts, inspection | Shared composer, independent navigation and context, RightPanel. Keep native file chooser, folder picker and content opening explicit. | workbench-ui, knowledge-api, knowledge-models-review |
| Project chat and orchestration | Shared composer and navigation. Switches for enablement and handoff, checkboxes for team membership, explicit save. No artificial knowledge panel. | project-chat-api |
| Project, assistant and global settings | SettingsLayout, SettingsPage, SettingsSection, SettingsRow, CapabilitySwitch, SaveStatus. Preserve pending drafts and runtime consent. | fluent-qualification, project-flows |
| Storage, updates, About, licenses | Local bridge ownership, Fluent update buttons, offline notice selector. Platform paths and unmodified license text stay selectable. | guest-ui, licenses-integration |
| Media and artifacts | Shared settings controls, status and explicit actions. Native media selection, file links, limits and approval remain with existing services. | project-chat-api, unit fixtures. Native GPU and redistribution decisions separate |
| Actions, Skills and template transfer | ResourcePicker switch variant for staged project Actions, checkboxes for multiple Skill assignments. Keep Markdown editor, file import/export and ZIP validation. | actions-api, skills-capacity, project-flows |
| MCP, policies, approvals, traces | PermissionSelector, shared panels and feedback. Preserve countdown, keyboard rejection and explicit revocation. Keep protocol values, history and preformatted evidence. | project-chat-api |
| Workbook, CSV and relationships | Sticky dataset identity, bounded header controls, metadata response, existing key selectors, formula acknowledgement and partition locks. Expert queries remain deliberate. | structured-api, knowledge-models-review |
| Models, runtime and documents | Shared settings, discovered choices, explicit assignment and pull. Estimated disk requirement blocks a conflicting catalog action. A user-adjustable estimate cannot validate real runtime free space. | hardware-finder-ui, knowledge-models-review |
| Dialogs, loading, errors, empty states | Shared tokens and focus styles, Fluent controls, native modal top layer, labelled status and alert regions. Retain OS consent prompts, original loader, read-only errors and source-language content. | workbench-ui, guest-ui, project-flows, structured-api |

## Boundaries for review

Use the keyboard to focus the navigation toggle, press Enter, then toggle Knowledge Base. Verify the draft, current selection and open Inspector remain unchanged. Expand either panel independently. Use Shortcuts with both rails collapsed. The presentation state lasts for this mounted shell only. Configuration identity stays in view while scrolling. Resource actions never grant consent.

Native semantic controls remain appropriate for file pickers, acknowledgement and multi-selection, disclosures, long text and operating-system dialogs. The design system does not require replacing working native semantics solely for component counts. EN/IT samples do not certify every legacy or service-generated message. Open gates include manual translation review, native screen readers, focus under scaling, real model transfers, lifecycle and artifact-specific rights.
