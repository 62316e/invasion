import type { DecodedXmlRpcMessage, XmlRpcCodec, XmlRpcStruct, XmlRpcValue } from "../../contracts/index.ts";

interface XmlNode {
  readonly tag: string;
  readonly children: XmlNode[];
  readonly text: string;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function unescapeXml(value: string): string {
  if (!value.includes("&")) {
    return value;
  }
  return value.replace(new RegExp("&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);", "g"), (_, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return `&${entity};`;
  });
}

function formatIso8601(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

function parseIso8601(text: string): Date {
  const cleaned = text.trim();
  const compact = new RegExp("^(\\d{4})(\\d{2})(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})").exec(cleaned);
  if (compact) {
    return new Date(`${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}Z`);
  }
  return new Date(cleaned);
}

export function encodeXmlRpcValue(value: XmlRpcValue): string {
  if (typeof value === "string") {
    return `<value><string>${escapeXml(value)}</string></value>`;
  }
  if (typeof value === "boolean") {
    return `<value><boolean>${value ? "1" : "0"}</boolean></value>`;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) {
      return `<value><i4>${value}</i4></value>`;
    }
    return `<value><double>${value}</double></value>`;
  }
  if (value instanceof Date) {
    return `<value><dateTime.iso8601>${formatIso8601(value)}</dateTime.iso8601></value>`;
  }
  if (value instanceof Uint8Array) {
    return `<value><base64>${Buffer.from(value).toString("base64")}</base64></value>`;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => encodeXmlRpcValue(item)).join("");
    return `<value><array><data>${items}</data></array></value>`;
  }
  const members = Object.entries(value)
    .map(([key, val]) => `<member><name>${escapeXml(key)}</name>${encodeXmlRpcValue(val)}</member>`)
    .join("");
  return `<value><struct>${members}</struct></value>`;
}

