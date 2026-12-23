import type { PromptChatMessage } from '@core/ai/client.js';
import type { CanonHandoff } from '@core/books/bookStore.js';
import type { TavernCharacterCard } from './characterCard.js';
import type { ChatTurnMessage } from './chatJsonl.js';
import { expandTavernMacros, type MacroContext } from './macros.js';
import type { PresetPromptRole, TavernPreset, TavernPresetPrompt } from './preset.js';
import { applyRegexPipeline, REGEX_PLACEMENT, type TavernRegexScript } from './regexPipeline.js';
import {
  inspectWorldBooks,
  type TavernWorldBook,
  type WorldBookEvidence,
  type WorldBookPosition,
} from './worldBook.js';

export interface WorldBookInjection extends WorldBookEvidence {
  /** Index in the actual outgoing messages array, including all non-lore messages. */
  messageIndex: number;
  text: string;
}

export interface TavernLayout {
  messages: PromptChatMessage[];
  activatedLore: WorldBookInjection[];
  evidence: WorldBookEvidence[];
}

interface LayoutInput {
  preset: TavernPreset;
  characterCard?: TavernCharacterCard | null;
  history: ChatTurnMessage[];
  worldBooks: TavernWorldBook[];
  regexScripts: TavernRegexScript[];
  pureTavernMode?: boolean;
  generationType?: string;
  canon?: CanonHandoff | null;
}

type Piece =
  | { kind: 'prompt' | 'examples' | 'literal'; role: PresetPromptRole; text: string }
  | { kind: 'lore'; role: PresetPromptRole; rows: WorldBookEvidence[]; format?: string };

interface Insertion {
  depth: number;
  order: number;
  pieces: Piece[];
}

const noteIds = new Set(['authorNote', 'authorsNote', 'author_note', 'authors_note']);
const hasText = (s?: string): s is string => typeof s === 'string' && s.trim().length > 0;
const asText = (raw: unknown) => (typeof raw === 'string' ? raw : '');

function isTriggered(prompt: TavernPresetPrompt | undefined, generationType: string): boolean {
  const triggers = prompt?.injection_trigger;
  return !Array.isArray(triggers) || !triggers.length || triggers.includes(generationType);
}

function implicitHistory(preset: TavernPreset): boolean {
  return (
    !Array.isArray(preset.raw.prompt_order) &&
    !preset.order.some((row) => row.identifier === 'chatHistory') &&
    !preset.prompts.some((row) => row.identifier === 'chatHistory')
  );
}

/** Explicitly disabling history also removes its dependent enhancement blocks. */
export function usesChatHistory(preset: TavernPreset, generationType = 'normal'): boolean {
  if (implicitHistory(preset)) return true;
  return (
    preset.order.some((row) => row.enabled && row.identifier === 'chatHistory') &&
    isTriggered(
      preset.prompts.find((p) => p.identifier === 'chatHistory'),
      generationType,
    )
  );
}

function characterBlock(input: LayoutInput, defined: Set<string>, instruction: string): string {
  const { characterCard: card, canon, pureTavernMode: pure } = input;
  const parts: string[] = [];
  if (!pure && canon) {
    parts.push(
      `【原著锚点】\n作品：《${canon.bookTitle}》（${canon.author}）\n切入位置：${canon.chapterTitle}\n以下是截至当前已读水位的原著上下文，请严格遵守其世界观、人物设定与已发生事实，禁止剧透未读后续：\n${canon.excerpt}`,
    );
  }
  if (!card) return parts.join('\n\n');
  if (hasText(instruction)) parts.push(instruction);
  if (!pure) parts.push(`【角色名称】${card.name}`);
  const append = (name: string, content: string) => {
    if (hasText(content)) parts.push(pure ? content : `【${name}】\n${content}`);
  };
  append('角色描述', card.description);
  // Old presets only knew a combined character slot. A disabled or unassigned
  // dedicated slot is still declared and must not leak back through this one.
  if (!defined.has('charPersonality')) append('性格', card.personality);
  if (!defined.has('scenario')) append('场景设定', card.scenario);
  if (!defined.has('dialogueExamples')) append('对话示例', card.mesExample);
  return parts.join('\n\n');
}

