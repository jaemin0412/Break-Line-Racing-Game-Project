"""카트와 드라이버를 코드로 모델링할 때 함께 쓰는 도구. Blender를 파이썬 모듈(`pip install bpy`)로 쓴다.
좌표는 게임과 같다: +X가 차의 왼쪽, +Y가 위, +Z가 앞, 단위는 m. Blender로 넘길 때만 (x, -z, y)로 돌린다."""
import bpy, bmesh
import numpy as np

PAINT, WHITE, CARBON, BLACK, METAL, TYRE, DARK, RIM, GLOW, CHROME, LEATHER = range(11)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for i in range(11):
        m = bpy.data.materials.new(f'm{i}')
        m.use_nodes = True
        m.node_tree.nodes.clear()
        e = m.node_tree.nodes.new('ShaderNodeEmission')
        o = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
        m.node_tree.links.new(e.outputs[0], o.inputs[0])


def to_blender(v):
    v = np.asarray(v, float)
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def mesh(verts, faces, mat, smooth=True):
    me = bpy.data.meshes.new('part')
    me.from_pydata(to_blender(verts).tolist(), [], [list(map(int, f)) for f in faces])
    ob = bpy.data.objects.new('part', me)
    bpy.context.scene.collection.objects.link(ob)
    for i in range(11):
        me.materials.append(bpy.data.materials[f'm{i}'])
    me.polygons.foreach_set('material_index', [mat] * len(me.polygons))
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    me.polygons.foreach_set('use_smooth', [smooth] * len(me.polygons))
    return ob


def modify(ob, kind, **options):
    m = ob.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(m, key, value)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)
    return ob


def bevel(ob, width, segments=3, angle=0.6):
    modify(ob, 'BEVEL', width=width, segments=segments, limit_method='ANGLE', angle_limit=angle, harden_normals=False)
    ob.data.polygons.foreach_set('use_smooth', [True] * len(ob.data.polygons))
    return ob


def superellipse(a, b, n, count):
    t = np.linspace(0, 2 * np.pi, count, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    return np.sign(c) * np.abs(c) ** (2 / n) * a, np.sign(s) * np.abs(s) ** (2 / n) * b


def spline(keys, steps):
    """첫 열(위치)을 따라 나머지 열을 매끄럽게 잇는다. 단조 3차 보간이라 출렁이지 않는다."""
    keys = np.array(sorted(keys), float)
    x, y = keys[:, 0], keys[:, 1:]
    h = np.diff(x)[:, None]
    d = np.diff(y, axis=0) / h
    m = np.zeros_like(y)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        same = d[i - 1] * d[i] > 0
        m[i] = np.where(same, 2 * d[i - 1] * d[i] / np.where(same, d[i - 1] + d[i], 1), 0)
    out = []
    for q in np.linspace(x[0], x[-1], steps):
        i = min(len(x) - 2, int(np.searchsorted(x, q, 'right')) - 1)
        t = (q - x[i]) / h[i, 0]
        out.append(np.r_[q, (2*t**3-3*t**2+1)*y[i] + (t**3-2*t**2+t)*h[i]*m[i] + (-2*t**3+3*t**2)*y[i+1] + (t**3-t**2)*h[i]*m[i+1]])
    return np.array(out)


def skin(rings, mat, caps=True, smooth=True):
    """같은 점 수의 고리를 이어 붙인다."""
    n = len(rings[0])
    verts = np.concatenate(rings)
    faces = [(r*n+i, r*n+(i+1) % n, (r+1)*n+(i+1) % n, (r+1)*n+i) for r in range(len(rings)-1) for i in range(n)]
    if caps:
        faces += [list(range(n))[::-1], [(len(rings)-1)*n+i for i in range(n)]]
    return mesh(verts, faces, mat, smooth)


def loft(keys, mat, steps=48, count=40, x=0.0):
    """앞뒤로 늘인 차체. keys: (z, 가운데 높이, 반너비, 반높이, 모서리 각짐[, 가운데 x])."""
    rings = []
    for row in spline(keys, steps):
        z, y, a, b, n = row[:5]
        cx = row[5] if len(row) > 5 else x
        px, py = superellipse(a, b, n, count)
        rings.append(np.stack([cx + px, y + py, np.full(count, z)], 1))
    return skin(rings, mat)


def tub(keys, mat, steps=14, count=56):
    """위아래로 늘인 덩어리. keys: (y, 가운데 z, 반너비, 반길이, 각짐)."""
    rings = []
    for y, z, a, b, n in spline(keys, steps):
        px, pz = superellipse(a, b, n, count)
        rings.append(np.stack([px, np.full(count, y), z + pz], 1))
    return skin(rings, mat)


def box(center, size, mat, radius=0.01, segments=3, turn=None):
    c, s = np.array(center, float), np.array(size, float) / 2
    v = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) * s
    if turn is not None:
        v = v @ rotation(*turn).T
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    ob = mesh(v + c, f, mat)
    return bevel(ob, radius, segments) if radius else ob


