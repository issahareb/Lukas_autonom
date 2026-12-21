// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** One gesture owner: never translate the orbit target as a side effect of zoom. */
export function neuronControls(
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
  inverted = true,
) {
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.18;
  controls.rotateSpeed = inverted ? -0.18 : 0.18;
  controls.zoomSpeed = 0.45;
  controls.panSpeed = 0.5;
  controls.touches.ONE = THREE.TOUCH.ROTATE;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
  controls.minDistance = 3;
  controls.maxDistance = 1600;
  controls.autoRotateSpeed = 0.16;
  return controls;
}

// Preserve the existing module API for consumers.
export { neuronControls as neuronSteuerung };
