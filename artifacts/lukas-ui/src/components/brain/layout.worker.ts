// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { lege as create, type Gehirn as Brain } from "./model";

self.onmessage = (e: MessageEvent<Brain>) => {
  try {
    const room = create(e.data);
    self.postMessage(
      { raum: room },
      {
        transfer: [
          room.positionen.buffer,
          room.regionen.buffer,
          room.grad.buffer,
        ],
      },
    );
  } catch {
    self.postMessage({
      fehler: "Die räumliche Ansicht konnte nicht berechnet werden.",
    });
  }
};
