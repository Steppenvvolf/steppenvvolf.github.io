import type { Feature } from './api.ts';
import { inspectFeature } from './inspect.ts';
import { storyFeature } from './story.ts';
import { bottlesFeature } from './bottles.ts';
import { oilFeature } from './oil.ts';
import { washFeature } from './wash.ts';
import { finalDriveFeature } from './finaldrive.ts';
import { safetyFeature } from './safety.ts';
import { airFeature } from './air.ts';
import { plugsFeature } from './plugs.ts';
import { dryFeature } from './dry.ts';
import { departFeature } from './depart.ts';
import { equipFeature } from './equip.ts';
import { packFeature } from './pack.ts';
import { routeFeature } from './route.ts';
import { toolCartFeature } from './toolcart.ts';
import { ballsFeature } from './balls.ts';

/** Features of the current milestone, installed in order. */
export const FEATURES: readonly Feature[] = [inspectFeature, storyFeature, bottlesFeature, oilFeature, washFeature, dryFeature, airFeature, plugsFeature, finalDriveFeature, safetyFeature, equipFeature, packFeature, routeFeature, toolCartFeature, ballsFeature, departFeature];
