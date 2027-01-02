// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { callLukasModel } from "./ai/model-client";
import { providerWays } from "./search-providers";

/** The searches of the model providers, booked like every other call of the personal Lukas. */
export const searchProviders = () => providerWays(callLukasModel);
