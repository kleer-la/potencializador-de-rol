// Figures of the program report read through MCP: level distributions and the group's
// average progress. Conceptual base: section 5.1 (invariant 9). Counts of capabilities per
// level are not a score, so they never rank people.

export type ReportFrame = {
  /** The map's scale, in any order; shown by position. */
  levels: readonly { id: string; position: number; name: string }[];
  /** The map's dimensions, in map order. */
  dimensions: readonly { id: string; name: string }[];
  /** Map capabilities and boards' own ones, in map order. */
  capabilities: readonly { id: string; dimensionId: string; statement: string; own: boolean }[];
};

/** A capability of one board: its baseline entry (null when it has none) and its level today (null when unplaced). */
export type ReportPlacement = {
  capabilityId: string;
  baseline: { levelId: string | null } | null;
  todayLevelId: string | null;
};

export type LevelCounts = { levels: { position: number; name: string; count: number }[]; unplaced: number };

/** A level, `'unplaced'`, or null when the capability is not in the baseline. */
export type ReportLevel = { position: number; name: string } | 'unplaced' | null;

type Moment = 'baseline' | 'today';

const levelOf = (placement: ReportPlacement, moment: Moment): string | null | undefined =>
  moment === 'today' ? placement.todayLevelId : placement.baseline === null ? undefined : placement.baseline.levelId;

function scaleOf(frame: ReportFrame) {
  return [...frame.levels].sort((a, b) => a.position - b.position);
}

function countLevels(frame: ReportFrame, placements: readonly ReportPlacement[], moment: Moment): LevelCounts {
  const counts: LevelCounts = {
    levels: scaleOf(frame).map((level) => ({ position: level.position, name: level.name, count: 0 })),
    unplaced: 0,
  };
  const positionOf = new Map(frame.levels.map((level) => [level.id, level.position]));
  for (const placement of placements) {
    const levelId = levelOf(placement, moment);
    if (levelId === undefined) continue;
    const position = levelId === null ? undefined : positionOf.get(levelId);
    const slot = counts.levels.find((level) => level.position === position);
    if (slot === undefined) counts.unplaced += 1;
    else slot.count += 1;
  }
  return counts;
}

function byDimension(frame: ReportFrame, placements: readonly ReportPlacement[]) {
  const dimensionOf = new Map(frame.capabilities.map((capability) => [capability.id, capability.dimensionId]));
  return frame.dimensions.map((dimension) => {
    const inDimension = placements.filter((placement) => dimensionOf.get(placement.capabilityId) === dimension.id);
    return {
      dimension: dimension.name,
      baseline: countLevels(frame, inDimension, 'baseline'),
      today: countLevels(frame, inDimension, 'today'),
    };
  });
}

/** One participant: per dimension, how many capabilities sit at each level; per capability, its two levels. */
export function participantDistribution(frame: ReportFrame, placements: readonly ReportPlacement[]) {
  const dimensionName = new Map(frame.dimensions.map((dimension) => [dimension.id, dimension.name]));
  const levelById = new Map(frame.levels.map((level) => [level.id, { position: level.position, name: level.name }]));
  const label = (levelId: string | null | undefined): ReportLevel =>
    levelId === undefined ? null : levelId === null ? 'unplaced' : (levelById.get(levelId) ?? 'unplaced');
  const placementOf = new Map(placements.map((placement) => [placement.capabilityId, placement]));

  return {
    byDimension: byDimension(frame, placements),
    byCapability: frame.capabilities.flatMap((capability) => {
      const placement = placementOf.get(capability.id);
      if (placement === undefined) return [];
      return [
        {
          dimension: dimensionName.get(capability.dimensionId) ?? '',
          capability: capability.statement,
          baseline: label(levelOf(placement, 'baseline')),
          today: label(levelOf(placement, 'today')),
        },
      ];
    }),
  };
}

/**
 * The group: dimensions summed over the participants, and per map capability how many
 * participants have it at each level. A board's own capability exists on that board only,
 * so it counts in its dimension but has no line of its own.
 */
export function groupDistribution(frame: ReportFrame, participants: readonly (readonly ReportPlacement[])[]) {
  const dimensionName = new Map(frame.dimensions.map((dimension) => [dimension.id, dimension.name]));
  const all = participants.flat();
  return {
    byDimension: byDimension(frame, all),
    byCapability: frame.capabilities
      .filter((capability) => !capability.own)
      .flatMap((capability) => {
        const holders = all.filter((placement) => placement.capabilityId === capability.id);
        if (holders.length === 0) return [];
        return [
          {
            dimension: dimensionName.get(capability.dimensionId) ?? '',
            capability: capability.statement,
            participants: holders.length,
            baseline: countLevels(frame, holders, 'baseline'),
            today: countLevels(frame, holders, 'today'),
          },
        ];
      }),
  };
}

/** The group's progress: the average of the participants' percents; those without one do not count. */
export function averagePercent(percents: readonly (number | null)[]): { average: number | null; counted: number } {
  const known = percents.filter((percent): percent is number => percent !== null);
  return {
    average: known.length === 0 ? null : known.reduce((total, percent) => total + percent, 0) / known.length,
    counted: known.length,
  };
}
