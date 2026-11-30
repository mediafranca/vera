[English](LICENSE_EXPLAINED.md)

# La licencia de Vera, explicada

El texto que obliga es [`LICENSE`](LICENSE). Vera se distribuye bajo la
**GNU Affero General Public License, versión 3 solamente**
([`AGPL-3.0-only`](https://spdx.org/licenses/AGPL-3.0-only.html)).

## En una línea

**Cualquiera puede usar, estudiar, modificar y redistribuir Vera, incluso con
fines comerciales; si distribuye una versión modificada o permite usarla por
red, debe ofrecer a esas personas el código fuente correspondiente bajo la
misma licencia.**

## Por qué AGPL

Vera es software de red y su tesis exige reciprocidad. La GPL protege el código
cuando se distribuye, pero una versión modificada podría operar como servicio
sin entregar sus fuentes. La sección 13 de AGPL cubre ese caso: quienes
interactúan con el programa modificado a través de una red deben poder recibir
el código fuente correspondiente.

Esto hace que Vera sea software libre y open source. La licencia no discrimina
personas, organizaciones ni campos de actividad: una empresa puede usarla y
vender servicios basados en ella. Lo que no puede hacer es entregar u operar
para otros una Vera modificada ocultando ese código.

Se adopta la expresión SPDX `AGPL-3.0-only`: esta versión concreta, sin conceder
automáticamente versiones futuras de la licencia.

La licencia es una pieza de una cadena de soberanía, no la cadena completa. AGPL
mantiene abierto el programa y sus modificaciones de red; el diseño *local-first*
mantiene el corpus bajo gobierno de su persona; los formatos portables permiten
salir; la procedencia hace visibles las intervenciones; y los permisos separan
leer, escribir, publicar y entrenar. Ninguna de estas garantías reemplaza a las
otras.

VERA tampoco reclama propiedad sobre el recorrido intelectual que ayuda a
conservar. El programa puede registrar fuentes, revisiones y contribuciones para
hacerlas trazables, pero las notas, relaciones, medios y decisiones del corpus
siguen perteneciendo a sus titulares. Abrir el código no significa publicar la
memoria personal ni concederla para entrenar modelos.

## Qué puedo hacer

| Quiero… | ¿Puedo? |
| --- | --- |
| Instalar Vera y usarla para mi memoria | **Sí.** |
| Leer, estudiar y modificar el código | **Sí.** |
| Usarla en una empresa, universidad, escuela, ONG u organismo público | **Sí.** |
| Publicar o vender una copia o un fork | **Sí**, cumpliendo AGPL. |
| Alojar Vera para otras personas, cobrando o no | **Sí**, cumpliendo la obligación de fuente de red cuando corresponda. |
| Distribuir una versión modificada sin ofrecer su fuente correspondiente | **No.** |
| Operar una versión modificada por red sin ofrecer su fuente a quienes la usan | **No.** |
| Incorporar el núcleo AGPL a un programa propietario y distribuir el conjunto como cerrado | **No.** |

AGPL no impone royalty ni reserva el uso comercial a MediaFranca. La
sostenibilidad puede venir de alojamiento, instalación, soporte, formación,
integración y desarrollo contratado, pero no de cobrar permiso para ejercer las
libertades que la licencia ya concede.

## Autoría y contribuciones

La licencia de una contribución no borra su autoría. Quien contribuye conserva
los derechos sobre lo que escribió y acepta que su aporte se distribuya bajo
`AGPL-3.0-only`. No hay cesión patrimonial a MediaFranca por el mero hecho de
contribuir; la custodia de MediaFranca sobre la obra existente no se extiende
automáticamente a contribuciones ajenas.

Esto significa también que relicenciar más adelante contribuciones de terceros
bajo términos incompatibles requeriría el consentimiento de sus titulares. Vera
no exige hoy un acuerdo de cesión ni una licencia dual.

## Qué queda fuera

- **El corpus.** `data/`, `objects/` y `.env` están fuera de Git. Las notas,
  medios y demás contenido de cada persona son suyos y no quedan cubiertos por
  la licencia del programa.
- **Los recursos gráficos de terceros**, que conservan sus licencias indicadas
  en [`NOTICE`](NOTICE).
- **Las dependencias**, cada una bajo sus propios términos.
- **Allium**, el lenguaje de especificación de JUXT.

## Nota jurídica

Este archivo es una explicación práctica, no reemplaza el texto de `LICENSE` ni
asesoría legal. La interpretación definitiva para un caso concreto debe
revisarse con un profesional competente.
