import type { ChatCommandDefinition, ChatRouter, ParsedCommand } from "../../contracts/index.ts";
import { stripFormatting } from "./formatter.ts";

function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (ch === " " || ch === "\t")) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export function createChatRouter(): ChatRouter {
  const byName = new Map<string, ChatCommandDefinition>();
  const byAdminShortcut = new Map<string, ChatCommandDefinition>();
  const definitions: ChatCommandDefinition[] = [];

  const parse = (text: string): ParsedCommand | null => {
    const trimmed = text.trim();
    if (!trimmed.startsWith("/") || trimmed.length < 2) {
      return null;
    }
    if (trimmed.startsWith("//")) {
      if (trimmed.length < 3) {
        return null;
      }
      const tokens = tokenize(trimmed.slice(2));
      const head = tokens[0];
      if (!head) {
        return null;
      }
      return {
        command: "admin",
        args: [head.toLowerCase(), ...tokens.slice(1)],
      };
    }
    const tokens = tokenize(trimmed.slice(1));
    const head = tokens[0];
    if (!head) {
      return null;
    }
    return {
      command: head.toLowerCase(),
      args: tokens.slice(1),
    };
  };

  return {
    register(definition: ChatCommandDefinition): void {
      const normalized = definition.name.toLowerCase();
      if (byName.has(normalized)) {
        throw new Error(`Chat command already registered: /${normalized}`);
      }
      definitions.push(definition);
      byName.set(normalized, definition);
      if (definition.adminShortcut) {
        byAdminShortcut.set(normalized, definition);
      }
      for (const alias of definition.aliases ?? []) {
        const normalizedAlias = alias.toLowerCase();
        if (byName.has(normalizedAlias)) {
          throw new Error(`Chat command alias already registered: /${normalizedAlias}`);
        }
        byName.set(normalizedAlias, definition);
        if (definition.adminShortcut) {
          byAdminShortcut.set(normalizedAlias, definition);
        }
      }
    },

    list(): readonly ChatCommandDefinition[] {
      return definitions;
    },

    parse,

    async dispatch(context): Promise<boolean> {
      const parsed = parse(context.rawText);
      if (!parsed) {
        return false;
      }
      if (parsed.command === "admin" && parsed.args.length > 0) {
        const sub = parsed.args[0]?.toLowerCase() ?? "";
        const shortcut = byAdminShortcut.get(sub);
        if (shortcut) {
          await shortcut.execute({
            ...context,
            command: sub,
            args: parsed.args.slice(1),
          });
          return true;
        }
      }
      const handler = byName.get(parsed.command);
      if (!handler) {
        return false;
      }
      await handler.execute({
        ...context,
        command: parsed.command,
        args: parsed.args,
      });
      return true;
    },

    stripFormatting,
  };
}
