/**
 * Primera navegación de una aplicación instalada.
 *
 * El origen localhost sobrevive a una actualización y, con él, el service
 * worker. La versión en la URL hace que esa primera lectura cruce la excepción
 * `fresh` del worker: se carga el armazón que trae este ejecutable, no el que
 * retuvo la versión anterior. El parámetro no toca localStorage ni la memoria.
 */
export const desktopEntryUrl = (origin: string, path: string, version: string): string => {
  const url = new URL(path, `${origin}/`);
  url.searchParams.set('fresh', version);
  return url.toString();
};
