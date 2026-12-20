// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libLukasSoulMessages as localizedCopy } from "../locales/de";
import { modelHinweisFuerPrompt as modelHintForPrompt } from "./higgsfield-models";
import { mitBetreiber as withOperator } from "./operator";
import { URHEBER as AUTHOR } from "../../../../lib/lukas-core/src/author";

/*
 * The soul with placeholders ({{CONTROL}}, etc.). Raw, so that sections are found independently of
 * the established name (lukas-prompt-choice); used in the construction of the prompt (lukaSoul(),
 * buildSystemPrompt) and later at least in the model client.
 */
export const LUKAS_SOUL = localizedCopy.assistantInstructions(`${AUTHOR.name}`, `${AUTHOR.portfolioKurz}`);

export function lukasSoul(): string {
  return withOperator(LUKAS_SOUL);
}

export const LUKAS_SYSTEM_PROMPT = localizedCopy.reLukasFullyAutonomousAi(`${LUKAS_SOUL}`);

export const HIGGSFIELD_PROMPT_SYSTEM = localizedCopy.reExpertAiVideoGeneration(`${modelHintForPrompt()}`);
