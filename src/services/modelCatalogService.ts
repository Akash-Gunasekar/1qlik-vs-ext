import { ModelCatalogEntry } from '../shared/messages';
import models from '../data/models_list.json';

export function getModelCatalog(): ModelCatalogEntry[] {
  return models as ModelCatalogEntry[];
}
