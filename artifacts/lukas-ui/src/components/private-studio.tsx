// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense } from "react";
import type { ComponentProps } from "react";

// The public build must contain neither the private tools nor their links.
// API access is independently gated by the server.
const ImportDialog =
  import.meta.env.VITE_PRIVATE_STUDIO === "1"
    ? lazy(() =>
        import("./model-import").then((m) => ({ default: m.ModelImport })),
      )
    : null;
export const PrivateImport =
  ImportDialog &&
  function PrivateImport(
    props: ComponentProps<NonNullable<typeof ImportDialog>>,
  ) {
    return (
      <Suspense fallback={null}>
        <ImportDialog {...props} />
      </Suspense>
    );
  };

export const PrivateStudio =
  import.meta.env.VITE_PRIVATE_STUDIO === "1"
    ? lazy(() => import("./pod-studio").then((m) => ({ default: m.PodStudio })))
    : null;
