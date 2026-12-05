# Gobierno axiomático: madurez de la interfaz

Esta escala describe evidencia de interacción, no madurez de la ontología ni
calidad visual subjetiva.

## Escala

1. **G0 — concepto.** La intención existe en textos o maquetas.
2. **G1 — demostrable.** Un patrón completo compila, previsualiza y publica por
   la puerta canónica.
3. **G2 — operable.** El recorrido funciona con teclado, estados redundantes al
   color, errores bloqueantes y lote atómico.
4. **G3 — consecuencias legibles.** La interfaz deriva casos admitidos,
   rechazados y reparaciones desde el plan.
5. **G4 — comprendida.** Personas no expertas anticipan correctamente caso,
   efecto y naturaleza hipotética antes de ver el veredicto.
6. **G5 — situada.** La misma vista separa casos hipotéticos del impacto sobre
   instancias reales y conserva trazabilidad.
7. **G6 — reversible y extensible.** El patrón hace round-trip completo; nuevos
   patrones sólo entran con el mismo contrato y evidencia.

## Estado al comenzar el corte 2

La GUI está en **G3 — consecuencias legibles**. El primer patrón es operable y
explica sus consecuencias, pero todavía no existe evidencia humana suficiente
para declarar G4. Las pruebas automatizadas sólo verifican que el instrumento
de evaluación calcula y presenta respuestas coherentes.

## Protocolo del corte 2

Cada participante no experto recibe tres tareas sobre dos axiomas, uno ya
existente y otro nuevo:

1. reconocer cuál valor admitiría la regla;
2. anticipar si la frase ampliaría la ontología;
3. distinguir casos hipotéticos de páginas reales del corpus.

La puerta mínima exige completar las seis decisiones sin ayuda del facilitador
y explicar con palabras propias qué ocurrirá antes de pulsar «Agregar a la
ontología». Se registran errores y dudas, no datos personales ni telemetría.

## Primera observación humana

La primera revisión de Herbert detectó dos fallos antes de completar el
protocolo:

1. el campo editable no comunicaba que allí se nombra una propiedad nueva,
   por ejemplo «fecha de término»;
2. el contraejemplo para `fecha` rechazaba una página enlazada, aunque una
   fecha canónica también puede enlazar a la bitácora de ese día.

El corte permanece en **G3**. La corrección explicita «tiene la propiedad
[nombre] con [un valor|varios valores] de tipo…» y deriva rechazos sólo cuando
el tipo aporta una restricción suficiente. Para `fecha` rechaza expresiones no
canónicas; para tipos abiertos declara que todavía no basta para decidir. El
protocolo debe repetirse sobre esta versión antes de considerar G4.

## Decisión para los patrones siguientes

«Axiomas» no crecerá como una sola frase con una gramática interminable.
Ofrecerá acciones especializadas que comparten el mismo contrato de gobierno:

- **Definir objeto y propiedad**, patrón del primer corte;
- **Definir relación**, con dominio, rango, inversa y rol;
- **Definir tipo o subtipo**, cuando su puerta tenga especificación y evidencia.

El caso rector para relaciones será: una banda musical es una organización,
tiene integrantes que son personas y esas personas cumplen el rol de músicos
en el contexto de esa banda. El contexto evita afirmar que toda persona sea
músico universalmente.
