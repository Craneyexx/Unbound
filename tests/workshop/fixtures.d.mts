export const character: {
  spec: string;
  data: {
    name: string;
    first_mes: string;
    alternate_greetings: string[];
    [extension: string]: unknown;
  };
};
export function portraitCard(): Buffer;
export const rules: Record<string, unknown>[];
export const lore: Record<string, unknown>;
export const reply: Record<string, unknown>;
export const bankText: string;
export const sample: string;
export const traceSample: string;
export const textBook: string;
