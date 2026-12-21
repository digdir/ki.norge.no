import { describe, expect, test } from 'vitest';
import { partTitle, sortSteps, type VeiledningGuide, type VeiledningSteg } from './umbraco';

function guideWithParts(stegGruppeTittler?: string): VeiledningGuide {
  return { id: 'g', documentId: 'g', tittel: 'G', slug: 'g', stegGruppeTittler, createdAt: '', updatedAt: '', publishedAt: '', locale: 'nb-NO' };
}

function stepAt(id: string, steg: number, understeg: number): VeiledningSteg {
  return { id, documentId: id, tittel: id, slug: id, guideSlug: 'g', steg, understeg, createdAt: '', updatedAt: '', publishedAt: '', locale: 'nb-NO' };
}

describe('partTitle', () => {
  test('is the line of the guide\'s part titles for the part, trimmed', () => {
    expect(partTitle(guideWithParts('Forberede\n  Gjennomføre  \nFølge opp'), 2)).toBe('Gjennomføre');
  });

  test('is "Steg n" when the guide has no title for the part', () => {
    expect(partTitle(guideWithParts('Forberede\n\n'), 2)).toBe('Steg 2');
    expect(partTitle(guideWithParts('Forberede'), 3)).toBe('Steg 3');
    expect(partTitle(guideWithParts(undefined), 1)).toBe('Steg 1');
  });
});

describe('sortSteps', () => {
  test('orders by part, then by step within the part', () => {
    const sorted = sortSteps([stepAt('c', 2, 1), stepAt('b', 1, 2), stepAt('a', 1, 1)]);

    expect(sorted.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });
});
