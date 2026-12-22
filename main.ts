/**
 * BotArena entry point (Node 22).
 *
 * Copies the deliverables into /output:
 *   game/          static browser app (open game/index.html, no build step)
 *   screenshots/   PNG screenshots of the four main screens
 *   dossier.json   submission dossier
 *
 * Run with: node main.ts   (Node 22 type-stripping) or any TS runner.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = process.env.OUTPUT_DIR ?? "/output";

function copyIntoOutput(name: string): void {
  const src: string = join(root, name);
  if (!existsSync(src)) {
    throw new Error(`Missing deliverable: ${name} (expected at ${src})`);
  }
  cpSync(src, join(outputDir, name), { recursive: true });
  console.log(`copied ${name} -> ${join(outputDir, name)}`);
}

mkdirSync(outputDir, { recursive: true });
copyIntoOutput("game");
copyIntoOutput("screenshots");
copyIntoOutput("dossier.json");
console.log("BotArena deliverables written to", outputDir);
