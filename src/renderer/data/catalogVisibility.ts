import { ENABLE_PKULAW_UI } from '../../shared/featureFlags';
import { McpManagedProvider } from '../../shared/mcp/constants';
import type { Skill } from '../types/skill';

// PKULaw uses the same catalog ID for the connector and the bundled skill.
export function isCatalogIdVisible(id: string | undefined): boolean {
  return ENABLE_PKULAW_UI || id !== McpManagedProvider.Pkulaw;
}

export function isInstalledSkillVisible(skill: Pick<Skill, 'id' | 'isBuiltIn'>): boolean {
  return !skill.isBuiltIn || isCatalogIdVisible(skill.id);
}
