export function stressBook(options: {
  format: 'txt' | 'epub';
  evaluate: (expression: string) => Promise<unknown>;
  reload: () => Promise<void>;
  capture: (name: string) => Promise<void>;
  importFile: (name: string, mimeType: string, buffer: Buffer) => Promise<void>;
  digest: (format: string) => Promise<string>;
}): Promise<Record<string, unknown>>;
