# Guía técnica · MFU

## Puesta en marcha

Esta carpeta contiene los recursos del personaje y el código editable de las tres tandas. Abre una terminal en la raíz `EOD-MFU`. Los comandos sirven también para un agente que pueda ejecutar programas. Si el chat solo lee imágenes y texto, aún puede usar las guías, láminas y vídeos para revisar las poses.

Se usó Linux, Node.js 24.24.0, Canvas de @napi-rs 0.1.100, Sharp 0.35.6 y FFmpeg 7.1.6. Se recomienda Node 24. El proyecto declara Node 22.12 como mínimo. Las dependencias se especifican en `package.json`. Si están ausentes, ejecuta `npm install` en un entorno con acceso al registro de npm y con los paquetes opcionales de la plataforma habilitados. El ZIP no incluye Node, node_modules ni FFmpeg. Para los vídeos usa FFmpeg con libx264 y soporte de `-fps_mode` en el PATH.

```sh
node animar.cjs
node --expose-gc verificar.cjs
```

El primer comando lista los movimientos por tanda e identificador. El segundo comprueba tiempos, dimensiones, transparencia, contenido y márgenes en tres fotogramas de cada acción. En la copia inicial el resultado esperado es 28 movimientos y 84 fotogramas. También compara una muestra por cada una de las 19 acciones aprobadas con el original, normalizando el color invisible de los píxeles transparentes. Comprueba tanto el recuento de coincidencias como los avisos. Un resultado distinto puede deberse al renderizador o la plataforma. Revisa las diferencias antes de atribuirlas al diseño.

Para validar los bordes de todos los fotogramas usa `node --expose-gc verificar.cjs --todo`. Esta opción es más lenta y conserva los mismos 19 puntos de comparación visual. Ninguna de las dos pruebas certifica la anatomía o la suavidad.

## Previsualización

| Comando | Resultado |
| --- | --- |
| `node --expose-gc video.cjs 03-09 --rapido` | Prueba de Recolectar alma a 640 × 720, con los mismos tiempos |
| `node --expose-gc video.cjs 01-02 --lento` | Trote a 1280 × 1440, primero a velocidad real y luego a la mitad |
| `node --expose-gc video.cjs 03` | Vídeo de la tercera tanda a velocidad real |
| `node --expose-gc exportar.cjs 02-01 --zip` | Sprites y ZIP de Retroceso |
| `node --expose-gc exportar.cjs 02 --zip` | Sprites y ZIP de la segunda tanda completa |

Los resultados se escriben en `salida/`. Guarda una copia si necesitas comparar dos pruebas de la misma clave, ya que el nombre de salida se reutiliza. Al pedir una revisión basta con el vídeo. El exportador se reserva para la entrega de sprites.

`videos/` contiene los montajes de referencia, incluidos los cambios de velocidad y sus capítulos. `01-Aprobada.mp4` se volvió a codificar a partir de los fotogramas finales. `video.cjs` produce vídeos de revisión con una presentación simplificada. Las fuentes tipográficas dependen del sistema. El ejemplo `ejemplos/Recolectar-Alma-Revision.mp4` muestra esta presentación. El vídeo incluye fondo y puede mostrar efectos. Los sprites se generan directamente desde las fuentes con transparencia.

## Qué archivo editar

| Ruta | Función |
| --- | --- |
| `animar.cjs` | Catálogo, transformaciones, tiempos y render de fotogramas |
| `motor/primera.cjs`, `motor/segunda.cjs`, `motor/tercera.cjs` | Selección de la función de dibujo para cada tanda |
| `motor/torso.cjs`, `arm.cjs`, `leg.cjs` | Dibujo por capas, articulaciones y orden de las piezas |
| `motor/motion.cjs` | Interpolación de poses, cinemática inversa de las piernas y zancadas |
| `motor/idle.cjs`, `rest.cjs`, `restarm.cjs` | Respiración, pestañeo, descanso y apoyo de manos |
| `motor/air.cjs`, `giro.cjs`, `spin.cjs`, `spinhead.cjs` | Salto, giro y cambios de vista durante el doble salto |
| `motor/traverse.cjs`, `ledge.cjs`, `ledgeArm.cjs`, `climb.cjs` | Desplazamientos, agarres y escalada |
| `motor/reaction.cjs`, `knocked.cjs`, `fate.cjs` | Impactos, caídas, recuperación, muerte y reanimación |
| `motor/soul*.cjs` y `effects.cjs` | Giro, mano, alma y efectos de presentación |
| `datos/01/` y `datos/02/` | Metadatos de las acciones aprobadas. Las rutas de sprites corresponden a la exportación |
| `referencias/control/` | Firmas de comparación y seis ejemplos visuales de los sprites aprobados |

