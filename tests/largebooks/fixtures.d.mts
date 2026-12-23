export function makeSample(format: 'txt' | 'epub', probe?: string): {
  bytes: Buffer; title: string; type: string; lastTitle: string;
};
