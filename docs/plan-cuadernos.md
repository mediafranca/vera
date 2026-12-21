# Plan: la página como programa

Estado (2026-12-20): `specs/reactive-notebook.allium` pasa `allium check`;
`packages/core/src/notebook.ts` calcula dependencias, estados y el alcance de un
Play, con pruebas; la fase 1 ya se ve en la interfaz: `/proceso` declara un
proceso JavaScript que corre aislado en el navegador. La [matriz de trazabilidad](plan-maestro/matriz-trazabilidad.md)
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
| Un solo elemento ejecutable, el proceso; «celda» nombra su régimen de cálculo, no otro bloque | Decidido |
| La fuente del proceso dice dónde se ejecuta, su lenguaje, su entrada y si su código se ve | Decidido |
| La entrada puede ser ninguna: ahí parte la cadena | Decidido |
| Declarar un proceso escribe una plantilla con valores por omisión que se cambian en la fuente | Decidido |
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
| 2 | Espacio común, valores entre celdas, controles, estados y Play | Un control que mueve un gráfico | Hecho, con lo que se anota abajo |
| 3 | Fuentes: archivos propios y direcciones gobernadas, tabla | Un CSV propio y una API pública | Hecho, con lo que se anota abajo |
| 4 | Cadena mixta con `/proceso`, ejecutor uniforme | PICTOS con un solo Play | Pendiente |
| 5 | Otros lenguajes: SQL y Python en el recinto; nativos como proceso | Una consulta sobre una hoja de cálculo | Pendiente |
| 6 | Vista guardada en papel y publicación, exportación | Un cuaderno publicado | Pendiente |

### Qué entrega la fase 1 y qué deja

`/proceso` escribe esta plantilla en el bloque, y todo en ella se puede cambiar:

````text
```proceso
ejecutor: navegador
lenguaje: js
entrada: ((bloque anterior))    o    entrada: ninguna
código: visible                 o    código: oculto
---
display(entrada ?? "hola")
```
````

El programa recibe el texto del bloque de entrada en `entrada` —`null` si no
tiene—, y dispone de `display(valor)` y de las plantillas `html` y `svg`. Un
gráfico se dibuja hoy con SVG escrito a mano, porque Plot todavía no está
empaquetado. El proceso que ejecuta el servidor sigue existiendo con su misma
fuente (`definición`, `versión`, `entrada`) y se declara con `/proceso-vera`.
Queda fuera de este corte, a sabiendas:

- **Un proceso no entrega aún su resultado a otro.** La entrada es el texto de
  un bloque corriente. Si el antecesor es otro proceso, Play queda
  deshabilitado y lo dice. Lo resuelven los valores con nombre de la fase 2 y
  la cadena de la fase 4.
- **Un solo comando.** `/proceso-vera` existe para no perder el proceso del
  servidor mientras su fuente no declare el ejecutor igual que el del
  navegador. Unificar las dos fuentes es la pregunta del ejecutor uniforme.
- **La vista guardada.** Al recargar, el proceso vuelve a «Sin ejecutar» sin
  resultado. Guardar la última vista como derivado es de la fase 6.
- **Ocultar todos a la vez.** Cada proceso guarda su elección; el gesto de
  página espera al bloque del espacio común.
- **El editor.** Es CodeMirror 6 (MIT), cargado aparte sólo cuando la página
  muestra un proceso con código: resalta, autocompleta JavaScript y los nombres
  del recinto, sangra con Tab y ejecuta con Ctrl/Cmd+Enter. Sus colores salen
  de los tokens de Vera. Guarda al ejecutar y al salir del editor; lo escrito y
  no guardado se pierde si se recarga la página sin salir de él.
- **El recinto.** El programa corre en un Worker dentro del iframe: no tiene
  DOM ni ventana, así que no puede navegar ni pedir una dirección, y el recinto
  lo termina al acabar, al fallar, al pulsar Detener o a los diez segundos. El
  iframe sólo presenta lo que el programa entrega con `display`: texto, o
  marcado `html`/`svg` que se sanea antes de mostrarse. Por eso un programa no
  recibe eventos de lo que dibuja; la interacción llega con los controles de la
  fase 2.
- **Las pruebas del recinto.** `browser-process.browser.test.ts` ejecuta el
  documento real en Chrome sin ventana: que nada llegue a la red, que un bucle
  sin fin se corte sin congelar la página, y que `svg` dibuje. Se salta, y lo
  dice, donde no hay Chrome ni Chromium (`CHROME_PATH`).

Las fases 1 a 4 cubren los cuatro usos. Cada una termina en una página de Vera
que la demuestra.

### Qué entrega la fase 2 y qué deja

Entrega:

- **Valores con nombre.** La plantilla del proceso gana una línea `nombre:`.
  Lo que el programa devuelve con `return` llega a los demás procesos de la
  página como una variable con ese nombre, y a `entrada` del proceso que lo
  declara como antecesor. El orden lo deciden las dependencias, no la posición.
- **Play en cadena.** Un Play ejecuta el proceso y los que dependen de él, y el
  botón dice antes cuántos son. Si falta algo anterior, el bloque dice qué
  falta y ofrece «Ejecutar lo que falta y este».
- **Parámetros.** `/parámetro` crea un control con nombre (deslizador, número,
  texto o casilla, según su fuente). Al moverlo, los procesos que lo usan se
  vuelven a ejecutar solos; al soltarlo, el valor queda guardado en la fuente.
- **Espacio común.** Nace solo, como bloque visible, con el primer proceso o
  parámetro de la página. Los parámetros viven bajo él.

Deja, a propósito:

- **Los valores viven en memoria.** Al recargar hay que ejecutar otra vez; la
  vista guardada es de la fase 6.
- **Qué usa un proceso se detecta por su nombre escrito en el código**, sin
  analizarlo: un nombre que nadie entrega no se anuncia antes y falla al
  ejecutar con el error del propio lenguaje.
- **El control y sus límites se editan en la fuente del parámetro**; no hay
  formulario para elegir tipo, mínimo, máximo ni paso.
- **No hay definiciones compartidas** en el espacio común (funciones o
  constantes como fuente): sólo parámetros.
- **Un proceso que ejecuta el servidor no entra en la cadena.** El bloque que
  depende de él lo dice. Es la fase 4.
- **Un resultado calculado fuera de pantalla puede quedar con más alto del
  necesario** hasta volver a ejecutarlo.

### Qué entrega la fase 3 y qué deja

Entrega:

- **Fuentes.** `/fuente` convierte un bloque que tiene un archivo adjunto o una
  dirección https en una fuente con nombre, bajo el espacio común. Los procesos
  la usan por ese nombre. Declararla no trae nada: se trae con su Play o cuando
  un proceso que la usa ofrece «Ejecutar lo que falta».
- **Archivos propios.** Vera admite ahora como adjunto un CSV, TSV o JSON (sólo
  si es texto). Un CSV llega al código como filas con sus columnas; los números
  llegan como números.
- **Direcciones gobernadas.** Una dirección de fuera sólo se trae si su servidor
  está en «Fuentes de datos» de la página «VERA: Incrustaciones». La trae el
  servidor de Vera, no el recinto, que sigue sin red.
- **Tabla.** `tabla(filas)` dibuja filas como tabla dentro del resultado, con
  un tope de filas a la vista.

Decisiones tomadas al implementar, por confirmar:

- **Lista aparte para datos.** Autorizar un servidor para incrustarse no lo
  autoriza como fuente de datos, ni al revés. Es más estricto que reutilizar la
  lista de incrustaciones.
- **Vera acepta archivos de datos.** Antes sólo aceptaba imágenes, audios y PDF.
- **Sólo quien administra la instancia trae fuentes remotas.**

Deja, a propósito:

- **El dato no se guarda.** Origen y hora se muestran mientras la página está
  abierta; al recargar hay que traerlo otra vez. Guardarlo es de la fase 6.
- **Sin hojas de cálculo** (xlsx, ods): sólo CSV, TSV, JSON y texto.
- **Tope de 750 kB por fuente remota**, el mismo de la investigación pública.
- **Sin cabeceras ni claves**: sólo direcciones públicas que responden a un GET.
- **Nombre, origen y formato se editan en la fuente del bloque**; no hay
  formulario.
- **El tamaño de una tabla grande entre procesos no se midió** (riesgo anotado
  en la sección 7).

## 6. Lo que bloquea cada fase

Las tres preguntas que decidían cómo se comporta Play las respondió Herbert
Spencer el 2026-12-20; quedaron registradas en la spec con sus palabras:

1. Cuando falta una entrada, el bloque muestra el problema y ofrece ejecutar lo
   que falta. Hecho en la fase 2.
2. Ante un proceso del servidor, la cadena pone un Play «en el servidor» y se
   ejecuta de un viaje. Es de la fase 4, y la lectura exacta está por confirmar.
3. Un control actualiza solos los procesos que dependen de él. Hecho en la
   fase 2.

Además fijó el rumbo de la fase 4: todo proceso es código, y pedir algo a un
modelo será una función dentro de él.

Las demás pueden esperar a su fase: ejecutor uniforme y espera de un agente
(fase 4), conexiones declaradas en el espacio común y cupo (fase 4), salidas
binarias (fase 4), código de agentes o de otra Vera (fase 2), lenguajes nativos
(fase 5). El nombre del bloque ya se decidió: proceso.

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
