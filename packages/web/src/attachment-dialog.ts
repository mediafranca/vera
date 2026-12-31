import { api, type CatalogAsset } from './api.ts';

/** One entrance to managed media: reuse an existing object or import a new one. */
export function openAttachmentDialog(callbacks: {
  imagesOnly?: boolean;
  select: (asset: CatalogAsset) => Promise<boolean>;
  upload: (files: File[]) => Promise<boolean>;
  close: () => void;
}): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'attachment-dialog';
  const heading = document.createElement('h2'); heading.textContent = callbacks.imagesOnly ? 'Insertar una imagen' : 'Insertar un archivo';
  const search = document.createElement('input');
  search.type = 'search'; search.placeholder = 'Buscar en la biblioteca';
  search.setAttribute('aria-label', 'Buscar archivos existentes');
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  status.textContent = 'Cargando biblioteca…';
  const list = document.createElement('div'); list.className = 'attachment-library';
  const upload = document.createElement('button'); upload.type = 'button'; upload.textContent = 'Subir archivo nuevo';
  const picker = document.createElement('input'); picker.type = 'file'; picker.multiple = true;
  picker.accept = callbacks.imagesOnly ? 'image/*' : 'image/*,audio/*,application/pdf'; picker.hidden = true;
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancelar';
  let files: CatalogAsset[] = [];
  let busy = false;
  const draw = (): void => {
    const query = search.value.trim().toLocaleLowerCase();
    const found = files.filter((asset) => (!callbacks.imagesOnly || asset.mediaType.startsWith('image/')) && `${asset.originalName ?? ''} ${asset.path} ${asset.description ?? ''}`.toLocaleLowerCase().includes(query));
    list.replaceChildren();
    status.textContent = found.length === 0 ? 'No hay archivos que coincidan. Puedes subir uno nuevo.' : `${found.length} archivos disponibles`;
    for (const asset of found) {
      const button = document.createElement('button'); button.type = 'button';
      const label = asset.originalName ?? asset.path.split('/').pop() ?? 'Archivo';
      button.textContent = label; button.title = asset.description ?? asset.path;
      if (asset.mediaType.startsWith('image/')) {
        const image = document.createElement('img'); image.src = asset.url;
        image.alt = ''; image.loading = 'lazy'; button.prepend(image);
      }
      button.addEventListener('click', () => {
        if (busy) return;
        busy = true; button.disabled = true;
        status.textContent = `Insertando ${label}…`;
        void callbacks.select(asset).then((saved) => {
          if (saved) dialog.close();
          else { busy = false; button.disabled = false; status.textContent = 'No se pudo insertar. Puedes reintentar.'; }
        }).catch(() => { busy = false; button.disabled = false; status.textContent = 'No se pudo insertar: sin conexión.'; });
      });
      list.append(button);
    }
  };
  search.addEventListener('input', draw);
  upload.addEventListener('click', () => { if (!busy) picker.click(); });
  picker.addEventListener('change', () => {
    const chosen = [...(picker.files ?? [])];
    if (chosen.length === 0 || busy) return;
    if (callbacks.imagesOnly && chosen.some(file => !file.type.startsWith('image/') && !/\.(avif|gif|jpe?g|png|svg|webp)$/i.test(file.name))) { status.textContent = 'Elige un archivo de imagen.'; return; }
    busy = true; upload.disabled = true;
    status.textContent = 'Guardando archivos…';
    void callbacks.upload(chosen).then((saved) => {
      if (saved) dialog.close();
      else { busy = false; upload.disabled = false; status.textContent = 'Algún archivo no pudo incorporarse. Revisa el aviso antes de reintentar.'; }
    }).catch(() => {
      busy = false; upload.disabled = false; status.textContent = 'No se pudo subir: sin conexión.';
    });
  });
  cancel.addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { dialog.remove(); callbacks.close(); });
  dialog.append(heading, search, status, list, upload, picker, cancel);
  document.body.append(dialog); dialog.showModal(); search.focus();
  void api.media().then((result) => {
    if (!dialog.isConnected) return;
    if (!Array.isArray(result)) { status.textContent = 'No se pudo cargar la biblioteca.'; return; }
    files = result; draw();
  }).catch(() => { if (dialog.isConnected) status.textContent = 'No se pudo cargar la biblioteca. Puedes subir un archivo nuevo.'; });
}
