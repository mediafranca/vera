/** Decide against actual block geometry, including indentation and reading tokens. */
export function glossPlacement(input: {
  fullText: boolean; wide: boolean; sourceRight: number; rowRight: number;
  fontSize: number; desiredWidth: number;
}): { mode: 'margin' | 'compact'; left: number; width: number } {
  const left = input.sourceRight + input.fontSize * 1.25;
  const width = Math.min(input.desiredWidth, input.rowRight - left);
  return {
    mode: input.fullText && !input.wide && width >= input.fontSize * 12 ? 'margin' : 'compact',
    left, width: Math.max(0, width),
  };
}

/** A disclosure never joins the outline's normal flow. */
export function mountGlossPlacement(
  row: HTMLElement, body: HTMLElement, panel: HTMLElement, toggle: HTMLButtonElement,
  host: HTMLElement, alignBaseline: () => void,
): () => void {
  let frame = 0;
  let disposed = false;
  const root = host.closest('#vera-root');
  const position = (): void => {
    frame = 0;
    if (disposed || !row.isConnected) return;
    if (panel.classList.contains('empty') && !panel.classList.contains('open')) {
      delete row.dataset['glossMode']; row.style.minHeight = ''; return;
    }
    const source = body.querySelector<HTMLElement>('.body-text > :first-child') ?? body;
    const sourceBox = source.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    const fontSize = parseFloat(getComputedStyle(body).fontSize);
    const placement = glossPlacement({
      fullText: root?.getAttribute('data-layout') === 'text_only',
      wide: row.classList.contains('wide-content'),
      sourceRight: sourceBox.right, rowRight: box.right,
      fontSize, desiredWidth: sourceBox.width * .6,
    });
    row.dataset['glossMode'] = placement.mode;
    if (placement.mode === 'margin') {
      panel.style.removeProperty('left'); panel.style.removeProperty('top');
      panel.style.removeProperty('max-width'); panel.style.removeProperty('max-height');
      panel.style.setProperty('--gloss-left', `${placement.left - box.left}px`);
      panel.style.setProperty('--gloss-width', `${placement.width}px`);
      alignBaseline();
      const top = parseFloat(panel.style.getPropertyValue('--gloss-top')) || 0;
      row.style.minHeight = panel.classList.contains('empty') && !panel.classList.contains('open')
        ? '' : `${Math.max(0, top + panel.getBoundingClientRect().height)}px`;
    } else {
      row.style.minHeight = '';
      if (panel.classList.contains('open')) {
        const anchor = toggle.getBoundingClientRect();
        const bounds = window.visualViewport;
        const viewportLeft = bounds?.offsetLeft ?? 0, viewportTop = bounds?.offsetTop ?? 0;
        const width = bounds?.width ?? window.innerWidth, height = bounds?.height ?? window.innerHeight;
        panel.style.maxWidth = `${Math.max(0, width - 24)}px`;
        panel.style.maxHeight = `${Math.max(0, height - 24)}px`;
        const popup = panel.getBoundingClientRect();
        panel.style.left = `${Math.max(viewportLeft + 12, Math.min(anchor.right - popup.width, viewportLeft + width - popup.width - 12))}px`;
        panel.style.top = `${Math.max(viewportTop + 12, Math.min(anchor.bottom + 6, viewportTop + height - popup.height - 12))}px`;
      }
    }
  };
  const schedule = (): void => { if (!disposed && frame === 0) frame = requestAnimationFrame(position); };
  const resize = new ResizeObserver(schedule);
  resize.observe(host); resize.observe(body); resize.observe(panel);
  const source = body.querySelector<HTMLElement>('.body-text > :first-child');
  if (source !== null) resize.observe(source);
  const mutation = new MutationObserver(schedule);
  mutation.observe(panel, { attributes: true, attributeFilter: ['class'] });
  if (root !== null) mutation.observe(root, { attributes: true, attributeFilter: ['data-layout'] });
  const close = (): void => {
    if (row.dataset['glossMode'] !== 'compact' || panel.classList.contains('editing')) return;
    panel.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false');
  };
  const outside = (event: Event): void => {
    if (event.target instanceof Node && !panel.contains(event.target) && !toggle.contains(event.target)) close();
  };
  const escape = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !panel.classList.contains('editing') && panel.classList.contains('open')) {
      close(); toggle.focus(); event.stopPropagation();
    }
  };
  document.addEventListener('pointerdown', outside);
  panel.addEventListener('keydown', escape); toggle.addEventListener('keydown', escape);
  host.addEventListener('scroll', schedule, { passive: true });
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  void document.fonts.ready.then(schedule); schedule();
  return () => {
    disposed = true; cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect();
    document.removeEventListener('pointerdown', outside);
    panel.removeEventListener('keydown', escape); toggle.removeEventListener('keydown', escape);
    host.removeEventListener('scroll', schedule);
    window.visualViewport?.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('scroll', schedule);
  };
}