def rotation(x=0, y=0, z=0):
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])


def tube(points, radius, mat, sides=10, smooth=6, closed=False):
    """점을 지나는 파이프. `smooth`는 점 사이를 나누는 수다."""
    p = np.array(points, float)
    if smooth > 1 and len(p) > 2:
        q = []
        k = len(p)
        for i in range(k if closed else k - 1):
            a, b, c, d = (p[(i-1) % k], p[i], p[(i+1) % k], p[(i+2) % k]) if closed else (p[max(0, i-1)], p[i], p[i+1], p[min(k-1, i+2)])
            for t in np.linspace(0, 1, smooth, endpoint=False):
                q.append(0.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3))
        if not closed:
            q.append(p[-1])
        p = np.array(q)
    tangent = np.roll(p, -1, 0) - np.roll(p, 1, 0) if closed else np.gradient(p, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    up = np.array([0, 1, 0.]) if abs(tangent[0][1]) < 0.9 else np.array([1., 0, 0])
    rings = []
    a = np.linspace(0, 2*np.pi, sides, endpoint=False)
    for c, t in zip(p, tangent):
        u = up - t * up.dot(t); u /= np.linalg.norm(u); w = np.cross(t, u); up = u
        rings.append(c + radius * (np.cos(a)[:, None]*u + np.sin(a)[:, None]*w))
    return skin(rings + ([rings[0]] if closed else []), mat, caps=not closed)


def lathe(profile, mat, around=48, center=(0, 0, 0)):
    """X축 둘레로 돌린다. profile: (x, 반지름)의 닫힌 고리. 재질을 함께 주려면 (x, r, 재질)."""
    a = np.linspace(0, 2*np.pi, around, endpoint=False)
    n = len(profile)
    verts = [(center[0]+p[0], center[1]+p[1]*np.cos(t), center[2]+p[1]*np.sin(t)) for p in profile for t in a]
    faces, mats = [], []
    for r in range(n):
        s = (r+1) % n
        for i in range(around):
            j = (i+1) % around
            faces.append((r*around+i, r*around+j, s*around+j, s*around+i))
            mats.append(profile[r][2] if len(profile[r]) > 2 else mat)
    ob = mesh(verts, faces, mat)
    ob.data.polygons.foreach_set('material_index', mats)
    return ob


def wing(span, chord, center, mat, angle=0.0, thick=0.11, sweep=0.0, droop=0.0, steps=25):
    """뒤집힌 날개꼴. 누르는 힘을 내는 경주차 날개 모양이다. `sweep`은 끝이 뒤로 가는 길이, `droop`은 끝이 올라가는 높이."""
    t = np.linspace(0, 1, 13)
    half = 5*thick*(0.2969*np.sqrt(t)-0.126*t-0.3516*t**2+0.2843*t**3-0.1036*t**4)
    camber = -0.28*thick/0.11*t*(1-t)
    outline = np.r_[np.c_[t, camber+half], np.c_[t[-2:0:-1], camber[-2:0:-1]-half[-2:0:-1]]]
    rings = []
    for u in np.linspace(-1, 1, steps):
        p = np.zeros((len(outline), 3))
        p[:, 2], p[:, 1] = (0.5-outline[:, 0])*chord, outline[:, 1]*chord
        p = p @ rotation(angle).T
        p += np.array(center) + [u*span/2, droop*abs(u)**2.5, -sweep*abs(u)**1.6]
        rings.append(p)
    return skin(rings, mat)


def plate(outline, thickness, mat, x, radius=0.006):
    """옆에서 본 모양(z, y)을 x 방향으로 두껍게 만든 판."""
    n = len(outline)
    v = [(x+s*thickness/2, y, z) for s in (-1, 1) for z, y in outline]
    f = [list(range(n)), [n+i for i in range(n)][::-1]] + [(i, (i+1) % n, n+(i+1) % n, n+i) for i in range(n)]
    return bevel(mesh(v, f, mat), radius, 2)


def cut(ob, cutter):
    """`cutter`만큼 파낸다. 파낸 면은 cutter의 재질을 따른다."""
    modify(ob, 'BOOLEAN', object=cutter, operation='DIFFERENCE', solver='EXACT')
    bpy.data.objects.remove(cutter)
    return ob


def mirror(make):
    return [make(1), make(-1)]


def join(parts, name):
    def spread(item):
        return [x for p in item for x in spread(p)] if isinstance(item, (list, tuple)) else [item]
    flat = spread(parts)
    bpy.ops.object.select_all(action='DESELECT')
    for p in flat:
        p.select_set(True)
    bpy.context.view_layer.objects.active = flat[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    return ob


def unwrap(ob, angle=1.15, margin=0.003):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=angle, island_margin=margin, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')


def bake_image(ob, size, kind='EMIT', samples=1):
    image = bpy.data.images.new('bake', size, size, float_buffer=True, alpha=True)
    image.colorspace_settings.name = 'Non-Color'
    for m in ob.data.materials:
        tree = m.node_tree
        node = tree.nodes.get('target') or tree.nodes.new('ShaderNodeTexImage')
        node.name = 'target'
        node.image = image
        tree.nodes.active = node
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.bake(type=kind, margin=6, use_clear=True)
    data = np.empty(size*size*4, np.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    return data.reshape(size, size, 4)


def bake_maps(ob, size, ao_samples=48, ao_distance=0.5):
    """텍셀마다 게임 좌표의 위치와 법선, 재질 번호, 그늘을 굽는다. 색은 이 값으로 numpy에서 칠한다."""
    def wire(source):
        for m in ob.data.materials:
            tree = m.node_tree
            e = next(n for n in tree.nodes if n.type == 'EMISSION')
            for link in list(e.inputs[0].links):
                tree.links.remove(link)
            source(m, tree, e)
    maps = {}
    def geometry(output):
        def run(m, tree, e):
            g = tree.nodes.get('geo') or tree.nodes.new('ShaderNodeNewGeometry')
            g.name = 'geo'
            tree.links.new(g.outputs[output], e.inputs[0])
        return run
    for key, output in (('position', 'Position'), ('normal', 'Normal')):
        wire(geometry(output))
        raw = bake_image(ob, size)
        maps[key] = np.stack([raw[..., 0], raw[..., 2], -raw[..., 1]], -1)
        maps['alpha'] = raw[..., 3]
    def ident(m, tree, e):
        e.inputs[0].default_value = (int(m.name[1:]) / 16, 0, 0, 1)
    wire(ident)
    maps['id'] = np.rint(bake_image(ob, size)[..., 0] * 16).astype(int)
    world = bpy.data.worlds.get('ao') or bpy.data.worlds.new('ao')
    bpy.context.scene.world = world
    world.light_settings.distance = ao_distance
    maps['ao'] = np.clip(bake_image(ob, size, 'AO', ao_samples)[..., 0], 0, 1)
    return maps


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def line(value, at, width):
    """`at`에 그은 가는 선. 1이 선이다."""
    return 1 - smooth(width*0.5, width, np.abs(value-at))


def noise(p, scale, seed=0):
    """값 잡음(0~1)."""
    rng = np.random.default_rng(seed)
    grid = rng.random((32, 32, 32), dtype=np.float32)
    q = p*scale
    i = np.floor(q).astype(int); f = q-i; f = f*f*(3-2*f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = np.abs(1-dx-f[..., 0])*np.abs(1-dy-f[..., 1])*np.abs(1-dz-f[..., 2])
                out = out + w*grid[(i[..., 0]+dx) % 32, (i[..., 1]+dy) % 32, (i[..., 2]+dz) % 32]
    return out


def srgb(hexcode):
    return np.array([int(hexcode[i:i+2], 16)/255 for i in (1, 3, 5)], np.float32)


# 재질 번호마다 [색(sRGB), 거칠기, 금속성]
SURFACES = {
    PAINT: ('#cf1620', 0.3, 0.0), WHITE: ('#e9ebee', 0.32, 0.0), CARBON: ('#1b1d21', 0.38, 0.25), BLACK: ('#17181b', 0.62, 0.0),
    METAL: ('#8d939b', 0.36, 0.9), TYRE: ('#1a1a1c', 0.9, 0.0), DARK: ('#0c0d0f', 0.85, 0.0), RIM: ('#3a3e45', 0.3, 0.85),
    GLOW: ('#ff2a1a', 0.3, 0.0), CHROME: ('#d5d9de', 0.14, 1.0), LEATHER: ('#5a3a26', 0.62, 0.0),
}


def paint_maps(maps, decorate=None, weave_scale=70):
    """재질과 위치로 색, 거칠기, 금속성을 칠한다. `decorate(maps, base, rough, metal)`로 무늬를 더한다."""
    shape = maps['id'].shape
    base, rough, metal = np.zeros((*shape, 3), np.float32), np.full(shape, 0.6, np.float32), np.zeros(shape, np.float32)
    for key, (colour, r, m) in SURFACES.items():
        mask = maps['id'] == key
        base[mask], rough[mask], metal[mask] = srgb(colour), r, m
    p = maps['position']
    carbon = maps['id'] == CARBON
    weave = ((np.floor(p[..., 0]*weave_scale+p[..., 1]*weave_scale)+np.floor(p[..., 2]*weave_scale-p[..., 1]*weave_scale*0.5)) % 2)
    base[carbon] *= (0.8+0.55*weave)[carbon][:, None]
    rough += (noise(p, 7.0)-0.5)*0.12
    if decorate:
        decorate(maps, base, rough, metal)
    ao = maps['ao'][..., None]
    base *= 0.35+0.65*ao**0.9
    return base, np.clip(rough, 0.04, 1), np.clip(metal, 0, 1)


def layer(maps, base):
    """`base`의 도장(PAINT) 위에 색을 얹는 함수를 만든다."""
    paint = maps['id'] == PAINT
    def lay(mask, colour):
        k = (np.clip(mask, 0, 1)*paint)[..., None]
        base[:] = base*(1-k)+srgb(colour)*k
    return lay


def band(value, low, high, soft=0.003):
    """`low`와 `high` 사이면 1."""
    return smooth(low-soft, low+soft, value)*(1-smooth(high-soft, high+soft, value))


def dirt(maps, base, rough, top, amount, colour='#6d6254'):
    """바닥에서 `top` 높이까지 묻은 흙먼지."""
    p = maps['position']
    k = smooth(top, top*0.15, p[..., 1])*noise(p, 9, 3)*amount
    base[:] = base*(1-k[..., None])+srgb(colour)*k[..., None]
    rough[:] += k*0.6


def spring(a, b, radius, turns, mat, wire=0.011):
    """`a`에서 `b`까지의 코일 스프링과 가운데 쇼크업소버."""
    a, b = np.array(a, float), np.array(b, float)
    t = (b-a)/np.linalg.norm(b-a)
    u = np.cross(t, [0, 0, 1.0]); u /= np.linalg.norm(u); w = np.cross(t, u)
    q = np.linspace(0, 1, turns*10+1)
    coil = a+(0.14+0.72*q)[:, None]*(b-a)+radius*(np.cos(q*turns*2*np.pi)[:, None]*u+np.sin(q*turns*2*np.pi)[:, None]*w)
    return [tube(coil, wire, mat, 6, 1), tube([a, b], radius*0.38, METAL, 10, 1), tube([a, a+(b-a)*0.5], radius*0.55, DARK, 10, 1)]


def place_wheels(items):
    """왼쪽 바퀴를 제자리에 두고 오른쪽은 반 바퀴 돌려 같은 모델을 쓴다. items: (이름, 축 위치, 모델)."""
    for label, hub, left in items:
        left.name = f'wheel_{label}_l'
        right = left.copy(); right.name = f'wheel_{label}_r'
        bpy.context.scene.collection.objects.link(right)
        left.location = to_blender(np.array([hub]))[0]
        right.location = to_blender(np.array([(-hub[0], *hub[1:])]))[0]
        right.rotation_euler = (0, 0, np.pi)


def save_kart(name, argv):
    bpy.ops.object.select_all(action='DESELECT')
    export(f'{argv[1]}/{name}.glb')
    print('triangles', {o.name: sum(len(p.vertices)-2 for p in o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'})
    if len(argv) > 2:
        preview(argv[2], (2.9, 1.9, 3.7), (0, 0.55, 0.05))
        preview(argv[2].replace('.png', '-back.png'), (-2.7, 2.1, -3.6), (0, 0.6, 0))


def image_from(data, name, folder, colour):
    from PIL import Image
    path = f'{folder}/{name}.png'
    Image.fromarray((np.clip(data[::-1], 0, 1)*255+0.5).astype(np.uint8)).save(path)
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
    return image


def material(name, folder, base, rough, metal, glow=None, normal=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    tree = m.node_tree
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    def texture(data, label, colour):
        node = tree.nodes.new('ShaderNodeTexImage')
        node.image = image_from(data, f'{name}-{label}', folder, colour)
        return node
    tree.links.new(texture(base, 'base', True).outputs[0], shader.inputs['Base Color'])
    split = tree.nodes.new('ShaderNodeSeparateColor')
    tree.links.new(texture(np.stack([np.ones_like(rough), rough, metal], -1), 'orm', False).outputs[0], split.inputs[0])
    tree.links.new(split.outputs['Green'], shader.inputs['Roughness'])
    tree.links.new(split.outputs['Blue'], shader.inputs['Metallic'])
    if glow is not None:
        tree.links.new(texture(glow, 'glow', True).outputs[0], shader.inputs['Emission Color'])
        shader.inputs['Emission Strength'].default_value = 1
    if normal is not None:
        node = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(texture(normal, 'normal', False).outputs[0], node.inputs['Color'])
        tree.links.new(node.outputs[0], shader.inputs['Normal'])
    return m


def finish(ob, mat):
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    ob.data.polygons.foreach_set('material_index', [0]*len(ob.data.polygons))


def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True, export_image_format='AUTO', export_tangents=False)


def preview(path, eye, target, size=(1100, 700), lens=50, samples=24):
    """확인용 그림. 게임 화면과는 조명이 다르다."""
    from mathutils import Vector
    scene = bpy.context.scene
    world = bpy.data.worlds.new('sky'); scene.world = world; world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.58, 0.68, 1)
    if 'sun' not in bpy.data.objects:
        for name, energy, turn in (('sun', 3.5, (0.7, 0.35, 0.6)), ('fill', 1.0, (1.1, -0.4, 3.6))):
            light = bpy.data.lights.new(name, 'SUN'); light.energy = energy; light.angle = 0.2
            ob = bpy.data.objects.new(name, light); ob.rotation_euler = turn; scene.collection.objects.link(ob)
        me = bpy.data.meshes.new('ground'); me.from_pydata([(-9, -9, 0), (9, -9, 0), (9, 9, 0), (-9, 9, 0)], [], [(0, 1, 2, 3)])
        scene.collection.objects.link(bpy.data.objects.new('ground', me))
    camera = bpy.data.cameras.new('camera'); camera.lens = lens
    ob = bpy.data.objects.new('camera', camera); scene.collection.objects.link(ob); scene.camera = ob
    e, t = (Vector(to_blender(np.array([p], float))[0]) for p in (eye, target))
    ob.location = e; ob.rotation_euler = (t-e).to_track_quat('-Z', 'Y').to_euler()
    scene.render.engine = 'CYCLES'; scene.cycles.samples = samples; scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
