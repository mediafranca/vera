# Sistema de diseño de Vera

Vera v0.10.2 · Última revisión: 2026-11-30

## Filosofía

Vera es una infraestructura soberana de memoria intelectual personal. Su diseño
comunica eso: cada decisión visual es una declaración de gobernanza.

1. **Soberanía visible.** El usuario gobierna su propio sistema de diseño desde
   dentro de Vera (`@guarantee EditableDesignSystem`). Los tokens se editan, se
   nombran, se exportan.
2. **Legibilidad antes que espectáculo.** `--line-height: 1.744`, columnas de
   `45em`, IBM Plex Sans — una superficie que no fatiga.
3. **Deliberación, no automatismo.** Cada control del HTML lleva comentario
   explicando por qué existe y por qué está donde está.
4. **Lo que se gobierna se ve.** Las hojas de estilo son páginas del corpus,
   validadas por `GovernedStylesheetApplication` con 8 invariantes formales.
5. **Español como lengua nativa.** Todo nació en castellano chileno.

## Tokens de diseño

Archivo canónico: `packages/web/src/tokens.ts` (842 líneas).

23 tokens con valor dual (claro/oscuro), runtime-editable, almacenados en
`localStorage` como `DesignLibrary` y sincronizados al servidor.

### Color

| Token | Claro | Oscuro | Uso |
|-------|-------|--------|-----|
| `--bg` | `#e6ebe9` | `#2e0024` | Fondo principal |
| `--bg-raised` | `#e8ebf1` | `#390e30` | Fondo elevado |
| `--text` | `#454f6e` | `#cde0cf` | Texto principal |
| `--text-dim` | `#6b7080` | `#a4a696` | Texto atenuado |
| `--rule` | `#454f6e21` | `#5220606e` | Líneas y bordes (con alfa) |
| `--accent` | `#a84a0b` | `#ee895d` | Acción principal |
| `--node-central` | `#045591` | `#ec5f22` | Página central del mapa |
| `--node-text` | `#393a3c` | `#acc8af` | Páginas del mapa |
| `--link-stroke` | `#767c7a` | `#7b767a` | Aristas neutras |
| `--link-in` | `#045591` | `#6fa8d0` | Aristas entrantes |
| `--link-out` | `#a84a0b` | `#ee895d` | Aristas salientes |
| `--warm` | `#e6706a` | `#ec9d98` | Énfasis cálido |
| `--voice` | `#c0392b` | `#e05545` | Grabación activa |
| `--success` | `#2b7449` | `#73d69a` | Éxito |
| `--warning` | `#8a5912` | `#e0ae51` | Advertencia |
| `--danger` | `#9f2525` | `#e06f67` | Fallo y acción destructiva |

### Tipografía

| Token | Valor | Uso |
|-------|-------|-----|
| `--font-body` | `'IBM Plex Sans', system-ui, sans-serif` | Texto de lectura |
| `--font-ui` | `system-ui, sans-serif` (claro) / `'IBM Plex Sans', system-ui, sans-serif` (oscuro) | Interfaz |
| `--font-mono` | `'IBM Plex Mono', ui-monospace, Menlo, monospace` | Código |
| `--text-size` | `15px` / `16px` | Tamaño base |
| `--line-height` | `1.744` | Interlineado |

### Métricas

| Token | Valor | Uso |
|-------|-------|-----|
| `--content-width` | `45em` / `40em` | Ancho de columna |
| `--indent` | `1.25rem` | Sangría por nivel |
| `--phone-scale` | `1.35` | Escala en teléfono |

### Encabezados (en `styles.css`, no editables)

| Token | Valor |
|-------|-------|
| `--head-2` | `1.3rem` |
| `--head-3` | `1.12rem` |
| `--head-4` | `1rem` |
| `--head-5` | `0.92rem` |
| `--head-line` | `1.25` |

### Form controls (en `styles.css`, no editables)

| Token | Valor |
|-------|-------|
| `--form-control-height` | `2.75rem` |
| `--form-control-radius` | `.35rem` |
| `--form-control-padding-inline` | `.7rem` |

