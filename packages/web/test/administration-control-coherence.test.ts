import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';

const controls = readFileSync(new URL('../src/administration-controls.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

describe('microcoherencia de las superficies administrativas', () => {
  it('nombra cada icono al apuntar y para tecnologías de asistencia', () => {
    assert.match(controls, /control\.title = label/);
    assert.match(controls, /setAttribute\('aria-label', label\)/);
    assert.match(controls, /control\.innerHTML = icon\(name\)/);
  });

  it('iguala la caja de acciones textuales e icónicas sin heredar padding genérico', () => {
    assert.match(styles, /\.administration-icon-action \{[\s\S]*width: var\(--form-control-height\)/);
    assert.match(styles, /\.administration-icon-action \{[\s\S]*padding: 0/);
    assert.match(styles, /\.sharing-list li button\.administration-icon-action[\s\S]*padding: 0/);
    assert.match(styles, /\.settings-reset \{[\s\S]*min-height: var\(--form-control-height\)/);
  });

  it('compacta las acciones repetidas de archivos y conserva un estado anunciado', () => {
    assert.match(settings, /administrationIconButton\('eye', 'Previsualizar archivo'\)/);
    assert.match(settings, /administrationIconButton\('save', 'Guardar descripción'\)/);
    assert.match(settings, /administrationIconButton\('copy', 'Copiar referencia'\)/);
    assert.match(settings, /administrationIconButton\('trash-2', 'Eliminar archivo'/);
    assert.match(settings, /setAttribute\('aria-live', 'polite'\)/);
  });
});
