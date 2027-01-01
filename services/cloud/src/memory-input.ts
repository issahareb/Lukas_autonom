// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export const SECRET = /(?:pass(?:wor[dt]|code|phrase)|kennwort|\bpin\b|\btan\b|api[- _]?key|secret|token|iban|kreditkart|credit card|\bcvv?\b)\s*(?:\w+\s*)?[:=]|\bsk-[\w-]{16,}|\b(?:\d[ -]?){13,19}\b|\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/i;
