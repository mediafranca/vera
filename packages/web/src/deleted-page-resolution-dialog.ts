export type DeletedPageDecision = 'accept' | 'restore';

/** Dos salidas explícitas; cerrar el cuadro no finge que una decisión ocurrió. */
export function askDeletedPageDecision(title: string): Promise<DeletedPageDecision> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'deleted-page-resolution-dialog';
    dialog.addEventListener('cancel', (event) => event.preventDefault());

    const heading = document.createElement('h2');
    heading.textContent = 'Esta página fue borrada';
    const explanation = document.createElement('p');
    explanation.textContent = `«${title}» ya no existe en el corpus, pero este aparato conserva una edición local.`;
    const consequence = document.createElement('p');
    consequence.className = 'deleted-page-resolution-consequence';
    consequence.textContent = 'Puedes aceptar el borrado o restituir tu texto como una página privada nueva. La identidad borrada no volverá a usarse.';

    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'deleted-page-accept';
    accept.textContent = 'Aceptar el borrado';
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'dialog-primary-action';
    restore.textContent = 'Restituir como página nueva';

    const finish = (decision: DeletedPageDecision): void => {
      dialog.close();
      dialog.remove();
      resolve(decision);
    };
    accept.addEventListener('click', () => finish('accept'));
    restore.addEventListener('click', () => finish('restore'));
    actions.append(accept, restore);
    dialog.append(heading, explanation, consequence, actions);
    document.body.append(dialog);
    dialog.showModal();
    restore.focus();
  });
}
