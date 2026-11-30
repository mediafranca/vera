[English](VERSIONING.md)

# Versionado

Vera usa [SemVer](https://semver.org/lang/es/). Cada avance integrado incrementa
la versión raíz y actualiza `CHANGELOG.md`.

- PATCH: documentación, traducción, operación o corrección compatible.
- MINOR: capacidad compatible o ampliación observable del contrato público.
- MAJOR: ruptura deliberada que exige migración y ventana de compatibilidad.

Los paquetes internos pueden conservar versiones propias. Vera, Vera Conecta y
Vera Clip también evolucionan por separado; la compatibilidad se prueba extremo
a extremo y no se deduce de números iguales.