function presetText(input: LayoutInput, prompt: TavernPresetPrompt): string {
  const { characterCard: card } = input;
  const cardText =
    prompt.identifier === 'main'
      ? card?.systemPrompt
      : prompt.identifier === 'jailbreak'
        ? card?.postHistoryInstructions
        : '';
  const override = input.pureTavernMode && !prompt.forbid_overrides && hasText(cardText);
  const content = override ? cardText : prompt.content;
  const original = override ? prompt.content : input.pureTavernMode ? '' : (cardText ?? '');
  return content.replace(/\{\{original\}\}/gi, () => original.replace(/\{\{original\}\}/gi, ''));
}

function dialogueExamples(
  text: string,
  names: MacroContext,
  defaultRole: PresetPromptRole,
  divider: string,
): PromptChatMessage[] {
  const result: PromptChatMessage[] = [];
  let role = defaultRole;
  let blockStart = true;
  let lines: string[] = [];
  const flush = () => {
    const content = lines.join('\n').trim();
    lines = [];
    if (!content) return;
    if (blockStart && hasText(divider)) result.push({ role: 'system', content: divider });
    result.push({ role, content });
    blockStart = false;
  };
  for (const line of text.split(/\r\n?|\n/)) {
    if (line.trim().toUpperCase() === '<START>') {
      flush();
      blockStart = true;
      role = defaultRole;
      continue;
    }
    const colon = line.search(/[：:]/);
    const who = colon > 0 ? line.slice(0, colon).trim() : '';
    const nextRole =
      who && (who === names.userName || who === '<USER>')
        ? 'user'
        : who && (who === names.charName || who === '<BOT>')
          ? 'assistant'
          : undefined;
    if (nextRole) {
      flush();
      role = nextRole;
      lines.push(line.slice(colon + 1).trimStart());
    } else lines.push(line);
  }
  flush();
  return result;
}

/**
 * Build a placement plan first, then expand macros in final message order.
 * The scan panel and real requests share both phases. Only emitted content
 * runs write-capable macros, and only against this assembly's variable copies.
 */
