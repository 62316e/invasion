export interface ChatCommandContext {
  readonly serverId: string;
  readonly login: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly rawText: string;
  reply(message: string): Promise<void>;
  broadcast(message: string): Promise<void>;
}

export interface ChatSubcommandHelp {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly summary: string;
  readonly usage?: string;
}

export interface CommandHelpInfo {
  readonly displayName: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly summary: string;
  readonly usage: string | null;
  readonly isAdmin: boolean;
}

export type ChatHelpHandler = (
  help: CommandHelpInfo,
  context: ChatCommandContext
) => Promise<void> | void;

export interface ChatCommandDefinition {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly adminShortcut?: boolean;
  readonly summary: string;
  readonly usage?: string;
  readonly subcommands?: readonly ChatSubcommandHelp[];
  execute(context: ChatCommandContext): Promise<void> | void;
}

export interface ParsedCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export interface ChatRouter {
  register(definition: ChatCommandDefinition): void;
  list(): readonly ChatCommandDefinition[];
  listHelp(): readonly CommandHelpInfo[];
  lookupHelp(query: string): CommandHelpInfo | null;
  setHelpHandler(handler: ChatHelpHandler): void;
  parse(text: string): ParsedCommand | null;
  dispatch(context: Omit<ChatCommandContext, "command" | "args">): Promise<boolean>;
  stripFormatting(text: string): string;
}
