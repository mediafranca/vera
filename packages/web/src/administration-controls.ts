import { icon, type IconName } from './icons.ts';

/**
 * Acción secundaria compacta para superficies administrativas.
 *
 * El dibujo nunca sustituye el nombre: `title` lo muestra al apuntar y
 * `aria-label` conserva la acción completa para lectores de pantalla.
 */
export function administrationIconButton(
  name: IconName,
  label: string,
  options: { danger?: boolean; className?: string } = {},
): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.className = [
    'administration-icon-action',
    options.danger === true ? 'danger' : '',
    options.className ?? '',
  ].filter(Boolean).join(' ');
  control.title = label;
  control.setAttribute('aria-label', label);
  control.innerHTML = icon(name);
  return control;
}
