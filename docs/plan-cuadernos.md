# Plan: la página como programa

Estado (2026-12-20): `specs/reactive-notebook.allium` pasa `allium check`;
`packages/core/src/notebook.ts` calcula dependencias, estados y el alcance de un
Play, con pruebas; la fase 1 ya se ve en la interfaz: `/celda` declara una celda
JavaScript que corre aislada. La [matriz de trazabilidad](plan-maestro/matriz-trazabilidad.md)
es la autoridad sobre el estado; este documento explica el porqué y el orden.

## 1. Qué se busca

Bloques programables dentro de una página de Vera, con la flexibilidad de los
cuadernos de Observable[^1] y sin abandonar lo que Vera ya garantiza: el bloque
como unidad, la fuente que sobrevive a la vista, la procedencia y el encierro de
todo lo que corre. Cuatro usos lo miden:

1. Trabajar con datos propios: tablas, CSV, JSON, hojas de cálculo.
2. Traer datos de Internet desde direcciones estructuradas, verlos e interactuar.
3. Declarar controles: deslizadores, campos, listas.
4. Encadenar bloques como un pipeline, con PICTOS como caso de prueba, usando
   motores de inferencia externos sin exponer credenciales.

Dos condiciones acompañan a los cuatro: no depender de un solo lenguaje, y poder
mostrar u ocultar el código.

## 2. Lo que Vera ya tenía

| Pieza | Dónde | Qué aporta |
| --- | --- | --- |
| Recinto aislado para HTML, p5.js y SVG | `web/src/executable-frames.ts`, `executable-content-sandbox.allium` | La frontera: lo que corre no alcanza el grafo |
| Bloque `/proceso` | `web/src/process-block.ts`, `executable-process-blocks.allium` | Una transformación por bloque, propuesta, aceptación y procedencia |
| Conexiones gobernadas por una página | `service-connections.allium` | El secreto vive fuera del registro y no vuelve al navegador |
| Registro de modelos de la instalación | `server/src/model.ts` | Modelo local, Ollama y proveedores externos por configuración |
| Solicitud persistente al bibliotecario | `block-as-request.allium`, `librarian-runtime.allium` | Un agente reclama y responde con sus propias credenciales |

Faltaban tres cosas: que un bloque nombre un valor y otro lo use, que los datos
entren como valores, y un editor de código.

## 3. Decisiones

La columna «Origen» distingue lo que Herbert Spencer decidió el 2026-12-20 de lo
que este plan propone y nadie objetó. La spec repite la marca en cada
invariante.

| Decisión | Origen |
| --- | --- |
| La celda es un bloque del outline; sólo corre lo declarado como celda | Decidido |
| Un recinto por celda; entre celdas sólo cruzan valores | Decidido |
| Un espacio común por página, creado al declarar la primera celda | Decidido |
| El espacio común es un bloque visible, no una propiedad del encabezado | Decidido |
| El espacio común no sale de la página: no se importa ni se comparte | Decidido |
| Las definiciones viajan como código y los valores como datos | Decidido |
| Al abrir la página nada corre; cada bloque muestra su última vista | Decidido |
| Un Play por bloque, y la ejecución sigue por lo que depende de él | Decidido |
| Ningún bloque corre sin sus entradas | Decidido |
| La inferencia pertenece a los procesos; una celda no llama a un modelo | Decidido |
| Cada fuente, parámetro y definición es un bloque hijo del espacio común | Propuesto |
| Los datos entran por Vera: archivos por nombre, direcciones gobernadas y fechadas | Propuesto |
| Cuatro estados visibles: sin entrada, listo, al día, desactualizado | Propuesto |
| La última vista se guarda como derivado y es lo que leen el papel, el sitio y un agente | Propuesto |
| Lo que está al día no se repite; lo corregido a mano se respeta | Propuesto |
| Play anuncia cuántos pasos ejecutará y cuántos gastan | Propuesto |

### Por qué un recinto por celda

En Observable todas las celdas comparten memoria. En Vera cada bloque ejecutable
ya corre en un recinto de origen opaco, y dos recintos sólo pueden enviarse
copias de datos. Había que ceder una de dos cosas: que las celdas fueran bloques
intercalados con la prosa, o que compartieran memoria. Se conservó lo primero. Lo
que se pierde, compartir funciones, lo devuelve el espacio común: una definición
se carga como código en cada celda que la necesita.

```mermaid
flowchart TB
  subgraph pagina[Página de Vera, con autoridad]
    outliner[Outliner: bloques con su fuente]
    orquestador[Orquestador: grafo, estados, plan de Play]
    comun[Espacio común: fuentes, parámetros, definiciones]
    puente[Puente de datos]
  end
  subgraph recintos[Recintos aislados, sin red]
    celdaA[Celda]
    celdaB[Celda]
  end
  subgraph servidor[Servidor de Vera]
    proceso[Procesos: inferencia y servicios]
    secretos[Conexiones y secretos]
  end
  orquestador <-->|valores| celdaA
  orquestador <-->|valores| celdaB
  comun -->|definiciones como código| celdaA
  comun -->|definiciones como código| celdaB
  puente <-->|bytes y solicitudes| proceso
  proceso --- secretos
```

### Dos regímenes en una misma cadena

Una celda calcula con lo que tiene: es local y repetible. Un proceso pide algo a
un modelo o a un servicio: cuesta y deja procedencia. La cadena de PICTOS mezcla
ambos: comprender y componer son procesos, producir es cálculo. Play los recorre
sin distinguirlos, pero anuncia cuántos pasos gastan.

## 4. Qué se toma de Observable

