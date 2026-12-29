export const KIND_PBR = 0;
export const KIND_GRID = 1;
export const KIND_PLASMA = 2;
export const KIND_BASIC = 3;

export const KIND_NAMES = ['pbr', 'grid', 'plasma', 'basic'];
export const KIND_LABELS = ['PBR', 'Grid', 'Plasma', 'Basic'];

export const BODY_KIND_LABELS = ['Static', 'Dynamic', 'Kinematic'];
export const BODY_SHAPE_LABELS = ['Sphere', 'Box', 'Plane'];

const MESH_LABELS = {
  plane: 'Plane',
  box: 'Box',
  sphere: 'Sphere',
  torus: 'Torus',
};

export function meshDisplayName(name) {
  return MESH_LABELS[name] || name;
}

export function kindIndexFromName(name) {
  const i = KIND_NAMES.indexOf(name);
  return i < 0 ? -1 : i;
}

export function defaultMaterialSpec() {
  return new Float32Array([
    0, 1, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0,
  ]);
}

export function clamp01(c) {
  if (c < 0) return 0;
  if (c > 1) return 1;
  return c;
}

export function srgbToLinear(c) {
  const v = clamp01(c);
  if (v <= 0.04045) return v / 12.92;
  return Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c) {
  const v = clamp01(c);
  if (v <= 0.0031308) return v * 12.92;
  return 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function channelHex(c) {
  const v = Math.round(linearToSrgb(c) * 255);
  return v.toString(16).padStart(2, '0');
}

export function linearRgbToHex(rgb) {
  return '#' + channelHex(rgb[0]) + channelHex(rgb[1]) + channelHex(rgb[2]);
}

export function parseHexColor(text) {
  if (typeof text !== 'string') return null;
  let s = text.trim().toLowerCase();
  if (s.startsWith('#')) s = s.slice(1);
  if (s.length === 3) {
    s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  }
  if (!/^[0-9a-f]{6}$/.test(s)) return null;
  return [
    parseInt(s.slice(0, 2), 16) / 255,
    parseInt(s.slice(2, 4), 16) / 255,
    parseInt(s.slice(4, 6), 16) / 255,
  ];
}

export function hexToLinearRgb(text) {
  const srgb = parseHexColor(text);
  if (!srgb) return null;
  return [srgbToLinear(srgb[0]), srgbToLinear(srgb[1]), srgbToLinear(srgb[2])];
}

export function normalizeHex(text) {
  const srgb = parseHexColor(text);
  if (!srgb) return null;
  return linearRgbToHex([srgbToLinear(srgb[0]), srgbToLinear(srgb[1]), srgbToLinear(srgb[2])]);
}
