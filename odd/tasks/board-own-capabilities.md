# A mentor adds an observable capability of their own to a mentee's board

Objective: a panel member writes a new observable capability, outside the program's list and the map's catalog, that exists only on one participant's board.
Branch: `feat/board-own-capabilities`, from `main` at `66d4af5`. Delivery: work-unit commits; merge, push and deploy are the user's decisions.
Test runner: `npm test` (Vitest; project `api` needs Docker), `npm run typecheck`.

## Specs

S1. User's request: "Como mentor quiero poder agregar a un mentee mío capacidades observables que no están en la lista de capacidades de un programa. No tendría inicialmente herramientas asociadas"

S2. User decision (2026-12-07), scope: "Solo en ese tablero (Recommended)" — "El mentor escribe el enunciado y elige una dimensión del mapa. Existe solo en el tablero de ese mentee, usa la misma escala de niveles y suma puntaje igual que las demás. El mapa no cambia."

S3. Rules (assumptions derived from S1-S2, not stated by the user):
- Who: the same people who add a map capability to a board today (`canAdjustSelection(..., 'add')`: any panel member, any role, at any time). Not the owner, not a program leader outside the panel.
- Input: a statement (non-blank) and one dimension of the program's map. No difficulty, no tools, no strategic objectives.
- The capability enters the board like any added capability: before the baseline it joins self-assessment and calibration; after the baseline it enters unplaced and a panel member records its initial level (invariant 3).
- It never shows outside its board: not in the map editor, not in a new map version, not in the program's base selection, not on another board (neither placed nor as "not on the board").
- It is never edited nor deleted afterwards (a published map only grows, invariant 10); removing it from the board before the baseline leaves it in that board's "not on the board" list. It goes away only with its board.
- The board marks it as "Propia" so the panel tells it apart from the map's capabilities.
- The conceptual base records the rule.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S2, S3 | inline | done | migration 0024; storage tests RED (function missing) then 7/7 GREEN |
| T2 | S1, S3 | inline | done | `POST /boards/:boardId/own-capabilities`, board and map read filters; route tests RED (404, map leak) then GREEN |
| T3 | S1, S3 | inline | done | form "Nueva capacidad observable de este tablero" + "Propia" tag; RED shown by removing the UI, then GREEN; conceptual base invariant 1 |

## Log

L1 (2026-12-07). User's request: "Como mentor quiero poder agregar a un mentee mío capacidades observables que no están en la lista de capacidades de un programa. No tendría inicialmente herramientas asociadas"

L2 (2026-12-07). Exploration: placements already accept any capability of the program's map (`guard_placement`, 0004:310); a panel member already adds map capabilities outside the program's selection. The new piece is a capability outside the map catalog. Design: a nullable `capabilities.board_id`; the `capabilities_guard` (invariant 10) already accepts an INSERT into a published map. Leaks to close: `GET /boards/:boardId` capability list, `map-store.read` (map editor and `copyContent`), `program_capabilities`, placements on other boards. Board removal cascades to its own capabilities, which the invariant-10 delete guard must let through.

L3 (2026-12-07). Implemented T1-T3 inline, uncommitted. Full suite `npm test`: 51 files, 495 tests passed; `npm run typecheck` clean. Risk: items 1 (migration) and 2 (SECURITY DEFINER write, guards); independent verifier launched. Next: user tries it in the app, then commit.

L4 (2026-12-07). Independent verifier: S1-S3 PASS, no blockers. Advisories, all shared with the existing add route or pre-existing: a closed board answers 500 (unmapped PM050) and still shows the form; an archived map answers 500 (PM010); a designer adding to the same published dimension at the same moment can collide on position; the map editor shows position gaps. Spot check: storage tests 7/7 green.

L5 (2026-12-07). User's request: "Funciona, pero la distribución se ve fea, por favor arréglala para que se vea como los demás campos (uno por fila)". The form now uses the `inline-form` layout of the other forms (one field per row, button in `actions`). BoardsPage tests 19/19 green; web image rebuilt.
