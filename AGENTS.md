# Reglas de trabajo en VERA

## 1. Punto de partida

- Repositorio principal: `~/Sites/vera`
- Base: `origin/main`
- No trabajar directamente sobre `main`.
- No trabajar en `~/Sites/vera-production`: ése es el checkout desplegado.

## 2. Crear un worktree, no otro clon

```sh
git -C ~/Sites/vera fetch origin main
git -C ~/Sites/vera worktree add ~/Sites/vera-<tarea> \
  -b fix/<tarea> origin/main
cd ~/Sites/vera-<tarea>
```

Usar un nombre breve y específico, por ejemplo:

```sh
git -C ~/Sites/vera worktree add ~/Sites/vera-fix-enlaces \
  -b fix/enlaces-enriquecidos origin/main
```

## 3. Antes de tocar código

- Leer `AGENTS.md` si existe en el repositorio.
- Ejecutar `git status` y confirmar que el worktree está limpio.
- Inspeccionar implementación, specs Allium y pruebas relacionadas.
- Preservar cambios ajenos; nada de `reset --hard`, `force-push` ni reescritura
  de historia.

## 4. Alcance

- Corregir sólo el problema encargado.
- No modificar datos reales en `~/Sites/vera/data`.
- No alterar secretos, credenciales ni configuración de producción.
- No desplegar ni reiniciar `vera.service`.
- Si descubre una decisión de producto o autoridad, detener esa parte y
  consultarla.

## 5. Interfaz

- Reutilizar componentes, tokens y patrones visuales existentes.
- Ningún icono o control puede quedar sin función explícita.
- Mantener teclado, foco, rótulos accesibles, estados vacíos, error y espera.
- Añadir una prueba de no regresión para el problema corregido.

## 6. Verificación mínima

```sh
npm run typecheck
npm run spec
npm run traceability:check
npm test
npm run build
```

Además, ejecutar primero las pruebas focalizadas del área. Si el cambio afecta
Desktop, verificar también el paquete correspondiente.

## 7. Entrega

- Crear commits locales pequeños y legibles.
- Informar: rama, SHA, archivos cambiados, pruebas ejecutadas y cualquier
  pendiente.
- Cotito tiene autorización permanente para empujar, abrir PR, fusionar y
  desplegar cambios terminados y verificados de VERA; conserva snapshot y SHA
  previo como rollback. Esta autoridad no permite forzar historia ni descartar
  trabajo ajeno.
