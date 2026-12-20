// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** @deprecated Import the English API from "./run-recovery". */
export {
  recordCheckpoint as notiereSchritt,
  closeInterruptedRuns as abgerisseneLaeufeAbschliessen,
  delayUntilRecoveryCheck as wartezeitBisAbrissPruefbar,
  recoveryNotice as unterbrechungsHinweis,
  formatCheckpoints as schritteText,
  type InterruptedRun as AbgebrochenerLauf,
} from "./run-recovery";
