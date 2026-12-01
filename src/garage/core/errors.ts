/*
 * Errors shared between the tiny entry (index.ts) and the lazy game chunk.
 * No three.js here: index.ts must stay light.
 */

/** The browser could not give us a usable WebGL 2 renderer. */
export class RendererUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RendererUnavailableError';
  }
}

/** By name, so it still matches if the class ever ends up in two chunks. */
export function isRendererUnavailable(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: unknown }).name === 'RendererUnavailableError'
  );
}
