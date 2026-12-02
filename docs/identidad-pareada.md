# Vínculo humano pareado entre dos Veras

Este circuito demuestra que dos participantes locales representan a la misma
persona sin publicar su raíz portable ni transferir permisos entre bibliotecas.
Cada relación recibe dos presentaciones opacas distintas.

## Requisitos

- La persona conserva su paquete `raiz.json` fuera de Vera.
- Existe un participante humano activo para esa persona en cada Vera.
- En **Mi perfil** se leen, para cada extremo, el identificador `vera:…` y el
  identificador `participant:…`.
- Cada operador puede ejecutar los comandos localmente contra su propia base.

La raíz privada nunca se entrega a la otra Vera. Sólo viajan el vínculo firmado,
la designación de coordinadora y, si hace falta, la revocación.

## 1. Crear el vínculo

En la máquina que custodia `raiz.json`:

```sh
npm run identity:create-pairwise-link -- \
  /ruta/raiz.json \
  vera:primera participant:persona-en-primera \
  vera:segunda participant:persona-en-segunda \
  /ruta/vinculo.json
```

`vinculo.json` queda con modo `0600`. Contiene material público y una prueba
firmada, nunca la llave privada.

## 2. Importarlo una vez en cada Vera

En cada máquina, usando su propia base:

```sh
npm run identity:import-pairwise-link -- /ruta/vera.sqlite /ruta/vinculo.json
```

La importación sólo funciona si el paquete nombra la identidad federada de esa
Vera y un participante humano activo. Es idempotente. No crea roles,
concesiones, membresías, agentes ni acceso a superficies.

Después, **Mi perfil → Vínculos con otras Veras** muestra el extremo remoto y la
presentación local propia de esa relación.

## 3. Designar o reemplazar coordinadora de recuperación

La persona firma la designación con su paquete offline:

```sh
npm run identity:appoint-recovery-coordinator -- \
  /ruta/raiz.json vera:segunda /ruta/coordinadora.json
```

Cada Vera vinculada que deba conocer la decisión la importa:

```sh
npm run identity:import-recovery-coordinator -- \
  /ruta/vera.sqlite /ruta/coordinadora.json
```

Una designación posterior reemplaza la anterior. La raíz, los participantes,
la autoría y los agentes permanecen iguales.

## 4. Recuperar el acceso tras perder todos los dispositivos

La persona firma una prueba de recuperación dirigida a una Vera y a su
participante local:

```sh
npm run identity:create-portable-recovery -- \
  /ruta/raiz.json vera:primera participant:persona-en-primera \
  /ruta/recuperacion.json
```

El operador de esa Vera la consume localmente:

```sh
npm run identity:recover-portable-root -- \
  /ruta/vera.sqlite /ruta/recuperacion.json
```

El comando entrega una URL breve para matricular una passkey nueva. Sólo funciona
cuando no queda ningún dispositivo activo; si todavía existe uno, ese dispositivo
debe coaprobar la recuperación. El paquete se usa una sola vez y el evento queda
auditable en **Mi perfil** sin conservar la firma privada.

## 5. Revocar el vínculo

La persona crea una revocación portable:

```sh
npm run identity:create-pairwise-revocation -- \
  /ruta/raiz.json /ruta/vinculo.json /ruta/revocacion.json
```

Se importa en ambos extremos:

```sh
npm run identity:import-pairwise-revocation -- \
  /ruta/vera.sqlite /ruta/revocacion.json
```

La revocación impide reutilizar esa relación para atribuciones futuras. Conserva
la persona, su raíz local y la historia ya registrada.

## Prueba con otra persona

El piloto debe comprobar, en este orden:

1. ambos extremos muestran presentaciones opacas diferentes;
2. importar el mismo paquete otra vez no duplica el vínculo;
3. ninguna Vera obtiene roles o permisos nuevos;
4. cambiar la coordinadora conserva la misma raíz;
5. perder todos los dispositivos permite abrir una matrícula nueva con un paquete dirigido y no repetible;
6. la revocación aparece en ambas Veras y no altera autoría previa.
