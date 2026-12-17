// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createRoot } from "react-dom/client";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import App from "./App";
import "./index.css";

// Optionaler API-Token (wenn der Server mit LUKAS_API_TOKEN geschützt ist):
// wird über den Login-Screen (AuthGate) gesetzt, sobald er gebraucht wird.
setAuthTokenGetter(() => localStorage.getItem("lukas_token"));

createRoot(document.getElementById("root")!).render(<App />);
