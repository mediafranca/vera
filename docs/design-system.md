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

Archivo canónico: `packages/web/src/tokens.ts`.

Los tokens tienen valor dual (claro/oscuro), son editables en ejecución y se almacenan en
`localStorage` como `DesignLibrary` y sincronizados al servidor.

### Color

| Token | Claro | Oscuro | Uso |
|-------|-------|--------|-----|
| `--bg` | `#e6ebe9` | `#2e0024` | Fondo principal |
| `--bg-raised` | `#e8ebf1` | `#390e30` | Fondo elevado |
| `--text` | `#454f6e` | `#cde0cf` | Texto principal |
| `--text-dim` | `#636878` | `#a4a696` | Texto atenuado |
| `--rule` | `#454f6e21` | `#5220606e` | Líneas y bordes (con alfa) |
| `--accent` | `#a84a0b` | `#ee895d` | Acción principal |
| `--node-central` | `#045591` | `#ec5f22` | Página central del mapa |
| `--node-text` | `#393a3c` | `#acc8af` | Páginas del mapa |
| `--link-stroke` | `#767c7a` | `#7b767a` | Aristas neutras |
| `--link-in` | `#045591` | `#6fa8d0` | Aristas entrantes |
| `--link-out` | `#a84a0b` | `#ee895d` | Aristas salientes |
| `--warm` | `#d4645e` | `#ec9d98` | Énfasis cálido |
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

### Presentaciones

La sección **Apariencia → Presentaciones** gobierna las medidas comunes de las
láminas. `VERA: Presentaciones.css` sigue siendo la fuente canónica, editable y
versionada; consume estos tokens y puede añadir reglas confinadas al escenario.

| Token | Reserva | Uso |
|-------|---------|-----|
| `--presentation-font-size` | `1.45rem` | Escala de la prosa |
| `--presentation-line-height` | `1.67` | Ritmo vertical |
| `--presentation-heading-weight` | `650` | Peso de títulos (acotado entre 500 y 900) |
| `--presentation-heading-spacing` | `-0.02em` | Espaciado de títulos |
| `--presentation-slide-inline` | `clamp(2rem, 6vw, 5rem)` | Márgenes laterales |
| `--presentation-content-width` | `min(48em, 88vw)` | Ancho de lectura |
| `--presentation-children-gap` | `0.8rem` | Separación entre niveles |
| `--presentation-media-max-height` | `58vh` | Alto máximo de medios ordinarios |
| `--presentation-caption-scale` | `0.5em` | Escala de procedencia |

**Restituir presentación** repone sólo estos tokens y registra una nueva
revisión de la CSS predeterminada. La versión anterior permanece en la historia.

### Mapa

Los colores de nodos y aristas siguen perteneciendo al tema. **Apariencia →
Mapa** añade control fino común a 2D y 3D sobre la geometría del dibujo:

| Token | Reserva | Uso |
|-------|---------|-----|
| `--map-cloud-core-opacity` | `0.62` | Opacidad central del gradiente |
| `--map-cloud-middle-offset` | `66%` | Extensión del núcleo |
| `--map-cloud-middle-opacity` | `0.4` | Opacidad intermedia |
| `--map-edge-width` | `1` | Grosor de aristas neutras |
| `--map-focused-edge-width` | `1.5` | Grosor al señalar una relación |
| `--map-node-outline-width` | `1.6` | Contorno del nodo señalado |

Los renderizadores acotan los valores numéricos antes de dibujar. **Restituir
mapa** repone este grupo sin tocar el tema, la lectura ni Presentación.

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

La interfaz admite `es-CL` y `en`; el castellano chileno es la fuente canónica
y el fallback. `i18n.ts` mantiene un catálogo tipado con paridad obligatoria,
la preferencia local del dispositivo y wrappers de `Intl.*` (`formatDate`,
`formatNumber`, `formatBytes`, ordenamiento, plurales, etc.). La traducción se
aplica sólo a la interfaz: nunca altera páginas, títulos, valores, identidades
ontológicas ni autoría del corpus.

La migración avanza por superficies completas. El shell, el Centro de VERA y
el gobierno federado son el primer corte; las demás superficies conservan
castellano hasta cubrir también sus estados vacíos, de carga, error y
confirmación. La deuda restante se mantiene explícita en la matriz de
trazabilidad, en lugar de presentar como terminada una interfaz mezclada.

### Tokens de consistencia (en `styles.css`, no editables)

| Categoría | Tokens |
|-----------|--------|
| Espaciado | `--space-xs` (.25rem) a `--space-4xl` (4rem) |
| UI font sizes | `--ui-xs` (.65rem) a `--ui-xl` (1.15rem) |
| Border radius | `--radius-sm` (3px), `--radius-md` (.35rem), `--radius-full` (999px) |
| Elevación | `--shadow-sm`, `--shadow-md`, `--shadow-lg` |
| Capas z-index | `--z-base` (0), `--z-dropdown` (10), `--z-sticky` (20), `--z-overlay` (50), `--z-modal` (100) |
| Movimiento | `--duration-fast` (120ms), `--duration-normal` (200ms), `--easing` (ease) |

### Accesibilidad

- Todos los tokens de color pasan WCAG 2.1 AA (script: `scripts/check-contrast.ts`)
- Focus ring global: `2px solid var(--accent)` con `outline-offset: 2px`
- Controles principales ≥ 44px; mínimo en la app: 24px
- `prefers-reduced-motion: reduce` respetado en 10+ bloques

### Helpers UI

- `confirm-dialog.ts`: `veraConfirm()` y `veraAlert()` reemplazan los diálogos
  bloqueantes del navegador con `<dialog>` nativo estilizado

## Deuda de diseño conocida

- ~~Border-radius sin tokens~~ ✓ Migrado a `--radius-*`
- ~~Sombras mezclando `color-mix` con `rgb()` hardcoded~~ ✓ Migrado a `color-mix(var(--text))`
- ~~z-index sin capas nombradas~~ ✓ Migrado a `--z-*`
- Espaciado sin migrar (tokens `--space-*` definidos, valores ad hoc aún sin reemplazar)
- 20+ tamaños de fuente sub-1rem sin migrar a `--ui-*`
- CSS monolítico de 13K+ líneas (secciones nombradas, pero un solo archivo)
- Sin componente botón reutilizable
- `outliner.ts` concentra 10.366 líneas de lógica UI
- Cadenas visibles aún fuera del catálogo en las superficies no migradas
