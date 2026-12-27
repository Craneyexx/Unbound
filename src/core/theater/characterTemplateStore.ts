/**
 * Stage 7A — Reusable Protagonist Card Template Store (Pure TS).
 *
 * Allows players to save, browse, apply, and delete protagonist build templates
 * across books and sessions via `StoragePort`.
 */

import type { StoragePort } from '@core/ports/index.js';
import {
  createBalancedAttributes,
  createDefaultOpeningCompanion,
  createDefaultPersonalityCompass,
  type ProtagonistBuildProfile,
} from './characterBuild.js';

export interface ProtagonistTemplate {
  id: string;
  label: string;
  profile: ProtagonistBuildProfile;
  createdAt: number;
  updatedAt: number;
}

const COLLECTION = 'protagonist_templates';

function normalizeTemplate(raw: unknown): ProtagonistTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const profileRaw = obj.profile as Partial<ProtagonistBuildProfile> | undefined;
  if (!id || !profileRaw || typeof profileRaw !== 'object') return null;
  const name = typeof profileRaw.name === 'string' ? profileRaw.name : '';
  const profile: ProtagonistBuildProfile = {
    roleKind: profileRaw.roleKind === 'canon' ? 'canon' : 'original',
    name,
    gender: typeof profileRaw.gender === 'string' ? profileRaw.gender : '',
    age: typeof profileRaw.age === 'string' ? profileRaw.age : '',
    appearanceNote: typeof profileRaw.appearanceNote === 'string' ? profileRaw.appearanceNote : '',
    initialRelationship:
      typeof profileRaw.initialRelationship === 'string' ? profileRaw.initialRelationship : '',
    worldGenre: typeof profileRaw.worldGenre === 'string' ? profileRaw.worldGenre : '',
    race: typeof profileRaw.race === 'string' ? profileRaw.race : '',
    origin: typeof profileRaw.origin === 'string' ? profileRaw.origin : '',
    identity: typeof profileRaw.identity === 'string' ? profileRaw.identity : '',
    personalityNote: typeof profileRaw.personalityNote === 'string' ? profileRaw.personalityNote : '',
    background: typeof profileRaw.background === 'string' ? profileRaw.background : '',
    entryHook: typeof profileRaw.entryHook === 'string' ? profileRaw.entryHook : '',
    difficulty:
      profileRaw.difficulty === 'hard' ||
      profileRaw.difficulty === 'normal' ||
      profileRaw.difficulty === 'breeze' ||
      profileRaw.difficulty === 'unlimited'
        ? profileRaw.difficulty
        : 'normal',
    attributes: profileRaw.attributes?.scores ? profileRaw.attributes : createBalancedAttributes(),
    realm: profileRaw.realm ?? null,
    pickedTraits: Array.isArray(profileRaw.pickedTraits) ? profileRaw.pickedTraits : [],
    rolledTraits: Array.isArray(profileRaw.rolledTraits) ? profileRaw.rolledTraits : [],
    pickedKeepsakes: Array.isArray(profileRaw.pickedKeepsakes) ? profileRaw.pickedKeepsakes : [],
    rolledKeepsakes: Array.isArray(profileRaw.rolledKeepsakes) ? profileRaw.rolledKeepsakes : [],
    rollTicketsSpent:
      typeof profileRaw.rollTicketsSpent === 'number' ? profileRaw.rollTicketsSpent : 0,
    misfortuneCompensation:
      typeof profileRaw.misfortuneCompensation === 'number'
        ? profileRaw.misfortuneCompensation
        : 0,
    personalityCompass: profileRaw.personalityCompass?.axes
      ? profileRaw.personalityCompass
      : createDefaultPersonalityCompass(),
    companion: profileRaw.companion ? { ...createDefaultOpeningCompanion(), ...profileRaw.companion } : null,
    portraitFilePath:
      typeof profileRaw.portraitFilePath === 'string' && profileRaw.portraitFilePath.trim()
        ? profileRaw.portraitFilePath.trim()
        : null,
    extra: profileRaw.extra,
  };
  const now = Date.now();
  return {
    id,
    label: (typeof obj.label === 'string' && obj.label.trim()) || name || '未命名主角模板',
    profile,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now,
  };
}

export class CharacterTemplateStore {
  constructor(private readonly storage: StoragePort) {}

  async listTemplates(): Promise<ProtagonistTemplate[]> {
    const rows = await this.storage.list(COLLECTION);
    return rows
      .map((r) => normalizeTemplate(r.payload))
      .filter((item): item is ProtagonistTemplate => item !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async saveTemplate(
    profile: ProtagonistBuildProfile,
    options?: { id?: string; label?: string },
  ): Promise<ProtagonistTemplate> {
    const now = Date.now();
    const id = options?.id || `tpl_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = options?.id ? await this.storage.get(COLLECTION, options.id) : null;
    const prevCreated =
      typeof (existing?.payload as { createdAt?: unknown } | undefined)?.createdAt === 'number'
        ? (existing!.payload as { createdAt: number }).createdAt
        : now;
    const template: ProtagonistTemplate = {
      id,
      label: options?.label?.trim() || profile.name.trim() || '主角模板',
      profile,
      createdAt: prevCreated,
      updatedAt: now,
    };
    await this.storage.put(COLLECTION, id, template as unknown as Record<string, unknown>);
    return template;
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.storage.remove(COLLECTION, id);
  }
}
