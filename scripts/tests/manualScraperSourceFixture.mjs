import fs from 'node:fs';
import { appSourceFolder, appSourcePath } from '../lib/app-source.mjs';

// The manual scraper is an entry file plus a folder of cohesive modules. A
// NEGATIVE source assertion (text that must appear nowhere in the scraper) has
// to scan all of them; a positive one reads the single file that holds the text.
export function readManualScraperSources() {
  const files = [appSourcePath('electron/ipc/browser/manualScraper.js'), ...appSourceFolder('electron/ipc/browser/manualScraper')];
  return files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}
