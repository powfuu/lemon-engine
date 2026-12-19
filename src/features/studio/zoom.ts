export interface View { scale: number; x: number; y: number }
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;

/** Whole image visible and centred inside `box` (minus padding); small images stay at 100 %. */
export function fit(box: { w: number; h: number }, img: { w: number; h: number }, pad = 24): View {
  const scale = Math.min(1, (box.w - pad * 2) / img.w, (box.h - pad * 2) / img.h);
  return { scale, x: (box.w - img.w * scale) / 2, y: (box.h - img.h * scale) / 2 };
}

/** Multiplies the zoom by `factor`, keeping the image point under `at` (viewport px) in place. */
export function zoomAt(v: View, factor: number, at: { x: number; y: number }): View {
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.scale * factor));
  const k = scale / v.scale;
  return { scale, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k };
}
