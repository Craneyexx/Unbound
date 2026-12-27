/**
 * Stage 7B — Multi-Persona Management & Per-Session Binding Store (Pure TS).
 *
 * Allows players to maintain multiple player identities (Personas) and quick-switch
 * which identity is active for the current session/branch without mutating other branches.
 * Zero React/DOM/Capacitor imports and zero arbitrary business caps.
 */

import type { StoragePort } from '@core/ports/index.js';
import type { TheaterSession } from './sessionStore.js';

export interface UserPersona {
  id: string;
  name: string;
  title: string;
  description: string;
  appearance: string;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SavePersonaInput {
  id?: string;
  name: string;
  title?: string;
  description?: string;
  appearance?: string;
  isDefault?: boolean;
}

const COLLECTION = 'user_personas';

function normalizePersona(raw: unknown): UserPersona | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!id || !name) return null;
  const now = Date.now();
  return {
    id,
    name,
    title: typeof obj.title === 'string' ? obj.title.trim() : '',
    description: typeof obj.description === 'string' ? obj.description.trim() : '',
    appearance: typeof obj.appearance === 'string' ? obj.appearance.trim() : '',
    isDefault: obj.isDefault === true,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now,
  };
}

/**
 * Formats a UserPersona into the `session.persona` prompt string (compatible with `{{persona}}`).
 */
export function formatPersonaPromptText(
  persona: Pick<UserPersona, 'title' | 'description' | 'appearance'>,
): string {
  const parts: string[] = [];
  if (persona.title.trim()) parts.push(`身份：${persona.title.trim()}`);
  if (persona.description.trim()) parts.push(persona.description.trim());
  if (persona.appearance.trim()) parts.push(`外貌：${persona.appearance.trim()}`);
  return parts.join('\n');
}

/**
 * Applies a saved persona to a single TheaterSession (strictly isolated to this branch).
 * Does not erase an existing 7A protagonistProfile.
 */
export function applyPersonaToSession(
  session: TheaterSession,
  persona: UserPersona,
): TheaterSession {
  const personaText = formatPersonaPromptText(persona);
  return {
    ...session,
    activePersonaId: persona.id,
    userName: persona.name,
    persona: personaText,
  };
}

/**
 * Detaches a session from a saved Persona ID while keeping its current editable name/persona text.
 */
export function unbindSessionPersona(session: TheaterSession): TheaterSession {
  return {
    ...session,
    activePersonaId: null,
  };
}

export class PersonaStore {
  constructor(private readonly storage: StoragePort) {}

  async listPersonas(): Promise<UserPersona[]> {
    const rows = await this.storage.list(COLLECTION);
    return rows
      .map((r) => normalizePersona(r.payload))
      .filter((item): item is UserPersona => item !== null)
      .sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }

  async getDefaultPersona(): Promise<UserPersona | null> {
    const all = await this.listPersonas();
    return all.find((p) => p.isDefault) ?? null;
  }

  async savePersona(input: SavePersonaInput): Promise<UserPersona> {
    const name = input.name.trim();
    if (!name) {
      throw new Error('请填写玩家身份名称。');
    }
    const existingList = await this.listPersonas();
    const existing = input.id ? existingList.find((p) => p.id === input.id) : undefined;
    const now = Date.now();
    const id = existing?.id ?? input.id?.trim() ?? `persona_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const isDefault = input.isDefault ?? existing?.isDefault ?? false;

    if (isDefault) {
      for (const other of existingList) {
        if (other.id !== id && other.isDefault) {
          const cleared: UserPersona = { ...other, isDefault: false };
          await this.storage.put(
            COLLECTION,
            cleared.id,
            cleared as unknown as Record<string, unknown>,
          );
        }
      }
    }

    const record: UserPersona = {
      id,
      name,
      title: (input.title ?? existing?.title ?? '').trim(),
      description: (input.description ?? existing?.description ?? '').trim(),
      appearance: (input.appearance ?? existing?.appearance ?? '').trim(),
      isDefault,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await this.storage.put(COLLECTION, id, record as unknown as Record<string, unknown>);
    return record;
  }

  async setDefaultPersona(id: string | null): Promise<void> {
    const all = await this.listPersonas();
    for (const item of all) {
      const shouldBeDefault = id !== null && item.id === id;
      if (item.isDefault !== shouldBeDefault) {
        const updated: UserPersona = { ...item, isDefault: shouldBeDefault };
        await this.storage.put(
          COLLECTION,
          updated.id,
          updated as unknown as Record<string, unknown>,
        );
      }
    }
  }

  async deletePersona(id: string): Promise<void> {
    await this.storage.remove(COLLECTION, id);
  }
}
