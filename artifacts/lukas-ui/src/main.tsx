// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import App from "./App";
import { applyAccent, savedAccent } from "@/lib/accent";
import "./index.css";

// Optional API token (if the server is protected with LUKAS_API_TOKEN): is set via the login screen
// (AuthGate) as soon as it is needed.
setAuthTokenGetter(() => localStorage.getItem("lukas_token"));

// Before the first picture, so he never appears in the wrong colour.
applyAccent(savedAccent());

createRoot(document.getElementById("root")!).render(<App />);
