import type {
  ChatCommandContext,
  ChatCommandDefinition,
  ChatHelpHandler,
  ChatRouter,
  ChatSubcommandHelp,
  CommandHelpInfo,
  ParsedCommand,
} from "../../contracts/index.ts";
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

function isHelpToken(arg: string | undefined): boolean {
  if (!arg) {
    return false;
  }
  const lower = arg.trim().toLowerCase();
  return lower === "help" || lower === "?";
}

function extractUsage(
  rawSummary: string,
  explicitUsage: string | undefined
): { readonly summary: string; readonly usage: string | null } {
  if (explicitUsage !== undefined) {
    const trimmed = explicitUsage.trim();
    return { summary: rawSummary.trim(), usage: trimmed.length > 0 ? trimmed : null };
  }
  const match = /\s*\(([/]{1,2}[^)]+)\)\s*$/.exec(rawSummary);
  if (match && match[1]) {
    const cleanSummary = rawSummary.slice(0, match.index).trim();
    return {
      summary: cleanSummary.length > 0 ? cleanSummary : rawSummary.trim(),
      usage: match[1].trim(),
    };
  }
  return { summary: rawSummary.trim(), usage: null };
}

function toCommandHelp(def: ChatCommandDefinition): CommandHelpInfo {
  const isAdmin = Boolean(def.adminShortcut || def.name.toLowerCase() === "admin");
  const displayName = def.adminShortcut ? `//${def.name}` : `/${def.name}`;
  const extracted = extractUsage(def.summary, def.usage);
  return {
    displayName,
    name: def.name,
    aliases: def.aliases ?? [],
    summary: extracted.summary,
    usage: extracted.usage,
    isAdmin,
  };
}

function toSubcommandHelp(sub: ChatSubcommandHelp): CommandHelpInfo {
  const extracted = extractUsage(sub.summary, sub.usage);
  return {
    displayName: `//${sub.name}`,
    name: sub.name,
    aliases: sub.aliases ?? [],
    summary: extracted.summary,
    usage: extracted.usage,
    isAdmin: true,
  };
}

function defaultFormatHelp(help: CommandHelpInfo): string {
  const aliases = help.aliases.length > 0 ? ` (aliases: ${help.aliases.join(", ")})` : "";
  const params = help.usage ? `Usage: ${help.usage}` : "No parameters.";
  return `${help.displayName}${aliases} — ${help.summary} | ${params}`;
}

export function createChatRouter(): ChatRouter {
  const byName = new Map<string, ChatCommandDefinition>();
  const byAdminShortcut = new Map<string, ChatCommandDefinition>();
  const adminSubByName = new Map<string, CommandHelpInfo>();
  const adminSubList: CommandHelpInfo[] = [];
  const definitions: ChatCommandDefinition[] = [];
  let helpHandler: ChatHelpHandler | null = null;

  const emitHelp = async (help: CommandHelpInfo, ctx: ChatCommandContext): Promise<void> => {
    if (helpHandler) {
      await helpHandler(help, ctx);
      return;
    }
    await ctx.reply(defaultFormatHelp(help));
  };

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

  const lookupHelp = (rawQuery: string): CommandHelpInfo | null => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      return null;
    }
    const preferAdmin = trimmed.startsWith("//");
    const stripped = trimmed.replace(/^\/+/, "").trim();
    const parts = stripped.split(/\s+/).filter(Boolean);
    const first = parts[0]?.toLowerCase() ?? "";
    if (!first) {
      return null;
    }
    if (first === "admin" && parts[1]) {
      const sub = parts[1].toLowerCase();
      const shortcut = byAdminShortcut.get(sub);
      if (shortcut) {
        return toCommandHelp(shortcut);
      }
      return adminSubByName.get(sub) ?? null;
    }
    if (preferAdmin) {
      const shortcut = byAdminShortcut.get(first);
      if (shortcut) {
        return toCommandHelp(shortcut);
      }
      const subHelp = adminSubByName.get(first);
      if (subHelp) {
        return subHelp;
      }
    }
    const direct = byName.get(first);
    if (direct) {
      return toCommandHelp(direct);
    }
    return adminSubByName.get(first) ?? null;
  };

  const listHelp = (): readonly CommandHelpInfo[] => {
    const out: CommandHelpInfo[] = [];
    for (const def of definitions) {
      out.push(toCommandHelp(def));
    }
    for (const sub of adminSubList) {
      out.push(sub);
    }
    return out;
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
      if (normalized === "admin" && definition.subcommands) {
        for (const sub of definition.subcommands) {
          const info = toSubcommandHelp(sub);
          adminSubList.push(info);
          adminSubByName.set(sub.name.toLowerCase(), info);
          for (const alias of sub.aliases ?? []) {
            adminSubByName.set(alias.toLowerCase(), info);
          }
        }
      }
    },

    list(): readonly ChatCommandDefinition[] {
      return definitions;
    },

    listHelp,

    lookupHelp,

    setHelpHandler(handler: ChatHelpHandler): void {
      helpHandler = handler;
    },

    parse,

    async dispatch(context): Promise<boolean> {
      const parsed = parse(context.rawText);
      if (!parsed) {
        return false;
      }
      if (parsed.command === "admin" && parsed.args.length > 0) {
        const sub = parsed.args[0]?.toLowerCase() ?? "";
        const rest = parsed.args.slice(1);
        const shortcut = byAdminShortcut.get(sub);
        if (shortcut) {
          const cmdCtx: ChatCommandContext = {
            ...context,
            command: sub,
            args: rest,
          };
          if (rest.length === 1 && isHelpToken(rest[0])) {
            await emitHelp(toCommandHelp(shortcut), cmdCtx);
            return true;
          }
          await shortcut.execute(cmdCtx);
          return true;
        }
        const subHelp = adminSubByName.get(sub);
        if (subHelp && rest.length === 1 && isHelpToken(rest[0])) {
          await emitHelp(subHelp, {
            ...context,
            command: sub,
            args: rest,
          });
          return true;
        }
      }
      const handler = byName.get(parsed.command);
      if (!handler) {
        return false;
      }
      const cmdCtx: ChatCommandContext = {
        ...context,
        command: parsed.command,
        args: parsed.args,
      };
      if (parsed.args.length === 1 && isHelpToken(parsed.args[0])) {
        await emitHelp(toCommandHelp(handler), cmdCtx);
        return true;
      }
      await handler.execute(cmdCtx);
      return true;
    },

    stripFormatting,
  };
}