Los nombres abreviados de la tabla pertenecen a la misma carpeta que el primero de su fila. `referencias/perfil.png` y `referencias/parpado.png` son entradas del motor. Mantén su tamaño y sus rutas. Las hojas sirven para comprobar el diseño y las orientaciones. Las poses articuladas se dibujan mediante curvas, capas y piezas específicas de la MFU.

## Añadir un movimiento sin alterar los aprobados

El archivo `ejemplos/escucha.cjs` contiene una prueba breve de cambio de peso y atención. No forma parte de las tres tandas. Para probarla, en una copia de trabajo registra el módulo en `nuevas.cjs`. Si ya hay otras acciones registradas, conserva sus entradas en el array.

```js
module.exports=[require('./ejemplos/escucha.cjs')]
```

Ejecuta `node --expose-gc video.cjs 90-01 --rapido`. Para crear otra acción, duplica solo ese módulo, cambia su clave, nombre y curvas, y añade su ruta al array. Usa claves libres con dos pares de dígitos y un `slug` sin espacios ni acentos. Prueba los extremos antes de producir toda la secuencia.

- `n` cuenta fotogramas y `ms` mide la duración total. `bucle` indica si se repite. `dibujar(g,t,i,fx)` recibe el contexto, el progreso, el índice a partir de cero y el permiso para efectos. Un ciclo normal termina justo antes de `t=1`. Una acción única alcanza `t=1`.
- `ancho`, `alto` y `pivote` están en píxeles de la celda. El motor mueve el origen al pivote y aplica `escala`. En una acción de pie el suelo suele quedar en y = 0. En Canvas, la coordenada vertical crece hacia abajo. Para `act`, `p.y` representa la altura positiva de la pelvis sobre ese origen y `p.x` el desplazamiento horizontal.
- `lean` y `tilt` controlan torso y cabeza en grados. `a` y `b` son brazo cercano y lejano. Sus cuatro componentes básicos son ángulos de brazo, antebrazo y mano, seguidos del cierre de dedos. `n` y `f` definen las piernas cercana y lejana mediante ángulos de muslo, pierna y pie.
- `foot(x,y,angulo,elevacion)` resuelve la pierna desde un apoyo. Para mantener fijo el pie, resta el desplazamiento de pelvis de la coordenada horizontal del apoyo. `ss` suaviza una transición y `tween` interpola valores entre poses. No fuerces un apoyo fuera del alcance de los segmentos.
- Ajusta la cámara con `x`, `suelo` y `zoom` del registro nuevo si hace falta. Los límites de la celda del sprite y los del vídeo se revisan por separado.

## Integración y comprobaciones

Para obtener una imagen transparente usa `await render(item,i)` con un elemento de `seleccionar('01-02')`. El resultado es un PNG en memoria. La entrega se codifica en WebP sin pérdida. La lámina se recorre por filas. El exportador calcula una cuadrícula hasta 8192 píxeles por lado y reduce la celda de las acciones nuevas si necesita espacio. Consulta en el JSON el tamaño, el pivote, la escala relativa al idle y las celdas vacías.

Respeta `archivos[].duracion_ms`, `bucle_desde` y `bucle_hasta` cuando existan. No impongas una tasa uniforme a todas las acciones. En saltos, revisa si la altura ya está incluida en el sprite antes de añadir desplazamiento vertical en el juego. La secuencia de doble salto enlaza el salto normal 1–17, el doble salto 1–48 y el salto normal 26–40.

Al cambiar fuentes compartidas, compara las acciones afectadas con los controles y vídeos anteriores. Si cambian las curvas o el número de fotogramas, revisa también los tiempos y los metadatos asociados. Conserva los controles originales hasta que se apruebe explícitamente una nueva base.
