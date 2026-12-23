export interface Inspection {
  theme: string;
  name: string;
  width: number;
  height: number;
  footer: number;
  small: string[];
  spill: unknown[];
}
export interface Driver {
  step: (method: string, ...args: unknown[]) => Promise<unknown>;
}
export function workshopDriver(evaluate: (expression: string) => Promise<unknown>): Promise<Driver>;
export function seedWorkshop(driver: Driver): Promise<void>;
export function reviewEmptyWorkshop(
  driver: Driver,
  shoot: (name: string, state: Inspection) => Promise<void>,
): Promise<Inspection[]>;
export function reviewWorkshop(
  driver: Driver,
  shoot: (name: string, state: Inspection) => Promise<void>,
): Promise<Inspection[]>;
