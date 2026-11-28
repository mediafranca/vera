// La marca de Vera, compartida por la interfaz y el favicon dinámico.

/** Evita que un token de color pueda romper el SVG incrustado en una URL. */
function attribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/**
 * El icono completo sobre su fondo.
 *
 * El navegador puede repintarlo con los tokens activos. Los iconos instalables
 * de la PWA, en cambio, son archivos estáticos porque iOS y los manifiestos no
 * ejecutan el sistema de diseño de la aplicación.
 */
export function veraMarkSvg(background: string, foreground: string): string {
  const bg = attribute(background);
  const ink = attribute(foreground);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    `<rect width="100" height="100" rx="14" fill="${bg}"/>` +
    `<path d="M24.5 27 L50 73 L75.5 27" fill="none" stroke="${ink}" ` +
    'stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    `<circle cx="24.5" cy="27" r="8" fill="${ink}"/>` +
    `<circle cx="50" cy="73" r="8" fill="${ink}"/>` +
    `<circle cx="75.5" cy="27" r="8" fill="${ink}"/>` +
    '</svg>'
  );
}

export function veraMarkDataUrl(background: string, foreground: string): string {
  return `data:image/svg+xml,${encodeURIComponent(veraMarkSvg(background, foreground))}`;
}
