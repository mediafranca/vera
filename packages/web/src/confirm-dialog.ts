/**
 * Reemplazo de window.confirm y window.alert con <dialog> nativo.
 *
 * Los diálogos del navegador son bloqueantes, no estilizables y rompen el
 * flujo de accesibilidad. Estos usan el mismo patrón que el resto de Vera:
 * <dialog> + showModal(), con tokens de diseño y foco gestionado.
 */

export function veraConfirm(message: string, destructive = false): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'vera-confirm-dialog';

    const form = document.createElement('form');
    form.method = 'dialog';

    const body = document.createElement('p');
    body.className = 'vera-confirm-body';
    body.textContent = message;

    const actions = document.createElement('div');
    actions.className = 'vera-confirm-actions';

    const cancel = document.createElement('button');
    cancel.type = 'submit';
    cancel.value = 'cancel';
    cancel.textContent = 'Cancelar';
    cancel.className = 'vera-confirm-cancel';

    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.value = 'ok';
    ok.textContent = 'Aceptar';
    ok.className = 'vera-confirm-ok';
    if (destructive) ok.classList.add('destructive');

    actions.append(cancel, ok);
    form.append(body, actions);
    dialog.append(form);
    document.body.append(dialog);

    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });

    dialog.showModal();
    (destructive ? cancel : ok).focus();
  });
}

export function veraAlert(message: string): Promise<void> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'vera-confirm-dialog';

    const form = document.createElement('form');
    form.method = 'dialog';

    const body = document.createElement('p');
    body.className = 'vera-confirm-body';
    body.textContent = message;

    const actions = document.createElement('div');
    actions.className = 'vera-confirm-actions';

    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.value = 'ok';
    ok.textContent = 'Aceptar';
    ok.className = 'vera-confirm-ok';

    actions.append(ok);
    form.append(body, actions);
    dialog.append(form);
    document.body.append(dialog);

    dialog.addEventListener('close', () => {
      resolve();
      dialog.remove();
    });

    dialog.showModal();
    ok.focus();
  });
}
