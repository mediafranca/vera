import { api, type DiagnosticEntryView } from './api.ts';
import { administrationBreadcrumb } from './configuration-surface.ts';

const button = (label: string, action: () => void | Promise<void>): HTMLButtonElement => {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.addEventListener('click', () => { void action(); });
  return control;
};

const printable = (entries: readonly DiagnosticEntryView[]): string => entries
  .map((entry) => `${new Date(entry.at).toISOString()}\t${entry.level}\t${entry.component}\t${entry.message}`)
  .join('\n');

export async function renderDiagnosticsPage(): Promise<HTMLElement> {
  const page = document.createElement('main');
  page.className = 'diagnostics-page';
  const header = document.createElement('header');
  const title = document.createElement('div');
  const breadcrumb = administrationBreadcrumb('Registro de diagnóstico', 'biblioteca');
  const heading = document.createElement('h1');
  heading.textContent = 'Registro de diagnóstico';
  const explanation = document.createElement('p');
  explanation.textContent = 'Errores y señales operativas de Vera, Desktop y el navegador. Es privado, acotado y separado del historial canónico de la biblioteca.';
  title.append(breadcrumb.nav, heading, explanation);
  const actions = document.createElement('div');
  actions.className = 'diagnostics-actions';
  header.append(title, actions);
  const status = document.createElement('p');
  status.className = 'diagnostics-status';
  status.setAttribute('aria-live', 'polite');
  const list = document.createElement('ol');
  list.className = 'diagnostics-list';
  page.append(header, status, list);

  let entries: DiagnosticEntryView[] = [];
  const draw = (): void => {
    list.replaceChildren();
    status.textContent = entries.length === 0
      ? 'No hay incidencias registradas.'
      : `${entries.length} ${entries.length === 1 ? 'entrada' : 'entradas'}, de la más reciente a la más antigua.`;
    for (const entry of entries) {
      const item = document.createElement('li');
      item.className = `diagnostics-entry diagnostics-entry-${entry.level}`;
      const metadata = document.createElement('p');
      metadata.className = 'diagnostics-metadata';
      const level = entry.level === 'error' ? 'Error' : entry.level === 'warning' ? 'Advertencia' : 'Información';
      metadata.textContent = `${level} · ${entry.component} · ${new Date(entry.at).toLocaleString()}`;
      const message = document.createElement('p');
      message.textContent = entry.message;
      item.append(metadata, message);
      list.append(item);
    }
  };
  const refresh = async (): Promise<void> => {
    status.textContent = 'Actualizando…';
    entries = (await api.diagnostics()).entries;
    draw();
  };
  actions.append(
    button('Actualizar', refresh),
    button('Copiar diagnóstico', async () => {
      await navigator.clipboard.writeText(printable(entries));
      status.textContent = 'Diagnóstico copiado.';
    }),
    button('Limpiar…', async () => {
      if (!window.confirm('¿Limpiar el registro de diagnóstico? El historial de la biblioteca no se modificará.')) return;
      await api.clearDiagnostics();
      await refresh();
    }),
  );
  await refresh();
  return page;
}