## Fuentes

Todas autoalojadas en `/fonts/`, sin CDN.

- **IBM Plex Sans** — variable, peso 100-700, latin, WOFF2. Cuerpo y UI.
- **IBM Plex Mono** — pesos 400 y 600 discretos. Código y Markdown.
- **Roboto Serif** — variable, peso 100-900, ancho 62.5-100%, eje óptico.
  Normal e itálica. Poesía y textos literarios.

## Iconos

Archivo: `packages/web/src/icons.ts` (~65 iconos).

SVG inline con `currentColor`, `aria-hidden="true"`, `focusable="false"`.
Invariante `IconsAreDecorative` garantiza que ningún icono sustituya texto
accesible. Mezcla curada de Feather 4.29, Tabler, Lucide, Streamline Plump y
propios (marca Vera, mapas).

## CSS

Un solo archivo: `packages/web/src/styles.css` (13.366 líneas, ~364 KB).
Organizado en secciones con comentarios `/* --- Nombre --- */`.
Sin preprocesador, sin CSS modules, sin utility classes.

1.865 referencias `var(--*)`. Top 5: `--accent` (442), `--text-dim` (318),
`--rule` (286), `--text` (186), `--font-ui` (160).

227 usos de `color-mix(in srgb, ...)` para variantes de opacidad y tintado.

### Breakpoints

| Punto | Uso principal |
|-------|---------------|
| `640px` | Punto principal móvil/escritorio (12 usos) |
| `520px` | Teléfonos pequeños |
| `700px` | Tablets estrechos |

### Media queries de accesibilidad

- `prefers-reduced-motion: reduce` — 10+ bloques
- `hover: none` / `pointer: coarse` — adaptación táctil

## Patrones UI

| Patrón | Implementación |
|--------|----------------|
| Diálogos | `<dialog>` nativo + `showModal()` + `form method="dialog"` |
| Formularios inline | `fields.ts`: `editInPlace()`, `editWrappedInPlace()` |
| Autocomplete | `autocomplete.ts` máquina de estados pura |
| Configuración | `configurationField(label, control, state, note)` |
| Router | `router.ts`: `parseRoute()` + `window.history` |

## Invariantes formales (Allium)

- `EditableDesignSystem` — el usuario puede editar tokens de diseño
- `IconsAreDecorative` — iconos son decorativos, el texto accesible va aparte
- `HeadingsKeepAReadableHierarchy` — los encabezados no saltan niveles
- `GovernedStylesheetApplication` — hojas de estilo validadas con 8 invariantes
- `StylesDoNotCallOutside` — sin `@import`, sin `url()`, sin recursos externos

## Gobernabilidad

Los tokens se editan desde el panel de tokens dentro de Vera (Centro de Vera →
Diseño). Los cambios:

1. Se aplican en tiempo real vía `root.style.setProperty()`
2. Se guardan en `localStorage` como `DesignLibrary`
3. Se sincronizan al servidor vía `PUT /workspace`
4. Se pueden exportar/importar como JSON

Los named designs (temas) separan tokens de color de tokens comunes
(tipografía, espaciado). El usuario puede crear, renombrar, resetear y
compartir diseños.

## Estado del i18n

Vera es monolingüe es-CL. No hay librería i18n, ni archivos de locale, ni
selector de idioma. ~999 strings hardcoded en español en los módulos TS.
Fechas y números formateados con `Intl.*('es-CL')` hardcoded en 41 archivos.

## Deuda de diseño conocida

- Espaciado sin escala formal (valores ad hoc con diferencias de 0.05rem)
- 20+ tamaños de fuente sub-1rem sin patrón
- Border-radius sin tokens (mezcla de px y rem)
- Sombras mezclando `color-mix` con `rgb()` hardcoded
- z-index sin capas nombradas (rango: 0 a 2147483647)
- CSS monolítico de 13K líneas
- Sin componente botón reutilizable
- `outliner.ts` concentra 10.366 líneas de lógica UI
