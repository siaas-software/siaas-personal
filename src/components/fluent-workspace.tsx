"use client";

import { useState, type ReactNode } from "react";
import { useServerInsertedHTML } from "next/navigation";
import {
  createDOMRenderer,
  FluentProvider,
  RendererProvider,
  renderToStyleElements,
  webLightTheme,
  type Theme,
} from "@fluentui/react-components";

const theme: Theme = {
  ...webLightTheme,
  fontFamilyBase: "var(--body)",
  colorNeutralForeground1: "var(--text)",
  colorNeutralForeground2: "var(--muted)",
  colorNeutralBackground1: "var(--surface)",
  colorBrandBackground: "var(--primary)",
  colorBrandBackgroundHover: "var(--dark)",
  colorBrandBackgroundPressed: "var(--dark)",
  colorBrandForeground1: "var(--primary)",
  colorCompoundBrandBackground: "var(--primary)",
  colorCompoundBrandBackgroundHover: "var(--dark)",
  colorCompoundBrandBackgroundPressed: "var(--dark)",
  colorCompoundBrandStroke: "var(--primary)",
  colorCompoundBrandStrokeHover: "var(--dark)",
  colorCompoundBrandStrokePressed: "var(--dark)",
  colorBrandStroke1: "var(--primary)",
  colorStrokeFocus2: "var(--focus)",
};

export function FluentWorkspace({ children }: { children: ReactNode }) {
  const [renderer] = useState(() => createDOMRenderer());
  useServerInsertedHTML(() => <>{renderToStyleElements(renderer)}</>);
  return (
    <RendererProvider renderer={renderer}>
      <FluentProvider theme={theme} applyStylesToPortals>
        {children}
      </FluentProvider>
    </RendererProvider>
  );
}
