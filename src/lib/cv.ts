import fs from 'node:fs';
import { cv } from '../config/site.config';

// The CV link shows only once the PDF is really in public/cv/ (no broken link).
export const cvHref: string | null = fs.existsSync(`./public/cv/${cv.file}`)
  ? `/cv/${cv.file}`
  : null;
