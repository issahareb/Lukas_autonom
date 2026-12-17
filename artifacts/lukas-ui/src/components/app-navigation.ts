// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from "react";
export const AppNavigationContext = createContext<() => void>(() => {});
export const useAppNavigation = () => useContext(AppNavigationContext);
