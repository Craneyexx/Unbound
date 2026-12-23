export const note:string, answer:string, action:string;
export function embeddings(input:string[]):unknown;
export function settingsWalk(evaluate:(script:string)=>Promise<unknown>,endpoint:string,
  capture:(name:string)=>Promise<void>,reload:()=>Promise<void>):Promise<unknown[]>;
