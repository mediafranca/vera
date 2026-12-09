// Qué significa crear una página en Vera, dicho en un solo sitio.
//
// Nacía en tres: el buscador de la barra, seguir un `[[enlace]]` a algo que no
// existía todavía, y abrir el día de hoy. Cada uno enviaba su `create_page` por
// su cuenta, así que cualquier cosa que hubiera que hacer *además* de crearla
// había que acordarse de hacerla tres veces —y la tercera se olvida—.

import { api, type SubmitResult } from './api.ts';
import type { Pending } from './outbox.ts';
import { today } from './autocomplete.ts';
import { isDateTitle } from '@vera/core';

/**
 * Cuándo nació una página, dicho como Vera dice las fechas.
 *
 * El valor es el nombre de la bitácora de ese día y no una marca de tiempo: en
 * Vera un día *es* una página, así que fechar algo es poder ir a lo demás que
 * pasó ese día. Una cadena ISO no lleva a ninguna parte; `2026-08-07` es una
 * página con su propia escritura alrededor.
 *
 * Va como texto llano y no entre corchetes dobles porque los valores de
 * propiedad se dibujan tal cual, y un `[[ ]]` se vería literal.
 */
export const BORN_KEY = 'fecha de creación';

/** La misma página escrita con mayúsculas o blancos distintos sigue siendo una. */
const titleKey = (title: string): string => title.trim().toLocaleLowerCase('es');

/**
 * Una página que ya nació aquí aunque todavía no figure en el índice canónico.
 *
 * Entre aplicar `create_page` en casa y recibir su secuencia del servidor hay un
 * intervalo real. Pulsar otra vez el mismo enlace durante ese intervalo no debe
 * intentar crear una segunda página ni convertir el trabajo pendiente en un
 * rechazo visible.
 */
export function pendingPageCreation(
  pending: readonly Pending[],
  title: string,
): { id: string; title: string } | null {
  const key = titleKey(title);
  for (const one of pending) {
    if (one.status === 'rejected' || one.change.kind !== 'create_page') continue;
    if (titleKey(one.change.title) !== key || one.change.stableId === undefined) continue;
    return { id: one.change.stableId, title: one.change.title.trim() };
  }
  return null;
}

/**
 * Una sola apertura por título mientras el gesto anterior sigue resolviéndose.
 *
 * Un toque puede producir más de una entrada —por doble toque, dos superficies
 * superpuestas o una segunda pulsación impaciente—. Todas observan la misma
 * promesa; sólo la primera crea o busca la página.
 */
export class PageOpeningGate {
  readonly #running = new Map<string, Promise<void>>();

  run(title: string, open: () => Promise<void>): Promise<void> {
    const key = titleKey(title);
    const held = this.#running.get(key);
    if (held !== undefined) return held;

    const started = Promise.resolve().then(open);
    const guarded = started.finally(() => {
      if (this.#running.get(key) === guarded) this.#running.delete(key);
    });
    this.#running.set(key, guarded);
    return guarded;
  }
}

/** La misma fecha nombra el mismo día en todos los aparatos. */
export function dailyPageId(date: string): string {
  return `page:day:${date.trim()}`;
}

/** La fecha inicial distingue el día documentado del día en que nació la página. */
export function initialDateProperty(
  title: string,
  bornOn = today(),
): { key: string; value: string } {
  return isDateTitle(title)
    ? { key: 'fecha', value: title.trim() }
    : { key: BORN_KEY, value: bornOn };
}

/**
 * Crear una página, con lo que Vera pone en toda página que nace.
 *
 * El sello de fecha se envía como una operación aparte y no como parte de
 * `create_page`, que es lo que el dominio permite: son dos hechos —la página
 * existe, y nació tal día— y el registro los guarda por separado, cada uno con
 * su número de secuencia. Si el segundo falla, queda una página sin sello, que
 * es algo que se puede mirar y arreglar; nunca media página.
 *
 * Una bitácora es la excepción: su `fecha` no dice cuándo se creó el registro,
 * sino qué día documenta. Sale del título canónico y se escribe al nacer, sin
 * convertir una certeza estructural en una pregunta posterior.
 */
export async function createPage(
  title: string,
  visibility: 'private' | 'public' = 'private',
  stableId?: string,
): Promise<SubmitResult> {
  const born = await api.submit({ kind: 'create_page', title, visibility, stableId });
  if (born.status === 'rejected') return born;

  const date = initialDateProperty(title);
  await api.submit({
    kind: 'set_property',
    page: born.subjectId,
    propertyKey: date.key,
    propertyValue: date.value,
  });
  return born;
}
