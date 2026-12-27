/**
 * ReadingAndCraftSettings (Stage 6E) — Module 2: "阅读与空间手感".
 *
 * Consolidates independent Reading Defaults (4 eye-care paper themes, typography sliders,
 * TXT/EPUB habits) together with 3D Sanctuary Performance Mode (`精雕 3D / 轻量静雅`),
 * Haptics, Procedural Foley Sound, Reduced Motion, and the 4-instrument Audition Desk.
 */

import type { SettingsViewProps } from './SettingsView.js';
import { FeedbackSettings } from './FeedbackSettings.js';
import { ReaderDefaultsSettings } from './ReaderDefaultsSettings.js';

export function ReadingAndCraftSettings(props: SettingsViewProps) {
  return (
    <div className="pref-groups" data-testid="reading-craft-section">
      <FeedbackSettings />
      <ReaderDefaultsSettings {...props} />
    </div>
  );
}
