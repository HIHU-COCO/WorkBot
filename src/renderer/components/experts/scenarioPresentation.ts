import { type ExpertCatalog, ExpertScenarioAccent, type PresetAgent } from '@shared/agent/presets';

import analyticsArtwork from '../../assets/expert-scenarios/industry/analytics.webp';
import developmentArtwork from '../../assets/expert-scenarios/industry/development.webp';
import documentsArtwork from '../../assets/expert-scenarios/industry/documents.webp';
import educationArtwork from '../../assets/expert-scenarios/industry/education.webp';

// Category IDs drive discovery. The feed uses a separate scenario ID for its featured rankings.
const PLAZA_CATEGORIES = [
  { id: 'office', scenarioId: 'office', titleKey: 'expertScenarioOffice', artwork: documentsArtwork, accent: ExpertScenarioAccent.Sky },
  { id: 'learning', scenarioId: 'learning', titleKey: 'expertScenarioLearning', artwork: educationArtwork, accent: ExpertScenarioAccent.Amber },
  { id: 'engineering', scenarioId: 'build', titleKey: 'expertScenarioBuild', artwork: developmentArtwork, accent: ExpertScenarioAccent.Blue },
  { id: 'finance', scenarioId: 'finance', titleKey: 'expertScenarioFinance', artwork: analyticsArtwork, accent: ExpertScenarioAccent.Indigo },
] as const;

const FEATURED_PER_CATEGORY = 3;

/** Keep the complete catalog available to installed agents and their update checks. */
export function buildPlazaCatalog(catalog: ExpertCatalog) {
  const experts = catalog.experts.filter(expert => PLAZA_CATEGORIES.some(item => item.id === expert.category));
  const categories = PLAZA_CATEGORIES.flatMap(category => {
    const members = experts.filter(expert => expert.category === category.id);
    if (!members.length) return [];
    const scenario = catalog.scenarios.find(item => item.id === category.scenarioId);
    // Remote picks can cross categories. Fill gaps from this category in catalog order.
    const byId = new Map(members.map(expert => [expert.id, expert]));
    const ranked = new Set([...(scenario?.expertIds ?? []), ...byId.keys()]);
    const featured = Array.from(ranked, id => byId.get(id))
      .filter((expert): expert is PresetAgent => !!expert)
      .slice(0, FEATURED_PER_CATEGORY);
    return [{ ...category, accent: scenario?.accent ?? category.accent, featured }];
  });
  return { version: catalog.version, categories, experts };
}

export type PlazaCatalog = ReturnType<typeof buildPlazaCatalog>;
