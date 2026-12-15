"use client";
import { useId, type ReactNode } from "react";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  Checkbox,
  Field,
  Radio,
  RadioGroup,
  Switch,
} from "@fluentui/react-components";
import type { ToolDecision } from "@/lib/tool-permission-gateway";

export function SettingsPage({ children }: { children: ReactNode }) {
  return <div className="settings-page">{children}</div>;
}

export function SettingsSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SettingsRow({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="settings-row">
      <div>
        {htmlFor ? (
          <label htmlFor={htmlFor}>{label}</label>
        ) : (
          <strong>{label}</strong>
        )}
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export function CapabilitySwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const hintId = useId();
  return (
    <div className="capability">
      <Switch
        label={label}
        input={{ "aria-describedby": hintId }}
        labelPosition="before"
        disabled={disabled}
        checked={checked}
        onChange={(_, data) => onChange(data.checked)}
      />
      <p id={hintId}>{hint}</p>
    </div>
  );
}

export function PermissionSelector({
  italian,
  name,
  value,
  disabled,
  onChange,
}: {
  italian: boolean;
  name: string;
  disabled: boolean;
  value: ToolDecision;
  onChange: (decision: ToolDecision) => void;
}) {
  return (
    <Field label={italian ? "Decisione" : "Decision"}>
      <RadioGroup
        disabled={disabled}
        layout="horizontal"
        name={name}
        value={value}
        onChange={(_, data) => onChange(data.value as ToolDecision)}
      >
        <Radio value="allow" label={italian ? "Consenti" : "Allow"} />
        <Radio value="ask" label={italian ? "Chiedi" : "Ask"} />
        <Radio value="deny" label={italian ? "Nega" : "Deny"} />
      </RadioGroup>
    </Field>
  );
}

export function ResourcePicker({
  switches = false,
  items,
  selected,
  onChange,
}: {
  switches?: boolean;
  items: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <div className="resource-picker">
      {items.map((item) =>
        switches ? (
          <Switch
            key={item.id}
            label={item.name}
            checked={selected.includes(item.id)}
            onChange={(_, data) =>
              onChange(
                data.checked
                  ? [...selected, item.id]
                  : selected.filter((id) => id !== item.id),
              )
            }
          />
        ) : (
          <Checkbox
            key={item.id}
            label={item.name}
            checked={selected.includes(item.id)}
            onChange={(_, data) =>
              onChange(
                data.checked
                  ? [...selected, item.id]
                  : selected.filter((id) => id !== item.id),
              )
            }
          />
        ),
      )}
    </div>
  );
}

export function AdvancedDisclosure({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Accordion collapsible defaultOpenItems={["advanced"]}>
      <AccordionItem value="advanced">
        <AccordionHeader>{title}</AccordionHeader>
        <AccordionPanel>{children}</AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
}

export function SaveStatus({
  italian,
  busy,
  dirty,
}: {
  italian: boolean;
  busy: boolean;
  dirty: boolean;
}) {
  return (
    <span className="save-status" role="status">
      {busy
        ? italian
          ? "Salvataggio…"
          : "Saving…"
        : dirty
          ? italian
            ? "Modifiche da salvare"
            : "Unsaved changes"
          : ""}
    </span>
  );
}
