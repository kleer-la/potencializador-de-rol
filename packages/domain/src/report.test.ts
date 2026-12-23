import { describe, expect, it } from 'vitest';
import { averagePercent, groupDistribution, participantDistribution, type ReportFrame } from './report.ts';

const frame: ReportFrame = {
  levels: [
    { id: 'l0', position: 0, name: 'Inicial' },
    { id: 'l1', position: 1, name: 'Principiante' },
    { id: 'l2', position: 2, name: 'Competente' },
  ],
  dimensions: [
    { id: 'd1', name: 'Entender' },
    { id: 'd2', name: 'Descubrir' },
  ],
  capabilities: [
    { id: 'c1', dimensionId: 'd1', statement: 'Escucha', own: false },
    { id: 'c2', dimensionId: 'd1', statement: 'Pregunta', own: false },
    { id: 'c3', dimensionId: 'd2', statement: 'Explora', own: false },
    { id: 'own', dimensionId: 'd2', statement: 'Propia', own: true },
  ],
};

const counts = (l0: number, l1: number, l2: number, unplaced: number) => ({
  levels: [
    { position: 0, name: 'Inicial', count: l0 },
    { position: 1, name: 'Principiante', count: l1 },
    { position: 2, name: 'Competente', count: l2 },
  ],
  unplaced,
});

describe('participantDistribution', () => {
  it('counts the levels of each dimension at the baseline and today, and gives each capability its two levels', () => {
    const distribution = participantDistribution(frame, [
      { capabilityId: 'c1', baseline: { levelId: 'l0' }, todayLevelId: 'l1' },
      { capabilityId: 'c2', baseline: { levelId: 'l1' }, todayLevelId: 'l1' },
      { capabilityId: 'c3', baseline: null, todayLevelId: null },
    ]);

    expect(distribution.byDimension).toEqual([
      { dimension: 'Entender', baseline: counts(1, 1, 0, 0), today: counts(0, 2, 0, 0) },
      { dimension: 'Descubrir', baseline: counts(0, 0, 0, 0), today: counts(0, 0, 0, 1) },
    ]);
    expect(distribution.byCapability).toEqual([
      {
        dimension: 'Entender',
        capability: 'Escucha',
        baseline: { position: 0, name: 'Inicial' },
        today: { position: 1, name: 'Principiante' },
      },
      {
        dimension: 'Entender',
        capability: 'Pregunta',
        baseline: { position: 1, name: 'Principiante' },
        today: { position: 1, name: 'Principiante' },
      },
      { dimension: 'Descubrir', capability: 'Explora', baseline: null, today: 'unplaced' },
    ]);
  });

  it('tells a capability unplaced at the baseline from one that is not in the baseline', () => {
    const distribution = participantDistribution(frame, [
      { capabilityId: 'c1', baseline: { levelId: null }, todayLevelId: 'l2' },
    ]);

    expect(distribution.byDimension[0]).toEqual({
      dimension: 'Entender',
      baseline: counts(0, 0, 0, 1),
      today: counts(0, 0, 1, 0),
    });
    expect(distribution.byCapability[0]).toMatchObject({ baseline: 'unplaced', today: { position: 2 } });
  });

  it('follows the map order whatever order the placements come in', () => {
    const distribution = participantDistribution(frame, [
      { capabilityId: 'c3', baseline: null, todayLevelId: 'l0' },
      { capabilityId: 'c1', baseline: null, todayLevelId: 'l0' },
    ]);

    expect(distribution.byCapability.map((entry) => entry.capability)).toEqual(['Escucha', 'Explora']);
  });
});

describe('groupDistribution', () => {
  const ana = [
    { capabilityId: 'c1', baseline: { levelId: 'l0' }, todayLevelId: 'l1' },
    { capabilityId: 'own', baseline: { levelId: 'l1' }, todayLevelId: 'l2' },
  ];
  const beto = [
    { capabilityId: 'c1', baseline: { levelId: 'l1' }, todayLevelId: 'l1' },
    { capabilityId: 'c3', baseline: { levelId: 'l0' }, todayLevelId: null },
  ];

  it('sums the dimensions over the participants, own capabilities included', () => {
    const distribution = groupDistribution(frame, [ana, beto]);

    expect(distribution.byDimension).toEqual([
      { dimension: 'Entender', baseline: counts(1, 1, 0, 0), today: counts(0, 2, 0, 0) },
      { dimension: 'Descubrir', baseline: counts(1, 1, 0, 0), today: counts(0, 0, 1, 1) },
    ]);
  });

  it('counts per map capability how many participants have it at each level, leaving own capabilities out', () => {
    const distribution = groupDistribution(frame, [ana, beto]);

    expect(distribution.byCapability).toEqual([
      { dimension: 'Entender', capability: 'Escucha', participants: 2, baseline: counts(1, 1, 0, 0), today: counts(0, 2, 0, 0) },
      { dimension: 'Descubrir', capability: 'Explora', participants: 1, baseline: counts(1, 0, 0, 0), today: counts(0, 0, 0, 1) },
    ]);
  });
});

describe('averagePercent', () => {
  it('averages the percents and leaves out participants without one', () => {
    expect(averagePercent([10, null, 30])).toEqual({ average: 20, counted: 2 });
  });

  it('has no average when nobody has a percent', () => {
    expect(averagePercent([null])).toEqual({ average: null, counted: 0 });
    expect(averagePercent([])).toEqual({ average: null, counted: 0 });
  });
});
