# lemon3d: modelar por código

Cada modelo es una carpeta `models3d/<slug>/` con `model.py`. Blender corre sin ventana; tú solo escribes código, construyes, MIRAS las imágenes y corriges.

## Ciclo de trabajo (obligatorio)
1. Lee `models3d/<slug>/model.py` si existe y mira las imágenes de `refs/`.
2. Escribe o edita `model.py`.
3. `"$LEMON_TOOLS" lemon-3d build <slug>` (PowerShell: `& $env:LEMON_TOOLS lemon-3d build <slug>`). Tarda segundos.
4. Lee el informe: `issues` trae cada problema con su arreglo (`fix`). Un error de código llega con su línea.
5. MIRA `mesh.png` (la malla en gris y su alambre), `views.png` (frente, tres cuartos, lado, espalda), `face.png`, `clips.png` (instantes de cada animación) y `compare.png` si hay referencias (rojo: falta; azul: sobra; `zones` dice qué ensanchar o estrechar).
6. Corrige y repite hasta que se vea bien y no queden errores. No digas que está terminado sin haber mirado la última construcción.

Otras órdenes: `check <slug>` (solo valida), `render <slug> --angle 30 --tilt 10 [--zoom head|torso] [--clip walk --time 0.25]` (una vista concreta), `sheet <slug> --size 128 --frames 8 --clips idle,walk --dirs side,front [--pixel]` (spritesheet).

## Nivel de acabado (por defecto, aunque el encargo no lo diga)
Entrega un modelo terminado, no un boceto. Antes de escribir código haz el INVENTARIO de la referencia o del encargo, de la cabeza a los pies: peinado y flequillo, cara, cuello, cada capa de ropa, armadura, cierres (botones, hebillas, correas), costuras y pliegues, calzado. Cada elemento del inventario es una pieza con volumen.
- Nunca un «globo»: nada de una sola superficie de revolución con el dibujo pegado encima. Una textura no sustituye a una hombrera, una hebilla o un mechón.
- Silueta primero: ajusta proporciones con `compare.png` hasta que `match` pase de 0.85 en frente y espalda y de 0.75 en perfil. Luego el detalle.
- Sin doble sombra: si el material ya reacciona a la luz (`toon`), no proyectes encima un dibujo que trae sus propias sombras.
- Bordes con grosor: ropa con dobladillo, metal con reborde, cuello y puños que se leen.
- Tres niveles de detalle: masas grandes, piezas medianas y remates pequeños (botones, púa de la hebilla, costuras con `stroke`).
- Mira SIEMPRE `mesh.png`: es la malla en gris y su alambre, sin color que la tape. Si ahí una pieza es un tubo liso, un bulto o una bola, está sin modelar aunque en `views.png` dé el pego. Los pliegues, arrugas, solapas y rebordes tienen que verse en gris.
- Mira `face.png`: ojos, boca y flequillo como en la referencia, sin mechones que tapen los ojos.
- No entregues con avisos `astillas`, `facetada`, `parecido`, `poco_detalle` o `lamina_pegada`: son trabajo pendiente, no opiniones.

## Estructura de model.py
```python
from lemon3d import *

KIND = "prop"            # prop | environment. En personajes no hace falta.
INK = 0.004              # contorno en metros (props); 0 lo quita
PARAMS = {               # controles que el usuario mueve en la pestaña 3D sin gastar IA
    "alto": num(0.3, 0.1, 1, "Alto (m)"),
    "metal": color("#c9a45c", "Metal"),
    "gemas": integer(4, 0, 12, "Gemas"),
    "roto": toggle(False, "Roto"),
    "tipo": choice("oro", ["oro", "plata"], "Tipo"),
}

def build(p):            # p.alto, p.metal… Un personaje se devuelve con return
    ...
```
Pon en PARAMS lo que el usuario querrá ajustar (4 a 10 controles). Unidades en metros, Z arriba, frente a -Y, izquierda del personaje +X. Los props se apoyan en z=0 y se centran en x=y=0. Usa `random.Random(semilla)`: el mismo código debe dar siempre el mismo modelo.

Piezas comunes a varios modelos: ponlas en `models3d/comun.py` e impórtalas (`from comun import espada`).

## Materiales
- `toon(color, shade=None, highlight=None, cut=0.05)`: cel shading. `mat="#rrggbb"` equivale a `toon(...)`.
- `glow(color, strength=1)`: color plano sin sombra (magia, cristales, luces).
- `image_material("ruta.png")`: textura con transparencia. `mix(a, b, t)`: mezcla colores.
- `outline(obj, grosor)`: cambia o quita (0) el contorno de una pieza.

