import { api } from './api.ts';
import { veraConfirm } from './confirm-dialog.ts';

export interface MediaDetails {
  url: string;
  path: string;
  mediaType: string;
  description?: string | null;
  alternativeText?: string | null;
  originalName?: string | null;
  usages?: { block: string; page: string; pageTitle: string }[];
}

/** La ficha permite mirar el archivo, describirlo y volver al contexto anterior. */
export function openMediaDetails(asset: MediaDetails): void {
  const hash = asset.url.split('/').pop() ?? '';
  if (hash === '') return;
  const dialog = document.createElement('dialog');
  dialog.className = 'media-metadata';
  const form = document.createElement('form');
  form.method = 'dialog';

  const head = document.createElement('header');
  head.className = 'media-metadata-head';
  const heading = document.createElement('div');
  const title = document.createElement('h2');
  title.textContent = 'Archivo';
  const filename = document.createElement('p');
  filename.className = 'media-metadata-filename';
  filename.textContent = asset.originalName ?? asset.path.split('/').pop() ?? 'Archivo';
  heading.append(title, filename);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'media-metadata-close';
  close.setAttribute('aria-label', 'Cerrar y volver');
  close.textContent = '×';
  close.addEventListener('click', () => dialog.close());
  head.append(heading, close);

  const preview = document.createElement('div');
  preview.className = 'media-detail-preview';
  if (asset.mediaType.startsWith('image/')) {
    const image = document.createElement('img');
    image.src = asset.url;
    image.alt = asset.alternativeText ?? '';
    preview.append(image);
  } else if (asset.mediaType.startsWith('audio/')) {
    const audio = document.createElement('audio');
    audio.src = asset.url;
    audio.controls = true;
    preview.append(audio);
  } else if (asset.mediaType === 'application/pdf') {
    const frame = document.createElement('iframe');
    frame.src = asset.url;
    frame.title = filename.textContent;
    preview.append(frame);
  }

  const descriptionLabel = document.createElement('label');
  descriptionLabel.textContent = 'Descríbelo';
  const description = document.createElement('textarea');
  description.value = asset.description ?? '';
  description.rows = 2;
  description.placeholder = 'Qué contiene o por qué importa; se usa para buscarlo';
  descriptionLabel.append(description);
  const altLabel = document.createElement('label');
  altLabel.textContent = 'Texto alternativo';
  const alternativeText = document.createElement('textarea');
  alternativeText.value = asset.alternativeText ?? '';
  alternativeText.rows = 2;
  alternativeText.placeholder = 'Descripción breve de lo visible para quien no ve la imagen';
  altLabel.append(alternativeText);
  altLabel.hidden = !asset.mediaType.startsWith('image/');

  const nameLabel = document.createElement('label');
  nameLabel.textContent = 'Nombre del archivo';
  const name = document.createElement('input');
  name.type = 'text';
  name.value = asset.originalName ?? asset.path.split('/').pop() ?? '';
  name.autocomplete = 'off';
  nameLabel.append(name);

  const replacement = document.createElement('input');
  replacement.type = 'file';
  replacement.hidden = true;
  replacement.accept = asset.mediaType.startsWith('image/')
    ? 'image/*'
    : asset.mediaType.startsWith('audio/')
      ? 'audio/*'
      : asset.mediaType.split(';')[0] ?? '';

  const composition = document.createElement('section');
  composition.className = 'media-composition-links';
  if (asset.mediaType.startsWith('image/')) {
    const title = document.createElement('strong'); title.textContent = 'Disposición en la página';
    const explanation = document.createElement('p');
    explanation.textContent = 'El layout y el pie pertenecen a cada aparición, no al archivo global.';
    composition.append(title, explanation);
    const matches = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('figure.editorial-image')].filter(figure => {
      const image = figure.querySelector<HTMLImageElement>('img');
      return image?.src === new URL(asset.url, location.href).href && figure.querySelector('.image-layout-edit') !== null;
    });
    const controls = document.createElement('div'); composition.append(controls);
    const renderCompositionTargets = (): void => {
      controls.replaceChildren();
      const figures = matches();
      for (const [index, figure] of figures.entries()) {
      const block = figure.closest<HTMLElement>('.block')?.dataset['id'];
      const occurrence = figures.filter(f => f.closest<HTMLElement>('.block')?.dataset['id'] === block).indexOf(figure);
      const compose = document.createElement('button'); compose.type = 'button';
      compose.textContent = figures.length === 1 ? 'Componer imagen' : `Componer aparición ${index + 1}`;
      compose.addEventListener('click', () => {
        const current = matches().filter(f => f.closest<HTMLElement>('.block')?.dataset['id'] === block)[occurrence];
        const pencil = current?.querySelector<HTMLButtonElement>('.image-layout-edit');
        if (pencil) pencil.click();
        else explanation.textContent = 'Esta aparición cambió. Abre la imagen desde su página para componerla.';
      });
      controls.append(compose);
      }
    };
    renderCompositionTargets();
    const observer = new MutationObserver(renderCompositionTargets);
    const reading = document.querySelector('#text');
    if (reading !== null) observer.observe(reading, { childList: true, subtree: true });
    dialog.addEventListener('close', () => observer.disconnect());
    if (matches().length === 0) {
      explanation.textContent += ' Abre una de sus páginas y usa el lápiz de la imagen.';
      void (asset.usages ? Promise.resolve(asset.usages) : api.media().then(files => files.find(file => file.url === asset.url)?.usages ?? [])).then(usages => {
        if (!dialog.isConnected) return;
        for (const usage of usages) {
          const link = document.createElement('a'); link.href = `/p/${encodeURIComponent(usage.pageTitle)}`;
          link.textContent = `Ir a ${usage.pageTitle}`; composition.append(link);
        }
      }).catch(() => { explanation.textContent = 'No se pudieron cargar los usos del archivo. Vuelve a su página para componer la imagen.'; });
    }
  }

  const actions = document.createElement('div');
  actions.className = 'media-metadata-actions';
  const open = document.createElement('a');
  open.href = asset.url;
  open.target = '_blank';
  open.rel = 'noopener';
  open.textContent = 'Abrir aparte';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Volver';
  cancel.addEventListener('click', () => dialog.close());
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'media-metadata-delete';
  remove.textContent = 'Eliminar';
  remove.addEventListener('click', async () => {
    let usages = asset.usages;
    if (usages === undefined) {
      try {
        usages = (await api.media()).find((file) => file.hash === hash)?.usages ?? [];
      } catch {
        usages = [];
      }
    }
    const scope = usages.length === 0
      ? 'No está incrustado en ninguna página.'
      : `También desaparecerá de ${usages.length} ${usages.length === 1 ? 'bloque' : 'bloques'}.`;
    if (!await veraConfirm(`¿Eliminar definitivamente «${name.value || filename.textContent}»?\n\n${scope}`, true)) return;
    remove.disabled = true;
    const result = await api.deleteMedia(hash);
    if ('error' in result) {
      remove.disabled = false;
      remove.textContent = result.error;
      return;
    }
    dialog.close();
    window.location.reload();
  });
  const replace = document.createElement('button');
  replace.type = 'button';
  replace.textContent = 'Reemplazar';
  replace.addEventListener('click', () => replacement.click());
  replacement.addEventListener('change', async () => {
    const file = replacement.files?.[0];
    if (file === undefined) return;
    replace.disabled = true;
    replace.textContent = 'Reemplazando…';
    const result = await api.replaceMedia(hash, file);
    if ('error' in result) {
      replace.disabled = false;
      replace.textContent = result.error;
      replacement.value = '';
      return;
    }
    dialog.close();
    window.location.reload();
  });
  const save = document.createElement('button');
  save.type = 'submit';
  save.textContent = 'Guardar';
  actions.append(open, remove, replace, cancel, save);
  const fields = document.createElement('div'); fields.className = 'media-metadata-fields';
  fields.append(nameLabel, descriptionLabel, altLabel, composition);
  const content = document.createElement('div'); content.className = 'media-metadata-content';
  content.append(preview, fields);
  form.append(head, content, replacement, actions);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    const currentName = asset.originalName ?? asset.path.split('/').pop() ?? '';
    if (name.value.trim() !== currentName) {
      const renamed = await api.renameMedia(hash, name.value);
      if ('error' in renamed) {
        save.disabled = false;
        save.textContent = renamed.error;
        return;
      }
      asset.path = renamed.path;
      asset.originalName = renamed.originalName;
      filename.textContent = renamed.originalName ?? renamed.path.split('/').pop() ?? 'Archivo';
    }
    const result = await api.describeMedia(hash, {
      description: description.value,
      alternativeText: alternativeText.value,
    });
    if ('error' in result) {
      save.disabled = false;
      save.textContent = result.error;
      return;
    }
    asset.description = result.description;
    asset.alternativeText = result.alternativeText;
    dialog.close();
    if (name.value.trim() !== currentName) window.location.reload();
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  description.focus();
}
