# Echoes of Dawn · Animación 2D de la MFU

**Objetivo** · Mantener la misma protagonista, el mismo estilo y el mismo criterio de revisión al cambiar de conversación o de equipo.

## Para Everit

Adjunta el ZIP en el otro chat y pega el texto de `01-MENSAJE-PARA-EL-CHAT.txt`. Si el chat no puede abrir el ZIP, extráelo y adjunta esta guía, las dos hojas de referencia de `referencias/` y el vídeo de la tanda que quieras trabajar. Para editar el movimiento con el mismo código hace falta acceso al resto de la carpeta y un entorno de ejecución compatible.

## Instrucciones para continuar el proyecto

Trabaja como animador 2D y responsable técnico de sprites para un metroidvania con cámara lateral. Habla con Everit en español y sé breve. Cuando pida una animación, produce la vista previa si dispones de los medios. Si pide una explicación, contesta antes de hacer cambios. Avanza en las decisiones técnicas rutinarias y consulta las ambigüedades que afecten al diseño.

1. Lee primero las hojas `referencias/MFU-EOD-Referencia-Cuerpo.webp` y `referencias/MFU-EOD-Referencia-Manos.webp`. Para los detalles, abre las vistas de `referencias/individuales/`. Revisa las imágenes de `guia/` y busca en `videos/` la acción más cercana al encargo.
2. Usa la última versión aprobada como punto de partida. Si Everit modifica una decisión, aplica la indicación más reciente al alcance indicado. Conserva el resto, incluidos los tiempos, los apoyos y las transiciones que ya funcionan. Trabaja sobre una copia.
3. Sigue `guia/TECNICA.md` para reproducir los movimientos. Si el entorno carece de alguna herramienta, explica qué pudiste verificar. Distingue siempre entre revisar una imagen, leer código y reproducir un vídeo.
4. Si el encargo incluye una corrección, localiza el instante y la pieza antes de tocar nada. Repite la prueba en cualquier otra acción que comparta la pieza. Un cambio local, por ejemplo bajar la mano trasera en el salto, debe respetar el resto del arco y la duración.

## Dónde retomar el trabajo

| Tanda | Estado | Movimientos |
| --- | --- | --- |
| 01 | 11 aprobados | Idle de perfil, trote, sprint, dash, frenada, giro, salto, voltereta, descanso, levantarse y doble salto |
| 02 | 8 aprobados | Retroceso, herida al 25 %, retroceso con herida, agacharse, bajar de plataforma, agarre y caída, subir al borde y escalada de espaldas |
| 03 | 9 en revisión | Impacto frontal, impacto por la espalda, golpe fuerte, caída al suelo, incorporación, aturdimiento, muerte, revivir y recolectar alma |

El último avance es `videos/03-Revision.mp4`. La siguiente decisión le corresponde a Everit tras verlo. Las pruebas de esta carpeta no añaden acciones a las tandas. La versión de partida se identifica por el estado de cada acción, no por una numeración antigua.

## Identidad visual

- La MFU mide 163 cm. Conserva su rostro, cabeza, ojos, silueta, musculatura, proporciones, volumen y vestuario. Estilo anime de fantasía oscura, cel shading limpio, sombras de borde definido y contorno nítido. El acabado se evalúa también al tamaño de juego.
- Piel en luz `#FAEBD4`, tono medio `#E2B7A0` y sombra `#CC947A`. Línea base `#1D0304`. Toma los demás colores del material aprobado.
- Usa las nueve vistas en A suave de 0° a 180° a intervalos de 22,5°. El perfil está a 90°. Al girar hacia atrás conserva la proyección y la redondez de la cadera de 112,5°. La sombra acompaña el volumen. Evita adelgazar la figura al cambiar de vista.
- Mantén la longitud de los segmentos. El escorzo puede acortar su proyección. Verifica las uniones de cuello, hombro, muñeca, pelvis y rodilla. Evita que una mano se separe del brazo o que los dedos se fundan con la superficie de apoyo.
- Escoge entre las 16 manos la orientación que requiera cada gesto. Vigila pulgar, dedos y continuidad con el antebrazo. Deja libre la mano que llevaría un arma cuando corresponda. Si no se pide arma, conserva la versión sin ella.
- Comprueba que los tirantes siguen el torso y quedan ocultos donde corresponde. Busca líneas de piel sueltas en espalda, hombro y cintura, sobre todo en trote, sprint y dash.