## Formas duras
`box(size, at, mat, bevel)`, `cylinder(radius, height, at, mat, sides)`, `cone(r1, r2, height, at, mat)`, `sphere(radius|(x,y,z), at, mat)`, `torus(radius, thickness)`, `plate(size)`,
`lathe([(radio, z), …])` para todo lo redondo, `extrude([(x, z), …], depth)` para hojas, escudos y placas, `tube([puntos], radio|función(t), flat=1)` para cuerdas, cuernos, ramas y cables, `from_mesh(verts, faces)`.

Operaciones: `boolean(a, b, "cut"|"join"|"keep")`, `bevel`, `smooth`, `move(obj, (x,y,z))`, `rotate(obj, (grados), around=None)`, `scale`, `copy`, `mirror(obj, "x")`, `join([...], "Nombre")`, `array(obj, n, paso)`, `scatter(obj, n, area, seed, avoid=)`, `displace(obj, fuerza, tamaño, seed)`.

Entorno: `rock(size, seed=)`, `tree(height, seed=, dead=)`, `stairs(steps, width)`, `column(height, radius)`, `arch(width, height, pointed=True)`. Construye los niveles con piezas modulares de medidas redondas (1, 2, 4 m) para que encajen.

## Arcilla (formas orgánicas)
```python
c = Clay(voxel=0.01)                       # detalle en metros: menor = más fino y más lento
c.ball(centro, radio|(rx,ry,rz), blend=0.03, rot=(grados))
c.limb(a, b, r1, r2, blend=0.03, flat=False)
c.box(centro, tamaño, round=0.01); c.ring(centro, radio, grosor)
obj = c.mesh("Dragon", toon("#5a7a4a"), tris=6000)
```
`blend` funde el volumen con los anteriores; `mirror=True` lo repite en X; `cut=True` resta. Es lo mejor para criaturas, cuerpos, rocas suaves y cráneos: piensa en volúmenes grandes primero y añade los pequeños después.

## Personajes
```python
c = Character("Eva", height=1.63, heads=6.6, sex="f", skin="#f2c9ad", hips=1.05, waist=0.95)
c.body()
c.face(eyes="#3f86c9", expression="serious", eye_size=1, eye_tilt=0, jaw=1, blush=0)
c.hair("layered", color="#23202c", bangs="v", length=0.55, volume=0.8, tips=None)
c.top("#6b4a4c", sleeves=0.35, neck=0.3, hem=0.15, loose=0.02)
c.skirt("#8d7c66", length=0.42, flare=0.45, pleats=16)      # o c.pants(color, length, loose)
c.belt(); c.boots("#3a2f2c", height=0.42); c.gloves("#3a2f2c", length=0.2); c.cape("#5a2230", length=0.7)
c.attach(objeto, "RightHand")                                # pieza rígida: arma, hombrera, casco
return c.animate("idle", "walk", "run", "attack")
```
Orden: proporciones → body → face → hair → ropa → attach/wear → rig/animate.
- `heads`: 2–3 chibi, 6–7 anime, 7.5–8 heroico. Multiplicadores (1 = normal): shoulders, chest, bust, waist, hips, arms, legs, muscle, hands, feet, neck, head, arm_length.
- Más proporciones: leg_length (sube la cintura), stance (separa los pies). Figura adulta y esbelta: heads≈6.7, arms≈0.86, leg_length≈1.1.
- face: expression neutral|soft|happy|sad|angry|serious; eye_open 0.55 adulta, 0.72 normal, 1 redondos. hair: layered (la más detallada)|bob|long|short|spiky|ponytail|twintails|bun; bangs straight|side|spiky|center|v|none.
- Vestuario detallado (medidas en `c.U`):
  - `c.pauldrons(color, size=1, tilt=30)` hombreras con reborde; `c.bracers(color, start=0.3, end=0.94, loose=0.05)` brazaletes (acorta la manga: `top(sleeves=0.63)`).
  - `c.capelet(color, length=0.45, point=0.3, collar=0.3)` esclavina con cuello alzado; `point` sube el pico delantero y deja ver el escote.
  - `c.shoes(color, straps=2, opening=0.8)` zapato bajo con tiras; `c.belt(color, buckle=, height=, width=, buckle_size=(ancho, alto))` con hebilla hueca; `c.buttons(filas, columnas, color, gap=, z=)`.
  - `c.skirt(..., pleats=0, folds=15, depth=1.0, back=0.14)`: pliegues esculpidos que nacen a distintas alturas (cuenta los de la referencia; tela gruesa: menos y `depth` 1.3). `c.folds("Falda", color="#…")` pinta la sombra en el fondo de esos mismos pliegues.
  - `c.top(..., wrinkles=1.0)` y `c.pants(..., wrinkles=1.0)`: arrugas con relieve en codos, cintura, ingle, rodillas y tobillos. 0 en prendas elásticas o armadura, 1.5 en tela suelta.
  - `c.stroke("Camiseta", [(u, z), …], width=0.02, color=None, view=0)` costura o arruga pegada a la pieza, en metros vistos desde `view` grados. `width=(0.004, 0.16)` la hace en cuña.
  - `punto, normal = c.surface(u, z, view=0)` da el punto exterior donde apoyar cualquier adorno propio.
