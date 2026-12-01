import type { Feature } from './api.ts';
import { inspectFeature } from './inspect.ts';
import { storyFeature } from './story.ts';

/** Features of the current milestone, installed in order. */
export const FEATURES: readonly Feature[] = [inspectFeature, storyFeature];
