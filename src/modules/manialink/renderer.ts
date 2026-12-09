import type { ManiaLinkNode, ManiaLinkPageSpec } from "../../contracts/index.ts";

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function renderProps(props: Readonly<Record<string, unknown>>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    const serialized = value === true ? "1" : String(value);
    parts.push(`${key}="${escapeAttr(serialized)}"`);
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function renderNode(node: ManiaLinkNode): string {
  if (typeof node === "string") {
    return escapeText(node);
  }
  if (node.kind === "raw") {
    return node.value;
  }
  if (node.kind === "fragment") {
    return node.children.map(renderNode).join("");
  }

  const attrs = renderProps(node.props);
  if (node.tag === "script") {
    const code = node.children
      .map((child) => (typeof child === "string" ? child : child.kind === "raw" ? child.value : ""))
      .join("");
    if (code.trim().length === 0) {
      return "";
    }
    const safeCode = code.replaceAll("]]>", "]]]]><![CDATA[>");
    return `<script><![CDATA[${safeCode}]]></script>`;
  }

  if (node.children.length === 0) {
    return `<${node.tag}${attrs}/>`;
  }
  const inner = node.children.map(renderNode).join("");
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}

export function renderPage(page: ManiaLinkPageSpec): string {
  const attrs: Record<string, unknown> = {
    version: "3",
    id: page.id,
    name: page.name ?? page.id,
    layer: page.layer,
  };
  const body = renderNode(page.node);
  return `<manialink${renderProps(attrs)}>${body}</manialink>`;
}

export function renderBatch(pages: readonly ManiaLinkPageSpec[]): string {
  if (pages.length === 0) {
    return "";
  }
  if (pages.length === 1 && pages[0]) {
    return renderPage(pages[0]);
  }
  return `<manialinks>${pages.map(renderPage).join("")}</manialinks>`;
}

export function renderHide(pageId: string): string {
  return `<manialink id="${escapeAttr(pageId)}"></manialink>`;
}
