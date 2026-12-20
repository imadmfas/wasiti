const DEG = Math.PI / 180;

export interface Tilt {
  /** Angle away from perpendicular: 0 = upright, PI/2 = flat on the surface. */
  magnitude: number;
  /** Direction the pen leans toward, in screen space, radians from +X toward +Y. */
  azimuth: number;
}

/**
 * Converts PointerEvent tilt to a lean magnitude and direction.
 * Prefers altitudeAngle/azimuthAngle when the browser provides them,
 * otherwise derives both from tiltX/tiltY (degrees).
 */
export function tiltFromEvent(
  tiltX: number,
  tiltY: number,
  altitudeAngle?: number,
  azimuthAngle?: number,
): Tilt {
  if (
    typeof altitudeAngle === 'number' &&
    typeof azimuthAngle === 'number' &&
    Number.isFinite(altitudeAngle) &&
    Number.isFinite(azimuthAngle)
  ) {
    return { magnitude: Math.max(0, Math.PI / 2 - altitudeAngle), azimuth: azimuthAngle };
  }
  const tx = Math.tan((tiltX || 0) * DEG);
  const ty = Math.tan((tiltY || 0) * DEG);
  const horizontal = Math.hypot(tx, ty);
  if (horizontal < 1e-6) return { magnitude: 0, azimuth: 0 };
  return { magnitude: Math.atan(horizontal), azimuth: Math.atan2(ty, tx) };
}

/** Interpolates between two angles along the shorter arc. */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
