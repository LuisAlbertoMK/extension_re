# Cómo trabajar con las dos ramas

Este repositorio tiene dos ramas con propósitos distintos. La carpeta que cargas en Chrome
es siempre la misma (`social-reborn-toolkit/`), así que **cambiar de rama cambia el código
que se ejecuta**: después de cada `git checkout` hay que recargar la extensión en
`chrome://extensions` y recargar la pestaña del juego.

## Ramas

| Rama | Contenido | Estado |
| --- | --- | --- |
| `main` | Producción: recolectores de carne (meat) y madera (wood), versión 2.14.0. | Solo recibe versiones ya probadas en el juego. |
| `pruebas` | Desarrollo e integración: meat, wood, resources y social, versión 2.22.0. | Todo cambio nuevo entra acá primero; pendiente de prueba en el juego. |

La ventana de la extensión (popup) muestra la rama al lado de la versión:
`v2.14.0 (main)` o `v2.22.0 (pruebas)`. Así sabes de un vistazo qué versión está cargada.

## Reglas

1. Todo cambio (código, tests y docs) va primero a `pruebas`.
2. `main` no recibe trabajo directo. Una versión pasa a `main` solo cuando la suite está
   verde y ya se probó en el juego:

   ```
   git checkout main
   git merge --no-ff pruebas
   git push origin main
   ```

3. Las ramas de trabajo puntuales salen de `pruebas` y vuelven a `pruebas`; nunca se
   fusionan directo en `main`.
4. Cada release sube la versión en `manifest.json` y `package.json`, y se etiqueta con un
   tag (`git tag v2.16.0`).

## Verificación antes de cada push

```
npm test
```

Ejecuta todos los tests de la rama en la que estás y falla si alguno falla. `main` tiene
menos archivos de test porque no incluye resources ni social.

## Instalación

1. Abre `chrome://extensions` y activa el **modo desarrollador**.
2. Elige **Cargar descomprimida** y selecciona la carpeta `social-reborn-toolkit/`.
3. Abre el juego y recarga la página.
4. Haz clic una vez en el ícono de la extensión en esa pestaña:
   `chrome.tabs.captureVisibleTab` necesita el permiso `activeTab`, que se otorga con esa
   invocación y se pierde al recargar o navegar.

## Si una calibración da 0

El botón 💾 del HUD (o `exportFrame`) descarga la imagen sin pérdida y un JSON con la
configuración y las detecciones. Con esos dos archivos se puede reproducir el caso sin
tener la pantalla del juego delante.