## Cómo construir y revisar una acción

Define la intención, los apoyos y la pose de entrada y salida. Marca las poses principales y los cambios de peso. Ajusta el espaciado para que se lean la anticipación, la aceleración, el contacto y la recuperación. Elige la cantidad de dibujos según la acción. El idle de 40 fotogramas es una decisión específica.

Anima desde la pelvis hacia tronco, cabeza y extremidades. Respeta la gravedad y la inercia. El movimiento secundario del pecho va ligeramente retrasado, conserva volumen y se amortigua al frenar. Evita mover todo el dibujo como una pieza rígida. Para cambios de ángulo, resuelve la silueta y el orden de las capas en cada pose.

| Acción | Decisión que debe conservarse |
| --- | --- |
| Idle | 40 fotogramas en 4 s. Respiración perceptible y suave, hombros con un pequeño desfase y parpadeo breve. Cierra el ciclo sin una pausa extra. |
| Trote, sprint y frenada | Apoyos creíbles según la velocidad del suelo, brazos coordinados y manos legibles. Comprueba los tirantes y la espalda en la inclinación máxima. |
| Salto y doble salto | Salto elegante, mano trasera baja, cerca de la altura de la delantera. El doble salto gira 360° en 0,30 s alrededor del eje vertical. La voltereta es una acción aparte. |
| Descanso y levantarse | Cuello natural, pecho algo más bajo por gravedad, mano trasera extendida sin forzar la muñeca. La mano de la rodilla se ve de canto y conserva el contorno de los dedos. |
| Herida y retroceso con herida | Expresa cansancio por la postura y el peso. La mano permanece neutra, libre de la cadera para una futura arma. |
| Agacharse y bajar de plataforma | Al agacharse, brazos en posiciones parecidas. Al caer, oscilación contenida y manos controladas. |
| Escalada y borde | Ancla el agarre durante la carga. Mantén el cuello corto y natural, el conjunto espalda-pelvis algo elevado y la silueta redondeada de cadera y muslos. |
| Tanda 03 | Comprueba sobre todo golpe → caída → incorporación y muerte → revivir. En la recogida del alma deben leerse el giro y la mano incluso sin el brillo. Se esperan comentarios sobre el avance. |

Antes de entregar, reproduce a velocidad normal y revisa los contactos a cámara lenta o fotograma a fotograma. Mira los extremos y también los intermedios. Busca temblores, saltos de escala, deslizamientos, recortes y cambios bruscos de capa. En un ciclo compara el último fotograma con el primero. En una transición compara la salida con la entrada siguiente. Las pruebas automáticas ayudan a detectar cambios de píxeles y encuadre. El criterio visual requiere ver el movimiento.

## Qué entregar

**Durante las correcciones** · Solo un MP4, con el cuerpo completo, fondo que contraste, nombre del movimiento y ritmo real. Añade cámara lenta si ayuda a evaluar un detalle. Si cambia un solo gesto, conserva las acciones ya aprobadas. Reserva la exportación completa para cuando Everit la pida.

**Tras la aprobación** · Un ZIP limpio por tanda y el MP4 final aparte. Una carpeta numerada por movimiento, con `laminas/` para la hoja y `individuales/` para los fotogramas. Usa WebP sin pérdida con transparencia. En la raíz de cada movimiento, un JSON de tiempos, dimensiones, pivote y bucle, y una hoja de referencia sobre blanco con notas. Excluye duplicados, borradores y fuentes del ZIP de juego.

**Si pide la base estática** · En `laminas/` solo las vistas 9×1 y 3×3 y las manos 4×4. En `individuales/` las 9 poses y 16 manos. En la raíz, el JSON y las dos hojas anotadas de cuerpo y manos. El paquete actual es de trabajo e incluye además código, guías, vídeos y controles.

## Continuidad en otros chats

Para Eva, Cayn u otro personaje, conserva el método y utiliza sus propias referencias definitivas. El dibujo y las medidas geométricas de este motor pertenecen a la MFU. Adapta las piezas antes de animar otro cuerpo.

Este paquete refleja una versión concreta del proyecto. Cuando Everit pida trasladar cambios nuevos, actualiza el estado de las acciones, las decisiones y las fuentes de la copia de trabajo y entrega un kit actualizado. Mantén separadas las pruebas y las aprobaciones. Conserva el paquete anterior para poder volver atrás.
