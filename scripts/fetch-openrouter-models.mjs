import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = path.join(__dirname, '..', 'src', 'data', 'openrouter-models.json');

async function fetchOpenRouterModels() {
  const response = await fetch('https://openrouter.ai/api/v1/models');
  if (!response.ok) {
    throw new Error(`OpenRouter request failed: ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  return data.data;
}

function simplify(models) {
  return models.map((m) => ({
    id: m.id,
    provider: m.id.split('/')[0],
    name: m.name,
    contextLength: m.context_length ?? null,
    promptPrice: m.pricing?.prompt ?? null,
    completionPrice: m.pricing?.completion ?? null,
    supportsTools: m.supported_parameters?.includes('tools') ?? false,
    modality: m.architecture?.modality ?? null,
  }));
}

async function main() {
  const models = simplify(await fetchOpenRouterModels());
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(models, null, 2));
  console.log(`Saved ${models.length} models to ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
