import { AgentId, DefaultAgentAvatarIcon, isDefaultAgentProfileName } from '@shared/agent';

export { usesManagedPresetAvatar } from '@shared/agent/presetAvatar';

import { i18nService } from '../services/i18n';

interface AgentDisplaySource {
  id: string;
  name?: string;
  icon?: string;
  iconCustomized?: boolean;
}

export const isDefaultAgentId = (agentId?: string | null): boolean => {
  return agentId?.trim() === AgentId.Main;
};

export { isDefaultAgentProfileName };

export const getAgentDisplayName = (agent: Pick<AgentDisplaySource, 'id' | 'name'>): string => {
  if (isDefaultAgentProfileName(agent)) {
    return i18nService.t('defaultAgentDisplayName');
  }

  const normalizedName = agent.name?.trim();
  return normalizedName || agent.id;
};

export const getAgentDisplayNameById = (
  agentId: string,
  agents: Array<Pick<AgentDisplaySource, 'id' | 'name'>>,
): string | null => {
  const normalizedAgentId = agentId.trim();
  if (!normalizedAgentId) return null;

  const agent = agents.find((item) => item.id === normalizedAgentId);
  if (agent) return getAgentDisplayName(agent);

  if (isDefaultAgentId(normalizedAgentId)) {
    return i18nService.t('defaultAgentDisplayName');
  }

  return normalizedAgentId;
};

export const shouldUseDefaultAgentIcon = (agent: Pick<AgentDisplaySource, 'id' | 'icon' | 'iconCustomized'>): boolean => {
  const icon = agent.icon?.trim();
  // Older clients also persisted the default as an explicit avatar key.
  return isDefaultAgentId(agent.id) && (!icon || (!agent.iconCustomized && icon === DefaultAgentAvatarIcon));
};

export const getAgentAvatarValue = (agent: Pick<AgentDisplaySource, 'id' | 'icon' | 'iconCustomized'>): string => {
  return shouldUseDefaultAgentIcon(agent) ? '' : agent.icon ?? '';
};
