import { createExpertCatalogFixture } from '@shared/agent/expertCatalogFixture';
import type { ExpertCatalog, PresetAgent } from '@shared/agent/presets';
import { describe, expect, test } from 'vitest';

import { filterExperts } from './catalog';
import { buildPlazaCatalog } from './scenarioPresentation';

function makeCatalog(): ExpertCatalog {
  const fixture = createExpertCatalogFixture();
  const expert = (id: string, category: string): PresetAgent => ({
    ...fixture.experts[0], id, name: id, category,
  });
  const experts = [
    expert('fund', 'finance'), expert('writer', 'office'), expert('hidden', 'research'),
    expert('lesson', 'learning'), expert('study', 'learning'), expert('app', 'engineering'),
    expert('paper', 'learning'), expert('quiz', 'learning'), expert('future', 'new-category'),
  ];
  return {
    ...fixture,
    experts,
    categories: Array.from(new Set(experts.map(item => item.category)), id => ({
      id, label: { zh: id, en: id },
    })),
    scenarios: [
      { ...fixture.scenarios[0], id: 'build', expertIds: ['app'] },
      { ...fixture.scenarios[0], id: 'other', expertIds: ['hidden'] },
      { ...fixture.scenarios[0], id: 'learning', expertIds: ['paper', 'hidden', 'writer', 'lesson'] },
    ],
  };
}

describe('expert plaza catalog', () => {
  test('uses one ordered set of categories for featured cards and filters without changing the source', () => {
    const source = makeCatalog();
    const original = structuredClone(source);
    const result = buildPlazaCatalog(source);

    expect(result.categories.map(item => [item.id, item.scenarioId, item.titleKey])).toEqual([
      ['office', 'office', 'expertScenarioOffice'],
      ['learning', 'learning', 'expertScenarioLearning'],
      ['engineering', 'build', 'expertScenarioBuild'],
      ['finance', 'finance', 'expertScenarioFinance'],
    ]);
    expect(result.version).toBe(source.version);
    expect(result.experts.map(item => item.id)).toEqual(['fund', 'writer', 'lesson', 'study', 'app', 'paper', 'quiz']);
    expect(source).toEqual(original);
  });

  test('keeps ranked picks from the same category and fills up to three unique places in feed order', () => {
    const { categories } = buildPlazaCatalog(makeCatalog());
    expect(categories.map(item => item.featured.map(expert => expert.id))).toEqual([
      ['writer'], ['paper', 'lesson', 'study'], ['app'], ['fund'],
    ]);
  });

  test('all, search and shared tags exclude hidden experts even when already installed', () => {
    const source = makeCatalog();
    source.experts = source.experts.map(item => ({ ...item, installed: true }));
    const { experts } = buildPlazaCatalog(source);
    expect(filterExperts(experts, 'hidden', null, null)).toEqual([]);
    expect(filterExperts(experts, 'future', null, null)).toEqual([]);
    expect(filterExperts(experts, '', null, source.experts[0].tags[0].zh)).toEqual(experts);
    expect(filterExperts(experts, '', 'engineering', null).map(item => item.id)).toEqual(['app']);
  });

  test('drops empty categories on refresh and never falls back to the full catalog', () => {
    const source = makeCatalog();
    source.experts = source.experts.filter(item => item.category !== 'learning');
    expect(buildPlazaCatalog(source).categories.map(item => item.id)).toEqual(['office', 'engineering', 'finance']);
    source.experts = source.experts.filter(item => item.category === 'research');
    expect(buildPlazaCatalog(source)).toMatchObject({ categories: [], experts: [] });
  });
});