export function encodeMethodCall(method: string, params: readonly XmlRpcValue[] = []): string {
  const encodedParams = params.map((param) => `<param>\n${encodeXmlRpcValue(param)}\n</param>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8" ?>\n<methodCall>\n<methodName>${escapeXml(method)}</methodName>\n<params>\n${encodedParams}\n</params>\n</methodCall>`;
}

export function encodeMethodResponse(value: XmlRpcValue): string {
  return `<?xml version="1.0" encoding="utf-8"?><methodResponse><params><param>${encodeXmlRpcValue(value)}</param></params></methodResponse>`;
}

export function encodeFault(faultCode: number, faultString: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><methodResponse><fault>${encodeXmlRpcValue({
    faultCode,
    faultString,
  })}</fault></methodResponse>`;
}

function parseXml(xml: string): XmlNode {
  let pos = 0;
  const len = xml.length;

  const skipNoise = (): void => {
    while (pos < len) {
      while (pos < len && (xml[pos] === " " || xml[pos] === "\n" || xml[pos] === "\r" || xml[pos] === "\t")) {
        pos++;
      }
      if (xml.startsWith("<?", pos)) {
        const end = xml.indexOf("?>", pos + 2);
        pos = end === -1 ? len : end + 2;
      } else if (xml.startsWith("<!", pos)) {
        const end = xml.indexOf(">", pos + 2);
        pos = end === -1 ? len : end + 1;
      } else {
        break;
      }
    }
  };

  const parseElement = (): XmlNode => {
    skipNoise();
    if (xml[pos] !== "<") {
      throw new Error(`Invalid XML at position ${pos}`);
    }
    pos++;
    const tagStart = pos;
    while (pos < len && xml[pos] !== ">" && xml[pos] !== " " && xml[pos] !== "/" && xml[pos] !== "\t" && xml[pos] !== "\n" && xml[pos] !== "\r") {
      pos++;
    }
    const tag = xml.slice(tagStart, pos);

    while (pos < len && xml[pos] !== ">") {
      pos++;
    }
    const selfClosing = xml[pos - 1] === "/";
    if (xml[pos] !== ">") {
      throw new Error(`Unclosed tag <${tag}>`);
    }
    pos++;

    if (selfClosing) {
      return { tag, children: [], text: "" };
    }

    const children: XmlNode[] = [];
    const textParts: string[] = [];

    while (pos < len) {
      const nextLt = xml.indexOf("<", pos);
      if (nextLt === -1) {
        textParts.push(xml.slice(pos));
        pos = len;
        break;
      }
      if (nextLt > pos) {
        textParts.push(xml.slice(pos, nextLt));
        pos = nextLt;
      }
      if (xml.startsWith("</", pos)) {
        const closeEnd = xml.indexOf(">", pos + 2);
        if (closeEnd === -1) {
          throw new Error(`Unclosed end tag for <${tag}>`);
        }
        pos = closeEnd + 1;
        break;
      }
      if (xml.startsWith("<![CDATA[", pos)) {
        const cdataEnd = xml.indexOf("]]>", pos + 9);
        if (cdataEnd === -1) {
          throw new Error("Unclosed CDATA section");
        }
        textParts.push(xml.slice(pos + 9, cdataEnd));
        pos = cdataEnd + 3;
        continue;
      }
      children.push(parseElement());
    }

    return {
      tag,
      children,
      text: unescapeXml(textParts.join("")),
    };
  };

  return parseElement();
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((child) => child.tag === tag);
}

function decodeValueNode(node: XmlNode): XmlRpcValue {
  const inner = node.children[0];
  if (!inner) {
    return node.text;
  }

  switch (inner.tag) {
    case "string":
      return inner.text;
    case "i4":
    case "int":
      return Number.parseInt(inner.text.trim(), 10);
    case "double":
      return Number.parseFloat(inner.text.trim());
    case "boolean": {
      const v = inner.text.trim();
      return v === "1" || v.toLowerCase() === "true";
    }
    case "dateTime.iso8601":
      return parseIso8601(inner.text);
    case "base64":
      return new Uint8Array(Buffer.from(inner.text.trim(), "base64"));
    case "array": {
      const data = findChild(inner, "data");
      if (!data) {
        return [];
      }
      return data.children.filter((c) => c.tag === "value").map((c) => decodeValueNode(c));
    }
    case "struct": {
      const result: XmlRpcStruct = {};
      for (const member of inner.children) {
        if (member.tag !== "member") continue;
        const nameNode = findChild(member, "name");
        const valueNode = findChild(member, "value");
        if (nameNode && valueNode) {
          result[nameNode.text] = decodeValueNode(valueNode);
        }
      }
      return result;
    }
    default:
      return inner.text;
  }
}

export function decodeXmlRpcMessage(xml: string): DecodedXmlRpcMessage {
  const root = parseXml(xml);

  if (root.tag === "methodCall") {
    const methodNode = findChild(root, "methodName");
    if (!methodNode) {
      throw new Error("Missing methodName in methodCall");
    }
    const paramsNode = findChild(root, "params");
    const params: XmlRpcValue[] = [];
    if (paramsNode) {
      for (const param of paramsNode.children) {
        if (param.tag !== "param") continue;
        const valNode = findChild(param, "value");
        if (valNode) {
          params.push(decodeValueNode(valNode));
        }
      }
    }
    return {
      kind: "call",
      method: methodNode.text.trim(),
      params,
    };
  }

  if (root.tag === "methodResponse") {
    const faultNode = findChild(root, "fault");
    if (faultNode) {
      const valNode = findChild(faultNode, "value");
      const struct = valNode ? (decodeValueNode(valNode) as XmlRpcStruct) : {};
      return {
        kind: "fault",
        fault: {
          faultCode: typeof struct.faultCode === "number" ? struct.faultCode : -1,
          faultString: typeof struct.faultString === "string" ? struct.faultString : "Unknown XML-RPC fault",
        },
      };
    }

    const paramsNode = findChild(root, "params");
    const firstParam = paramsNode?.children.find((c) => c.tag === "param");
    const valNode = firstParam ? findChild(firstParam, "value") : undefined;
    return {
      kind: "response",
      value: valNode ? decodeValueNode(valNode) : "",
    };
  }

  throw new Error(`Unsupported XML-RPC root element <${root.tag}>`);
}

export const xmlRpcCodec: XmlRpcCodec = {
  encodeMethodCall,
  encodeMethodResponse,
  encodeFault,
  decodeMessage: decodeXmlRpcMessage,
};
