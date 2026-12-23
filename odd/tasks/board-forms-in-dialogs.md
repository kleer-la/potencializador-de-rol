# Board forms in dialogs

Objective: the board page only shows what is recorded; each form that creates or edits a record opens in a dialog when the person asks for it.
Branch: `feat/board-forms-in-dialogs`, from `main` at `7a83197`. Delivery: one work-unit commit; merge, push and deploy are the user's decisions.
Test runner: `npm test` (Vitest; project `api` needs Docker), `npm run typecheck`.

## Specs

S1. User's request: "Me gustaría que en la visual de un tablero sólo se habilite la llenada de un formulario cuando de verdad quiero crear un nuevo registro, por ejemplo, el formulario de crear un experimento se debería ver únicamente cuando quiera hacerlo. Así mismo con el registro de resultado de experimento, crear foco, evidencias, mentorías, adición de capacidades observables. Me suena más que hayan modales o similar para ingresar información o modificarla y que la página de base sólo sirva para ver lo que ya hay registrado"

S2. Rules (assumptions derived from S1, not stated by the user):
- Each of these forms of the board leaves the page and opens in a dialog from a button, with the same fields, permissions and request as today: new cycle, new focus, new experiment (per focus), edit experiment, experiment review (result), evidence, level change proposal, bonus proposal, mentoring session, own capability.
- The dialog has a title, a "Cancelar" button and closes with Escape; it closes on success and stays open with the failure inside it when the request fails. Its fields start empty (or from the record being edited) each time it opens.
- Small inline controls stay on the page: change of a focus's target level, approve/reject with a note, marks, remove, add a map capability, calibration and recalibration editors, self-assessment.

## Tasks

- [x] T1 — `FormDialog` component, the ten forms moved into dialogs, tests updated. Specs: S1-S2. Route: inline (one UI behavior; no writer reason). Risk: none (UI only; same requests). Evidence: `npm test` unit project 196/196 green, `npm run typecheck` clean; not checked in a browser. Commit: the one that adds this document.

## Log

L1 (2026-12-23, user, verbatim): see S1.

L2 (2026-12-23): `FormDialog` (apps/web/src/components/FormDialog.tsx) is a custom `role="dialog"` overlay, not native `<dialog>`, because jsdom does not run `showModal`. A section shares its failure with its open dialog through `DialogHostContext`, so a refusal shows inside the dialog and not twice. Tests now open each dialog before filling it and assert the page shows no fields until then.