| Pieza | Decisión | Razón |
| --- | --- | --- |
| Runtime reactivo | Evaluar en la fase 2 | Es el grafo de dependencias, pequeño y con licencia ISC[^2] |
| Semántica de Notebooks 2.0 | Adoptar | JavaScript estándar; una celda declara nombres de nivel superior |
| Formato de archivo `<notebook>` | Sólo exportación | En Vera la unidad canónica es el bloque, no un archivo |
| Notebook Kit completo | No | Está orientado a construir sitios estáticos con Vite |
| Inputs y Plot | Adoptar, empaquetados | Sin CDN, como ya exige `P5RuntimeIsSovereign` |

El primer corte del grafo (`core/src/notebook.ts`) no depende de ninguna de
estas piezas: recibe lo que cada bloque entrega y usa, y calcula. El runtime de
Observable sólo haría falta si Vera adoptara la reejecución automática, que la
decisión de «un Play por bloque» dejó fuera por ahora.

## 5. Fases

| Fase | Entrega | Demostración en Vera | Estado |
| --- | --- | --- | --- |
| 0 | Spec y núcleo puro del grafo | Este documento | Hecho |
| 1 | Celda JS aislada, editor de código, mostrar y ocultar | Un gráfico | Hecho, con lo que se anota abajo |
| 2 | Espacio común, valores entre celdas, controles, estados y Play | Un control que mueve un gráfico | Pendiente |
| 3 | Fuentes: archivos propios y direcciones gobernadas, tabla | Un CSV propio y una API pública | Pendiente |
| 4 | Cadena mixta con `/proceso`, ejecutor uniforme | PICTOS con un solo Play | Pendiente |
| 5 | Otros lenguajes: SQL y Python en el recinto; nativos como proceso | Una consulta sobre una hoja de cálculo | Pendiente |
| 6 | Vista guardada en papel y publicación, exportación | Un cuaderno publicado | Pendiente |

### Qué entrega la fase 1 y qué deja

Una celda es un bloque cuya fuente entera es una valla `celda`, con el lenguaje
y, si corresponde, `oculto` en su primera línea. Se declara con `/celda`. Tiene
`display(valor)` y las plantillas `html` y `svg`; un gráfico se dibuja hoy con
SVG escrito a mano, porque Plot todavía no está empaquetado. Queda fuera de este corte, a sabiendas:

- **El nombre.** `celda` es provisional; es una constante (`CELL_FENCE`).
- **La vista guardada.** Al recargar, la celda vuelve a «Listo» sin resultado.
  Guardar la última vista como derivado es de la fase 6.
- **Ocultar todas a la vez.** Cada celda guarda su elección; el gesto de página
  espera al bloque del espacio común, que es donde tiene sentido ponerlo.
- **El editor.** Es un campo de texto monoespaciado con sangría y
  Ctrl/Cmd+Enter; no colorea sintaxis. Un editor con resaltado es una
  dependencia nueva y no se decidió cuál.
- **El plazo.** Diez segundos para que termine el nivel superior. Un bucle
  síncrono sin fin no se corta quitando el recinto; haría falta un Worker.

Las fases 1 a 4 cubren los cuatro usos. Cada una termina en una página de Vera
que la demuestra.

## 6. Lo que bloquea cada fase

Las nueve preguntas abiertas de la spec no pesan igual. Tres deciden cómo se
comporta Play y conviene responderlas antes de la fase 2:

1. Cuando falta una entrada, ¿Play queda deshabilitado o ejecuta primero lo que
   falta? `playPlan` implementa ambas respuestas tras un parámetro sin valor por
   omisión, de modo que la decisión no exige reescribir nada.
2. ¿La cadena avanza sobre salidas provisionales con un solo Aceptar, o se
   detiene en cada proceso? Hoy rige `AcceptedOutputsCanBecomeInputs`, que
   detiene la cadena.
3. ¿Un control ejecuta solas las celdas de cálculo que dependen de él, o sólo
   marca?

Las demás pueden esperar a su fase: ejecutor uniforme y espera de un agente
(fase 4), conexiones declaradas en el espacio común y cupo (fase 4), salidas
binarias (fase 4), código de agentes o de otra Vera (fase 2), nombre del bloque
(fase 1), lenguajes nativos (fase 5).

## 7. Riesgos

- **Peso de los recintos.** Una página con muchas celdas son muchos iframes. Se
  mitiga instanciando sólo lo visible; hay que medirlo en la fase 1.
- **Copia de datos grandes.** Una tabla pasa por copia entre celdas. Medir en la
  fase 3 antes de prometer tamaños.
- **Tamaño del instalador.** Los lenguajes del recinto deben ser descargas
  opcionales.
- **Descarga de direcciones desde el servidor.** En un servidor con red privada
  hay que rechazar rangos internos, o una fuente podría leer la red local.
- **Confusión entre regímenes.** La celda y el `λ` deben distinguirse sin leer
  código.

## 8. Credenciales

Ninguna celda recibe un secreto. Un bloque que necesita una inteligencia
específica es un proceso, y un proceso puede pedir su trabajo por tres caminos
que ya tienen raíz en Vera: una conexión gobernada con su secreto, el modelo de
la instalación, o una solicitud que un agente externo reclama y resuelve con sus
propias credenciales. Falta declararlos de modo uniforme; es una de las
preguntas abiertas.

Queda una inconsistencia por resolver fuera de este plan: la página
«Integración Vera–PICTOS» propone guardar la clave de PICTOS en el `.env`,
mientras `service-connections.allium` pide un almacén de secretos. No se
verificó cuál de los dos usa hoy la implementación.

[^1]: Observable Notebooks 2.0 y Notebook Kit: <https://observablehq.com/notebook-kit/>.
[^2]: Licencia de Notebook Kit según su repositorio: <https://github.com/observablehq/notebook-kit>. La licencia y las dependencias del runtime deben confirmarse antes de adoptarlo; este plan no las verificó.
