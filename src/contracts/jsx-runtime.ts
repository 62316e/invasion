export type ManiaLinkChild = ManiaLinkNode | string | number | boolean | null | undefined | ManiaLinkChild[];

export interface ManiaLinkElement {
  readonly kind: "element";
  readonly tag: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly children: readonly ManiaLinkNode[];
}

export interface ManiaLinkFragmentNode {
  readonly kind: "fragment";
  readonly children: readonly ManiaLinkNode[];
}

export interface ManiaLinkRawNode {
  readonly kind: "raw";
  readonly value: string;
}

export type ManiaLinkNode = ManiaLinkElement | ManiaLinkFragmentNode | ManiaLinkRawNode | string;

export const Fragment = Symbol.for("invasion.manialink.fragment");

function flattenChildren(input: ManiaLinkChild, out: ManiaLinkNode[]): void {
  if (input === null || input === undefined || typeof input === "boolean") {
    return;
  }
  if (Array.isArray(input)) {
    for (const item of input) {
      flattenChildren(item, out);
    }
    return;
  }
  if (typeof input === "number") {
    out.push(String(input));
    return;
  }
  out.push(input);
}

export function rawXml(value: string): ManiaLinkRawNode {
  return { kind: "raw", value };
}

export function jsx(
  type: string | typeof Fragment | ((props: Record<string, unknown>) => ManiaLinkNode),
  rawProps: Record<string, unknown> | null
): ManiaLinkNode {
  const props = rawProps ?? {};
  const { children, ...rest } = props;
  const normalized: ManiaLinkNode[] = [];
  flattenChildren(children as ManiaLinkChild, normalized);

  if (type === Fragment) {
    return { kind: "fragment", children: normalized };
  }
  if (typeof type === "function") {
    return type({ ...rest, children: normalized });
  }
  return {
    kind: "element",
    tag: type,
    props: rest,
    children: normalized,
  };
}

export const jsxs = jsx;
export const jsxDEV = jsx;

interface BaseMlProps {
  id?: string;
  class?: string;
  pos?: string;
  size?: string;
  "z-index"?: number | string;
  halign?: "left" | "center" | "right";
  valign?: "top" | "center" | "center2" | "bottom";
  hidden?: 0 | 1 | boolean;
  scale?: number | string;
  rot?: number | string;
  opacity?: number | string;
  scriptevents?: 0 | 1 | boolean;
  action?: string;
  url?: string;
  children?: ManiaLinkChild;
}

interface QuadProps extends BaseMlProps {
  bgcolor?: string;
  bgcolorfocus?: string;
  style?: string;
  substyle?: string;
  image?: string;
  imagefocus?: string;
  colorize?: string;
  modulatecolor?: string;
  keepratio?: string;
}

interface LabelProps extends BaseMlProps {
  text?: string;
  textsize?: number | string;
  textcolor?: string;
  textfont?: string;
  textemboss?: 0 | 1 | boolean;
  style?: string;
  focusareacolor1?: string;
  focusareacolor2?: string;
  autonewline?: 0 | 1 | boolean;
  maxline?: number | string;
}

interface EntryProps extends BaseMlProps {
  name?: string;
  default?: string;
  textsize?: number | string;
  textcolor?: string;
  selecttext?: 0 | 1 | boolean;
}

interface FrameProps extends BaseMlProps {
  clip?: 0 | 1 | boolean;
  clipsizen?: string;
  clipposn?: string;
}

interface ScriptProps {
  children?: ManiaLinkChild;
}

interface ManiaLinkRootProps {
  version?: number | string;
  id?: string;
  name?: string;
  layer?: string;
  children?: ManiaLinkChild;
}

declare global {
  namespace JSX {
    type Element = ManiaLinkNode;
    interface ElementChildrenAttribute {
      children: {};
    }
    interface IntrinsicElements {
      manialink: ManiaLinkRootProps;
      frame: FrameProps;
      quad: QuadProps;
      label: LabelProps;
      entry: EntryProps;
      script: ScriptProps;
    }
  }
}
