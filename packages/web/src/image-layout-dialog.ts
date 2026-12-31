import type { ImageLayout } from '@vera/core';

export interface ImageLayoutDraft {
  src: string;
  alt: string;
  layout: ImageLayout;
  caption: string;
}

const layouts: { value: ImageLayout; label: string; note: string }[] = [
  { value: 'column', label: 'Ancho del texto', note: 'Exactamente la medida del párrafo' },
  { value: 'small', label: 'Pequeña centrada', note: 'Media columna de lectura, centrada en ella' },
  { value: 'left', label: 'Flota a la izquierda', note: 'La prosa del bloque continúa a su lado' },
  { value: 'right', label: 'Flota a la derecha', note: 'La prosa del bloque continúa a su lado' },
  { value: 'wide', label: 'Ancho amplio', note: 'Más ancho que la columna, con márgenes' },
  { value: 'bleed', label: 'Ancho de página', note: 'Usa todo el ancho disponible' },
];

/** Editor breve de la intención editorial de una aparición de imagen. */
export function openImageLayoutDialog(
  imageUrl: string,
  initial: ImageLayoutDraft,
  saveDraft: (draft: ImageLayoutDraft) => Promise<boolean>,
): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'image-layout-dialog';
  const form = document.createElement('form');
  form.method = 'dialog';

  const head = document.createElement('header');
  const title = document.createElement('h2');
  title.textContent = 'Componer imagen';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'image-layout-close';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Cerrar sin guardar');
  close.addEventListener('click', () => dialog.close());
  head.append(title, close);

  const previewStage = document.createElement('div');
  previewStage.className = 'image-layout-preview-stage body';
  previewStage.setAttribute('aria-label', 'Vista previa de la composición');
  const previewBody = document.createElement('div');
  previewBody.className = 'body-text';
  const preview = document.createElement('figure');
  preview.className = `editorial-image image-layout-${initial.layout}`;
  const image = document.createElement('img');
  image.src = imageUrl;
  image.alt = initial.alt;
  const previewCaption = document.createElement('figcaption');
  previewCaption.textContent = initial.caption;
  previewCaption.hidden = initial.caption === '';
  preview.append(image, previewCaption);
  const previewText = document.createElement('p');
  previewText.className = 'image-layout-sample-text';
  previewText.textContent = 'Este texto es sólo una muestra de lectura: permite ver cómo la imagen acompaña al párrafo y cómo el texto continúa a su lado al elegir una disposición flotante. La imagen también puede aparecer sola. El texto del documento se conserva al cambiar su composición.';
  previewBody.append(preview, previewText);
  previewStage.append(previewBody);
  const textSwitch = document.createElement('label');
  textSwitch.className = 'image-layout-switch';
  const showText = document.createElement('input');
  showText.type = 'checkbox'; showText.checked = true;
  showText.setAttribute('aria-label', 'Vista previa con texto de muestra');
  showText.addEventListener('change', () => { previewText.hidden = !showText.checked; });
  textSwitch.append(showText, 'Ver con texto de muestra (no se añade al documento)');

  const choices = document.createElement('fieldset');
  choices.className = 'image-layout-choices';
  const legend = document.createElement('legend');
  legend.textContent = 'Disposición';
  choices.append(legend);
  for (const choice of layouts) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'image-layout';
    input.value = choice.value;
    input.checked = initial.layout === choice.value;
    const name = document.createElement('strong');
    name.textContent = choice.label;
    const note = document.createElement('span');
    note.textContent = choice.note;
    label.append(input, name, note);
    input.addEventListener('change', () => {
      preview.className = `editorial-image image-layout-${choice.value}`;
    });
    choices.append(label);
  }

  const sourceLabel = document.createElement('label');
  sourceLabel.textContent = 'Fuente o asset';
  const source = document.createElement('input');
  source.type = 'text';
  source.value = initial.src;
  source.autocomplete = 'off';
  source.addEventListener('change', () => {
    const next = source.value.trim();
    if (/^https?:\/\//i.test(next) || /^\/media\//.test(next)) image.src = next;
  });
  sourceLabel.append(source);

  const altLabel = document.createElement('label');
  altLabel.textContent = 'Texto alternativo';
  const alt = document.createElement('textarea');
  alt.rows = 2;
  alt.value = initial.alt;
  alt.placeholder = 'Qué muestra la imagen para quien no puede verla';
  alt.addEventListener('input', () => { image.alt = alt.value; });
  altLabel.append(alt);

  const captionSwitch = document.createElement('label');
  captionSwitch.className = 'image-layout-switch';
  const showCaption = document.createElement('input');
  showCaption.type = 'checkbox';
  showCaption.checked = initial.caption !== '';
  showCaption.setAttribute('aria-label', 'Mostrar pie de foto');
  captionSwitch.append(showCaption, 'Mostrar pie de foto');
  const captionLabel = document.createElement('label');
  captionLabel.textContent = 'Pie de foto (opcional)';
  const caption = document.createElement('textarea');
  caption.rows = 2;
  caption.value = initial.caption;
  caption.disabled = !showCaption.checked;
  caption.placeholder = 'Contexto, autoría o explicación que se leerá bajo la imagen';
  const updateCaption = (): void => {
    caption.disabled = !showCaption.checked;
    previewCaption.textContent = caption.value;
    previewCaption.hidden = !showCaption.checked || caption.value === '';
  };
  caption.addEventListener('input', updateCaption);
  showCaption.addEventListener('change', updateCaption);
  captionLabel.append(caption);

  const actions = document.createElement('footer');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancelar';
  cancel.addEventListener('click', () => dialog.close());
  const save = document.createElement('button');
  save.type = 'submit';
  save.textContent = 'Guardar';
  actions.append(cancel, save);

  form.append(head, previewStage, textSwitch, choices, sourceLabel, altLabel, captionSwitch, captionLabel, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const selected = form.querySelector<HTMLInputElement>('input[name="image-layout"]:checked');
    if (selected === null || source.value.trim() === '') return;
    save.disabled = true;
    save.textContent = 'Guardando…';
    void saveDraft({
      src: source.value.trim(),
      alt: alt.value.trim(),
      layout: selected.value as ImageLayout,
      caption: showCaption.checked ? caption.value.trim() : '',
    }).then((saved) => {
      if (saved) dialog.close();
      else {
        save.disabled = false;
        save.textContent = 'No se pudo guardar';
      }
    }).catch(() => { save.disabled = false; save.textContent = 'No se pudo guardar: reintentar'; });
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
}
