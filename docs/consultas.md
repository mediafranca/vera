# Consultas

Una consulta es un bloque cuyo primer carácter significativo es `?`. Vera la
evalúa al leer la página y dibuja la respuesta debajo. La respuesta es una vista
del grafo vigente: no se copia ni se guarda.

## Forma general

```text
? condiciones ; presentación
```

Las condiciones se combinan con `+` (y), `*` (o), `!` (no) y paréntesis. Vera
rechaza una mezcla ambigua de `+` y `*`; exige paréntesis en vez de aplicar una
precedencia invisible.

| Forma | Selecciona |
|---|---|
| `tipo=Proyecto` | páginas cuya propiedad `tipo` contiene ese valor |
| `concepto=` | páginas que llevan la propiedad, cualquiera sea su valor |
| `~pictogramas` | páginas con ese texto en alguno de sus bloques |
| `->[[EAD]]` | páginas que enlazan a EAD |
| `<-[[EAD]]` | páginas enlazadas desde EAD |
| `-[forma parte de]->[[PICTOS.net]]` | origen de una relación explicada |
| `<-[forma parte de]-[[PICTOS.net]]` | destino de una relación explicada |
| `^[[Proyecto PICTOS]]` | esa página exacta |
| `^.` | la página donde está escrito el bloque de consulta |
| `[ ]`, `[/]`, `[x]` | tareas por hacer, haciendo o hechas |
| `[*]` | tareas en cualquier estado |

Los nombres y valores humanos ignoran caja y diacríticos. Una propiedad múltiple
se consulta por cada respuesta: `concepto=EAD` encuentra
`concepto:: contactos, PUCV, EAD, arquitectura`. Las identidades técnicas, como
`participant:cotito`, permanecen exactas.

## Presentaciones

- sin sufijo: lista de páginas;
- `; tabla`: tabla de páginas;
- `; bloques`: bloques concretos que sostienen la respuesta;
- `; bloques por página`: los mismos bloques agrupados por origen;
- `; kanban`: tareas distribuidas en **por hacer**, **haciendo** y **hecho**.

Cambiar la presentación conserva la selección. Un kanban no crea tarjetas ni una
base paralela: muestra y edita los bloques de tarea originales.

## Ejemplos

```text
? tipo=Persona + concepto=EAD ; tabla
```

Personas cuya ficha declara EAD entre sus conceptos.

```text
? tipo=Proyecto + ( concepto=accesibilidad * concepto=pictogramas ) ; tabla
```

Proyectos sobre accesibilidad o pictogramas. Los paréntesis hacen explícita la
alternativa dentro de la conjunción.

```text
? tipo=Persona + ~"diseño de interacción" ; tabla
```

Personas con esa frase en el cuerpo de su página.

## Gestión de proyectos

Las tareas de un proyecto son bloques ordinarios en su página. Sus marcas son
`[ ]`, `[/]` y `[x]`; pulsar la casilla cambia el mismo bloque y conserva su
historia.

### Pendientes del proyecto abierto

```text
? ^. + ( [ ] * [/] ) ; bloques
```

Reúne lo que está por hacer o en curso dentro de la página que contiene la
consulta.

### Pendientes de otro proyecto

```text
? ^[[PICTOS.net]] + ( [ ] * [/] ) ; bloques
```

El título entre dobles corchetes resuelve una página exacta. Así una consulta
puede vivir en un panorama general sin confundir proyectos de nombres parecidos.

### Kanban del proyecto abierto

```text
? ^. + [*] ; kanban
```

La vista conserva las tres columnas incluso cuando alguna está vacía. Cambiar el
estado desde ella edita la tarea canónica; al volver a abrir la página, la
consulta se calcula de nuevo.

### Panorama de varios proyectos

```text
? ( ^[[PICTOS.net]] * ^[[Vera Clip]] ) + ( [ ] * [/] ) ; bloques por página
```

Agrupa los pendientes por proyecto. Para un tablero único se puede cambiar sólo
la presentación a `; kanban`; cada tarjeta conserva el nombre de su página de
origen.

## Límites actuales

- La comparación ordenada de fechas todavía no forma parte del lenguaje; se
  puede consultar un `plazo` exacto, pero aún no «antes del viernes».
- `^.` requiere una consulta alojada en una página. En una llamada API sin
  contexto selecciona vacío.
- `; bloques` enseña evidencia positiva de la selección. No convierte todas las
  propiedades de una página coincidente en bloques.

Estos límites son explícitos: una consulta incomprensible devuelve un error con
su posición; nunca se disfraza como una respuesta vacía.
