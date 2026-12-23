// Board reads shared by the board routes and the program reports read through MCP.
import { computeScore, withChanges } from '@potencializador/domain';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  baselineEntries,
  bonusAwards,
  bonusRules,
  capabilities,
  cycles,
  dimensions,
  experiments,
  focuses,
  levels,
  persons,
  placements,
  recalibrationAttendees,
  recalibrationSessions,
  snapshots,
} from '../infrastructure/schema.ts';
import type { ScopedTransaction } from '../infrastructure/scoped-transaction.ts';

/** A cycle with its focuses (map order) and their experiments (oldest first). */
export async function readCycle(
  tx: ScopedTransaction,
  cycle: typeof cycles.$inferSelect,
  maxFocuses: number,
  byMapOrder: <T extends { capabilityId: string }>(entries: T[]) => T[],
) {
  const focusRows = await tx
    .select({ id: focuses.id, capabilityId: focuses.capabilityId, targetLevelId: focuses.targetLevelId })
    .from(focuses)
    .where(eq(focuses.cycleId, cycle.id));
  const experimentRows =
    focusRows.length === 0
      ? []
      : await tx
          .select({
            id: experiments.id,
            focusId: experiments.focusId,
            description: experiments.description,
            hypothesis: experiments.hypothesis,
            expectedResult: experiments.expectedResult,
            state: experiments.state,
            result: experiments.result,
            observedResult: experiments.observedResult,
            learnings: experiments.learnings,
            reviewedAt: experiments.reviewedAt,
          })
          .from(experiments)
          .where(inArray(experiments.focusId, focusRows.map((focus) => focus.id)))
          .orderBy(asc(experiments.createdAt), asc(experiments.id));
  return {
    id: cycle.id,
    number: cycle.number,
    startsOn: cycle.startsOn,
    endsOn: cycle.endsOn,
    state: cycle.state,
    startedAt: cycle.startedAt,
    maxFocuses,
    focuses: byMapOrder(focusRows).map((focus) => ({
      ...focus,
      experiments: experimentRows
        .filter((experiment) => experiment.focusId === focus.id)
        .map(({ focusId: _focusId, ...experiment }) => experiment),
    })),
  };
}

/** The board's cycle that is not closed, or null if none. */
export async function readOpenCycle(
  tx: ScopedTransaction,
  boardId: string,
  maxFocuses: number,
  byMapOrder: <T extends { capabilityId: string }>(entries: T[]) => T[],
) {
  const [cycle] = await tx
    .select()
    .from(cycles)
    .where(and(eq(cycles.boardId, boardId), ne(cycles.state, 'closed')))
    .orderBy(desc(cycles.number))
    .limit(1);
  return cycle === undefined ? null : readCycle(tx, cycle, maxFocuses, byMapOrder);
}

/** Today's score with its breakdowns, its evolution from the baseline, and the recalibrations. */
export async function readProgress(tx: ScopedTransaction, boardId: string, baselineSetAt: Date, topMultiplier: number) {
  const placedRows = await tx
    .select({
      placementId: placements.id,
      capabilityId: placements.capabilityId,
      dimensionId: capabilities.dimensionId,
      difficulty: capabilities.difficulty,
      multiplier: levels.multiplier,
    })
    .from(placements)
    .innerJoin(capabilities, eq(capabilities.id, placements.capabilityId))
    .innerJoin(dimensions, eq(dimensions.id, capabilities.dimensionId))
    .leftJoin(levels, eq(levels.id, placements.levelId))
    .where(eq(placements.boardId, boardId))
    .orderBy(asc(dimensions.position), asc(capabilities.position));
  const approved = await tx
    .select({ placementId: bonusAwards.placementId, points: sql<string>`sum(${bonusRules.extraPoints})` })
    .from(bonusAwards)
    .innerJoin(bonusRules, eq(bonusRules.id, bonusAwards.bonusRuleId))
    .where(and(eq(bonusAwards.boardId, boardId), eq(bonusAwards.state, 'approved')))
    .groupBy(bonusAwards.placementId);
  const bonusOf = new Map(approved.map((row) => [row.placementId, Number(row.points)]));
  const score = computeScore(
    placedRows.map((row) => ({
      capabilityId: row.capabilityId,
      dimensionId: row.dimensionId,
      difficulty: row.difficulty,
      multiplier: row.multiplier === null ? null : Number(row.multiplier),
      bonusPoints: bonusOf.get(row.placementId) ?? 0,
    })),
    topMultiplier,
  );
  // The baseline counts its entries, each capability added later with its initial level;
  // no bonus exists before it.
  const [baseline] = await tx
    .select({ total: sql<string>`coalesce(sum(${levels.multiplier}), 0)`, count: sql<number>`count(*)::int` })
    .from(baselineEntries)
    .innerJoin(levels, eq(levels.id, baselineEntries.levelId))
    .where(eq(baselineEntries.boardId, boardId));
  const taken = await tx
    .select({ kind: snapshots.kind, takenAt: snapshots.takenAt, score: snapshots.score, count: snapshots.capabilityCount })
    .from(snapshots)
    .where(eq(snapshots.boardId, boardId))
    .orderBy(asc(snapshots.takenAt));
  const point = (kind: string, date: Date | string, total: number, count: number) => ({
    kind,
    date,
    total,
    capabilities: count,
    maximum: count * topMultiplier,
  });
  const evolution = withChanges([
    point('baseline', baselineSetAt, Number(baseline?.total ?? 0), baseline?.count ?? 0),
    ...taken.map((snapshot) => point(snapshot.kind, snapshot.takenAt, Number(snapshot.score), snapshot.count)),
    point('today', new Date(), score.total, score.capabilities),
  ]);
  const sessions = await tx
    .select({ id: recalibrationSessions.id, heldOn: recalibrationSessions.heldOn, notes: recalibrationSessions.notes })
    .from(recalibrationSessions)
    .where(eq(recalibrationSessions.boardId, boardId))
    .orderBy(asc(recalibrationSessions.recordedAt));
  const attendees = await tx
    .select({ sessionId: recalibrationAttendees.recalibrationSessionId, personId: recalibrationAttendees.personId, name: persons.name })
    .from(recalibrationAttendees)
    .innerJoin(persons, eq(persons.id, recalibrationAttendees.personId))
    .where(eq(recalibrationAttendees.boardId, boardId));
  return {
    score,
    evolution,
    recalibrations: sessions.map((session) => ({
      ...session,
      attendees: attendees
        .filter((attendee) => attendee.sessionId === session.id)
        .map(({ personId, name }) => ({ personId, name })),
    })),
  };
}