- Peinados, armaduras o ropa que no cubran estas funciones: créalos con `tube`, `extrude` o `Clay` y fíjalos con `c.attach(obj, hueso)` (rígido) o `c.wear(obj)` (se deforma con el cuerpo).
- `c.part("Pelo")` devuelve el objeto de una pieza para retocarla.
- `c.at("Leftarm")` da la posición de una articulación (crown, chin, neck, chest, waist, hips; Left/Right + arm, elbow, wrist, fingers, hip, knee, ankle, toe). `pos, dir = c.grip("Right")` da el punto de agarre. Coloca cada pieza ya en su sitio con el personaje en pose A (brazos a 45°).
- `c.H` es el alto de la cabeza y `c.U` la unidad del cuerpo: usa múltiplos suyos en vez de metros fijos, así la pieza sigue bien si cambia la altura.

Huesos: Hips, Spine, Chest, Neck, Head y, con Left/Right: Shoulder, UpperArm, LowerArm, Hand, UpperLeg, LowerLeg, Foot, Toes (los de Godot: las animaciones se comparten).

Animaciones listas: idle, walk, run, jump, attack, cast, hurt, death, victory. Propias:
```python
def saludo(t):   # t va de 0 a 1; ángulos en grados: (adelante, afuera, giro)
    return {"RightUpperArm": (20, 95, 0), "RightLowerArm": (0, 30 * math.sin(t * math.tau * 2), 0), "LeftUpperArm": (0, -38, 0)}
c.clip("saludo", 1.2, saludo, loop=True)
```
Brazos caídos: `"LeftUpperArm": (0, -38, 0)`. Doblar codo: LowerArm adelante +. Doblar rodilla: LowerLeg adelante −. `"root": (x, y, z)` mueve la cadera en metros. `lemon3d.anim.legs(c, "Left", adelante, alto)` coloca un pie y `anim.keys(t, (0, pose), (0.5, pose), (1, pose))` interpola entre poses.

## Modificar un asset que ya existe
Cuando el encargo es MODIFICAR, `base()` carga el asset del proyecto y model.py lo cambia; el archivo original nunca se toca. No lo recrees ni lo «mejores»: cambia solo lo pedido.
```python
def build(p):
    b = base("res://assets/armas/espada.glb")   # .glb .gltf .fbx .obj .blend, o una imagen (.png .jpg .webp)
    b.recolor("#8a2020", "#2050a0")             # materiales y texturas, conservando luces y sombras
    b.remove("Funda")                           # b.names: piezas; b.bones: huesos; b.size: medidas
    b.add(torus(0.05, 0.01, (0, 0, 0.4), "#d9b45a"), bone="Hand.R")   # bone solo si tiene esqueleto
    smooth(b.part("Hoja"))                      # cada pieza es un objeto de Blender normal
    b.fit(1.2)                                  # alto en metros; también scale(k) y ground()
    return b                                    # devuélvelo: conserva esqueleto, animaciones y materiales
```
- Primer paso: construye sin cambios y mira views.png. El resultado lista los nombres de sus piezas y huesos.
- `b.clips` son sus animaciones; `b.clip("saludo", 1, pose)` añade otra con `{hueso: (x, y, z)}` en grados sobre los ejes del hueso.
- `base(imagen)` sola es un recorte plano con grosor; vale para carteles, cartas, pegatinas o sprites que deban seguir siendo planos: `base("res://art/heroe.png", height=1.6, depth=0.1, region=(0, 0, 64, 64))`. `region` (píxeles) elige un fotograma de una spritesheet. Añádele piezas 3D con `b.add(...)`.
- Un modelo de esta pestaña se modifica editando su model.py, que ya es una copia.

