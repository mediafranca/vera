#!/usr/bin/env -S node --import=tsx
/**
 * Verifica el contraste WCAG 2.1 AA de los tokens de color de Vera.
 *
 * Mide cada token de texto/UI contra los fondos en ambos temas.
 * Requisito AA: 4.5:1 para texto normal, 3:1 para texto grande y componentes UI.
 */

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [rs = 0, gs = 0, bs = 0] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hexToRgb(hex1));
  const l2 = relativeLuminance(hexToRgb(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface Token { name: string; light: string; dark: string }

const tokens: Token[] = [
  { name: '--bg', light: '#e6ebe9', dark: '#2e0024' },
  { name: '--bg-raised', light: '#e8ebf1', dark: '#390e30' },
  { name: '--text', light: '#454f6e', dark: '#cde0cf' },
  { name: '--text-dim', light: '#636878', dark: '#a4a696' },
  { name: '--accent', light: '#a84a0b', dark: '#ee895d' },
  { name: '--node-central', light: '#045591', dark: '#ec5f22' },
  { name: '--node-text', light: '#393a3c', dark: '#acc8af' },
  { name: '--link-stroke', light: '#767c7a', dark: '#7b767a' },
  { name: '--link-in', light: '#045591', dark: '#6fa8d0' },
  { name: '--link-out', light: '#a84a0b', dark: '#ee895d' },
  { name: '--warm', light: '#d4645e', dark: '#ec9d98' },
  { name: '--voice', light: '#c0392b', dark: '#e05545' },
  { name: '--success', light: '#2b7449', dark: '#73d69a' },
  { name: '--warning', light: '#8a5912', dark: '#e0ae51' },
  { name: '--danger', light: '#9f2525', dark: '#e06f67' },
];

const bg = tokens.find((t) => t.name === '--bg')!;
const bgRaised = tokens.find((t) => t.name === '--bg-raised')!;

const textTokens = tokens.filter((t) => !t.name.startsWith('--bg'));

// Tokens que solo se usan como componente UI (aristas SVG, fondos decorativos),
// nunca como texto sobre fondo. Requisito: 3:1, no 4.5:1.
const uiOnly = new Set(['--link-stroke', '--link-in', '--link-out', '--warm', '--node-central', '--node-text']);

let failures = 0;

for (const scheme of ['light', 'dark'] as const) {
  console.log(`\n=== Tema ${scheme} ===\n`);
  console.log('Token'.padEnd(18), 'vs --bg'.padEnd(12), 'vs --bg-raised'.padEnd(16), 'AA text', 'AA UI');
  console.log('-'.repeat(72));

  for (const token of textTokens) {
    const color = token[scheme];
    if (color.length > 7) continue; // skip alpha tokens like --rule

    const ratioBg = contrastRatio(color, bg[scheme]);
    const ratioBgR = contrastRatio(color, bgRaised[scheme]);

    const isUI = uiOnly.has(token.name);
    const threshold = isUI ? 3.0 : 4.5;
    const passText = ratioBg >= threshold ? 'PASS' : 'FAIL';
    const passUI = ratioBg >= 3.0 ? 'PASS' : 'FAIL';

    if (passText === 'FAIL') failures++;

    const label = isUI ? '(UI) ' : '     ';
    console.log(
      token.name.padEnd(18),
      ratioBg.toFixed(2).padStart(5).padEnd(12),
      ratioBgR.toFixed(2).padStart(5).padEnd(16),
      passText === 'FAIL' ? `\x1b[31m${passText}\x1b[0m` : `\x1b[32m${passText}\x1b[0m`,
      label,
      passUI === 'FAIL' ? `\x1b[31m${passUI}\x1b[0m` : `\x1b[32m${passUI}\x1b[0m`,
    );
  }
}

console.log(`\n${failures === 0 ? '✓ Todos los tokens pasan AA.' : `✗ ${failures} fallo(s) de contraste.`}\n`);
process.exit(failures > 0 ? 1 : 0);
