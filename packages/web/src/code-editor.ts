// El editor de código de un proceso: CodeMirror 6 con los colores de Vera.
//
// Se carga aparte, sólo cuando una página muestra un proceso con código: el
// resto de Vera no lo paga. Los colores no viven aquí: el resaltado emite
// clases `tok-*` y styles.css las pinta con los tokens del tema.

import { completeFromList } from '@codemirror/autocomplete';
import { indentWithTab } from '@codemirror/commands';
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
import { syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import { keymap, placeholder } from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { EditorView, basicSetup } from 'codemirror';

export interface CodeEditorOptions {
  value: string;
  readOnly: boolean;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  /** Ctrl/Cmd+Enter. */
  onRun: () => void;
  /** Escape, cuando no hay nada que cerrar dentro del editor. */
  onLeave: () => void;
}

export interface CodeEditor {
  /** Enfoca, con el cursor donde estaba si se dice dónde. */
  focus: (at?: number) => void;
  cursor: () => number;
  destroy: () => void;
}

/** Lo que el recinto pone a mano del programa, además de JavaScript. */
const veraNames = javascriptLanguage.data.of({
  autocomplete: completeFromList([
    { label: 'entrada', type: 'variable', detail: 'el texto del bloque de entrada, o null' },
    { label: 'display', type: 'function', detail: 'muestra un valor o un nodo' },
    { label: 'tabla', type: 'function', detail: 'filas como tabla, para display' },
    { label: 'html', type: 'function', detail: 'plantilla que construye HTML' },
    { label: 'svg', type: 'function', detail: 'plantilla que construye SVG' },
  ]),
});

export function mountCodeEditor(parent: HTMLElement, options: CodeEditorOptions): CodeEditor {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.value,
      extensions: [
        // Antes que el mapa por omisión, donde Mod-Enter inserta una línea.
        Prec.high(keymap.of([{ key: 'Mod-Enter', run: () => { options.onRun(); return true; } }])),
        basicSetup,
        javascript(),
        veraNames,
        syntaxHighlighting(classHighlighter),
        // Después del resto: Escape cierra primero el autocompletar o la
        // búsqueda, y sólo si no había nada que cerrar saca el foco.
        keymap.of([indentWithTab, { key: 'Escape', run: () => { options.onLeave(); return true; } }]),
        // La columna de Vera es angosta: las líneas largas se pliegan en vez de
        // desplazar el código bajo el margen, donde el autocompletar pierde su ancla.
        EditorView.lineWrapping,
        placeholder(options.placeholder),
        EditorState.readOnly.of(options.readOnly),
        EditorView.editable.of(!options.readOnly),
        EditorView.contentAttributes.of({ 'aria-label': options.label }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.onChange(update.state.doc.toString());
          if (update.focusChanged && !update.view.hasFocus) options.onBlur();
        }),
        // Las teclas del código son del código: el outliner no sangra ni navega.
        EditorView.domEventHandlers({ keydown: (event) => { event.stopPropagation(); return false; } }),
      ],
    }),
  });
  return {
    focus: (at) => {
      if (at !== undefined) view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } });
      view.focus();
    },
    cursor: () => view.state.selection.main.head,
    destroy: () => view.destroy(),
  };
}