### Una imagen o lámina de personaje → un único modelo 3D
Por defecto el resultado es UN modelo 3D cerrado que se ve bien desde cualquier ángulo. NUNCA pongas en PARAMS una vista, orientación o ángulo, ni intercambies recortes según la vista: el usuario gira el modelo en el visor.
1. `figures("res://art/lamina.png")` da la región de cada dibujo (también salen en el informe del primer build). Mira la lámina y decide cuál es frente, perfil y espalda.
2. Declara `REFERENCE = reference("res://art/lamina.png", front=0, three=1, side=2, back=4)` (número de dibujo de izquierda a derecha, o región). Cada build compara el modelo con todas esas vistas en `compare.png` y dice qué zona ensanchar, estrechar o recolorear.
3. Modela el volumen real con las proporciones del dibujo: `Character(...)` con su ropa y pelo (trae esqueleto y animaciones), o `Clay`, `lathe` y `tube` si es otra cosa.
4. Copia sus colores en los materiales y sus costuras, arrugas y pliegues con `stroke` y `folds`. `project` queda para estampados y emblemas que no se puedan modelar: cada cara toma el color de la vista que mejor la mira.
```python
def build(p):
    c = Character("Eva", height=p.alto, heads=6.5)
    c.body().face().hair("bob", color="#1c1a20").top("#5a2f38").skirt("#a8977a", length=0.75)
    project(c.part("Falda"), "res://art/lamina.png", front=(30, 340, 240, 390), back=(1150, 330, 240, 390))   # solo la falda en cada vista
    return c.animate("idle", "walk")
```
`project(objetos, imagen, front=, side=, side_r=, back=, within=)`: `side` es el perfil que mira a la izquierda del papel y `side_r` a la derecha. Recorta en cada vista solo la pieza que pintas, sin manos, piernas ni el fondo del bajo (si asoma otro color en el borde, encoge la región). Omite el perfil si un brazo la tapa en ese dibujo. `within=objetos` usa en su lugar la figura completa como medida: solo sirve si el modelo tiene la misma pose que el dibujo. No proyectes la cara si ya usas `face()`.

Los assets del proyecto también sirven como piezas de un modelo nuevo: `c.attach(base("res://assets/armas/espada.glb").object(), "RightHand")`.

## Referencias
Lo que hay en `refs/` es solo para mirar: inspira, no se copia dentro del modelo. `front`, `side`, `back` y `three` se comparan solas en compare.png; el resto son referencias libres (estilo, colores, detalles).

### Cuerpo a partir de un modelo

Si entre las referencias hay una persona 3D de pie, **úsala como cuerpo**: es mucho mejor que `body().face()`.

```python
c = Character("Eva", height=1.63).body_from("refs/ref1.blend", props={"Sonrisa": 0.7}, without=("Tirante",))
c.hair(...); c.top(...); c.skirt(...); c.belt(...)   # todo se ajusta a sus medidas reales
return c.animate("idle", "walk")
```

- Conserva su malla y su pintura (cara, ojos, manos, sombras), le pone esqueleto y sustituye a `body()` y `face()`. No uses `set()` ni multiplicadores de proporción.
- `without`: piezas que no quieres, por el principio de su nombre (mira la lista con `look`): tirantes, ropa que vas a rehacer, pelo antiguo.
- `props`: controles propios del archivo (sonrisa, cejas…); si te equivocas de nombre, el error los lista.
- `joints={"Leftelbow": (x, y, z)}` corrige una articulación mal medida (mira `clips.png`).
- La ropa queda más ceñida que en el cuerpo de serie: `loose` de 0 a 0.03. Con los brazos caídos, el brazalete necesita `loose` ≥ 0.06 para tapar la manga.
- Revisa de cerca con `render <slug> --zoom torso --angle 0`, `35` y `180`: que nada asome por debajo de otra pieza.

Un archivo 3D (`.blend`, `.glb`, `.fbx`, `.obj`) no se puede abrir como imagen: usa `"$LEMON_TOOLS" lemon-3d look <slug> ref1.blend` y mira `look.png` y `look_head.png`. Da también medidas y piezas. Estudia sus proporciones, la forma de la cara y las manos y cómo resuelve los trazos, y llévalo a tu modelo. Con `REFERENCE = reference("refs/ref1.blend")` cada build se compara con él; hazlo solo si debe parecerse en silueta (no si va sin la ropa o el pelo que tú sí pones). Si hay lámina y archivo 3D del mismo personaje, la lámina manda en ropa y pelo, y el 3D en cuerpo, rostro y manos.

## Calidad
- Un modelo = un solo objeto 3D completo, con frente, lados y espalda resueltos. Las vistas las da la cámara, no un parámetro.
- Silueta primero, luego proporciones, luego detalle. Exagera un poco la forma: en cel shading la silueta lo es todo.
- Colores del proyecto y de las referencias, no genéricos. Pocos y con contraste entre piezas vecinas.
- Presupuesto de triángulos: personaje 45 000, prop 12 000, entorno 120 000.
- Para lo que `lemon3d` no cubra puedes usar `bpy`, `bmesh` y `numpy` dentro de build().