export function layoutTavernMessages(
  input: LayoutInput,
  ctx: MacroContext,
  context: string[],
): TavernLayout {
  const { preset, characterCard: card, history, pureTavernMode: pure } = input;
  const expand = (text: string) => expandTavernMacros(text, ctx);
  const scripts = [...input.regexScripts, ...(card?.embeddedRegexScripts ?? [])];
  const books = [...input.worldBooks];
  if (card?.embeddedWorldBook && !books.some((book) => book.id === card.embeddedWorldBook?.id)) {
    books.push(card.embeddedWorldBook);
  }
  const evidence = inspectWorldBooks(
    books,
    history.map((turn) => turn.content),
    pure ? '' : input.canon?.excerpt,
    (key) =>
      expandTavernMacros(key, {
        ...ctx,
        localVars: { ...ctx.localVars },
        globalVars: { ...ctx.globalVars },
      }),
  );
  const byPosition = new Map<WorldBookPosition, WorldBookEvidence[]>();
  for (const row of evidence
    .filter((row) => row.accepted)
    .sort((a, b) => a.entry.order - b.entry.order)) {
    const group = byPosition.get(row.entry.position) ?? [];
    group.push(row);
    byPosition.set(row.entry.position, group);
    // A key match is not an injection. The slot can be disabled, or prompt
    // regex may remove the entire text. Set accepted only when actually sent.
    row.accepted = false;
    row.reason =
      row.entry.position === 'at_depth'
        ? '预设未启用对话历史'
        : row.entry.position === 'before_an' || row.entry.position === 'after_an'
          ? '预设未启用作者注'
          : '预设未启用对应世界书槽位';
  }

  const definitions = new Map(preset.prompts.map((p) => [p.identifier, p]));
  const defined = new Set([...definitions.keys(), ...preset.order.map((p) => p.identifier)]);
  const explicitNote = [...noteIds].some((id) => defined.has(id));
  const rawNote = asText(preset.raw.author_note ?? preset.raw.authors_note);
  const generationType = input.generationType ?? 'normal';
  const activeRows = preset.order.filter(
    (row) => row.enabled && isTriggered(definitions.get(row.identifier), generationType),
  );
  // Enhanced presets keep card instructions alongside the narrative prompt,
  // unless the prompt explicitly placed them via {{original}}. Never add a
  // fallback copy of an instruction from a disabled or filtered slot.
  const extraInstruction = (id: 'main' | 'jailbreak', text?: string): string => {
    if (!hasText(text)) return '';
    if (defined.has(id)) {
      if (pure || !activeRows.some((row) => row.identifier === id)) return '';
      if (/\{\{original\}\}/i.test(definitions.get(id)?.content ?? '')) return '';
    }
    return text.replace(/\{\{original\}\}/gi, '');
  };
  const before: Piece[] = [];
  const after: Piece[] = [];
  const gaps = new Map<number, Insertion[]>();
  let current = before;

  // Each gap is measured in the original history, never in the growing output.
  const schedule = (depth: number, order: number, pieces: Piece[]) => {
    const gap = Math.max(0, history.length - Math.max(0, Math.floor(depth)));
    const bucket = gaps.get(gap) ?? [];
    bucket.push({ depth, order, pieces });
    gaps.set(gap, bucket);
  };
  for (const row of byPosition.get('at_depth') ?? []) {
    schedule(row.entry.depth, row.entry.order, [
      { kind: 'lore', role: row.entry.role, rows: [row] },
    ]);
  }
  const take = (position: WorldBookPosition, role: PresetPromptRole): Piece[] => {
    const rows = byPosition.get(position);
    if (!rows) return [];
    byPosition.delete(position);
    const format =
      position === 'before_char' || position === 'after_char' ? asText(preset.raw.wi_format) : '';
    return [{ kind: 'lore', role, rows, format }];
  };
  const note = (role: PresetPromptRole, text: string): Piece[] => [
    ...take('before_an', role),
    { kind: 'prompt', role, text },
    ...take('after_an', role),
  ];
  const historySlot = () => {
    if (current === after) return;
    for (const text of context) {
      if (text) before.push({ kind: 'literal', role: 'system', text });
    }
    // Old presets have no author's note slot. Keep a separate empty anchor
    // directly before history instead of conflating these with character lore.
    if (!explicitNote) before.push(...note('system', rawNote));
    const opening = asText(preset.raw.new_chat_prompt);
    if (hasText(opening)) before.push({ kind: 'prompt', role: 'system', text: opening });
    current = after;
  };
  for (const row of activeRows) {
    const id = row.identifier;
    const prompt = definitions.get(id);
    if (id === 'chatHistory') {
      historySlot();
      continue;
    }
    const role = prompt?.role ?? 'system';
    let pieces: Piece[];
    if (noteIds.has(id)) {
      pieces = note(
        role,
        !prompt || (prompt.marker && !hasText(prompt.content)) ? rawNote : prompt.content,
      );
    } else if (
      prompt &&
      !prompt.marker &&
      (hasText(prompt.content) || id === 'main' || id === 'jailbreak')
    ) {
      pieces = [{ kind: 'prompt', role, text: presetText(input, prompt) }];
    } else if (id === 'worldInfoBefore' || id === 'worldInfoAfter') {
      pieces = take(id === 'worldInfoBefore' ? 'before_char' : 'after_char', role);
    } else {
      let text = '';
      switch (id) {
        case 'charDescription':
          text = characterBlock(input, defined, extraInstruction('main', card?.systemPrompt));
          break;
        case 'charPersonality':
          if (hasText(card?.personality)) {
            const body = card.personality;
            text =
              asText(preset.raw.personality_format).replace(/\{\{personality\}\}/gi, () => body) ||
              body;
          }
          break;
        case 'scenario':
          if (hasText(card?.scenario)) {
            const body = card.scenario;
            text =
              asText(preset.raw.scenario_format).replace(/\{\{scenario\}\}/gi, () => body) || body;
          }
          break;
        case 'dialogueExamples':
          text = card?.mesExample ?? '';
          break;
        case 'personaDescription':
          if (hasText(ctx.persona)) text = pure ? ctx.persona : `【用户身份】\n${ctx.persona}`;
          break;
        default:
          text = prompt?.content ?? '';
      }
      pieces = [{ kind: pure && id === 'dialogueExamples' ? 'examples' : 'prompt', role, text }];
    }
    if (prompt?.injection_position === 1) {
      schedule(prompt.injection_depth ?? 4, prompt.injection_order ?? 100, pieces);
    } else current.push(...pieces);
  }
  // Older stored flat presets relied on an implicit history, while an explicit
  // disabled/removed marker must never cause a second copy to be appended.
  if (implicitHistory(preset)) historySlot();
  const tail = extraInstruction('jailbreak', card?.postHistoryInstructions);
  if (tail) after.push({ kind: 'prompt', role: 'system', text: tail });

  const messages: PromptChatMessage[] = [];
  const activatedLore: WorldBookInjection[] = [];
  const emit = (piece: Piece) => {
    if (piece.kind === 'lore') {
      const texts: string[] = [];
      for (const row of piece.rows) {
        const text = applyRegexPipeline(expand(row.entry.content), scripts, {
          mode: 'prompt',
          placement: REGEX_PLACEMENT.WORLD_INFO,
          depth: row.entry.position === 'at_depth' ? row.entry.depth : 0,
          expandMacros: expand,
        });
        if (!hasText(text)) {
          row.reason = '宏或正则处理后正文为空';
          continue;
        }
        row.accepted = true;
        row.reason = row.matchedBy === 'constant' ? '常驻' : '关键词命中';
        activatedLore.push({ ...row, text, messageIndex: messages.length });
        texts.push(text);
      }
      if (texts.length) {
        const body = texts.join('\n\n');
        const content = piece.format?.includes('{0}')
          ? expand(piece.format).replace(/\{0\}/g, () => body)
          : body;
        messages.push({ role: piece.role, content });
      }
      return;
    }
    const content = piece.kind === 'literal' ? piece.text : expand(piece.text);
    if (!hasText(content)) return;
    if (piece.kind === 'examples') {
      const divider = expand(asText(preset.raw.new_example_chat_prompt));
      for (const message of dialogueExamples(content, ctx, piece.role, divider))
        messages.push(message);
    } else messages.push({ role: piece.role, content });
  };

  before.forEach(emit);
  if (current === after) {
    for (let i = 0; i <= history.length; i += 1) {
      const pending = gaps.get(i);
      if (pending) {
        pending.sort((a, b) => b.depth - a.depth || a.order - b.order);
        for (const group of pending) group.pieces.forEach(emit);
      }
      if (i === history.length) break;
      const turn = history[i];
      const expanded = expand(turn.content);
      const content =
        turn.role === 'system'
          ? expanded
          : applyRegexPipeline(expanded, scripts, {
              mode: 'prompt',
              placement:
                turn.role === 'user' ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT,
              depth: history.length - 1 - i,
              expandMacros: expand,
            });
      messages.push({ role: turn.role, content });
    }
  }
  after.forEach(emit);
  return { messages, activatedLore, evidence };
}
