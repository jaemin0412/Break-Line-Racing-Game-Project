"""기본 드라이버의 몸(public/models/driver.glb)을 바탕으로 슈트 텍스처를 다시 칠할 때 쓰는 도구."""
import io, json, os, struct, tempfile
from kit import *
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRIVER = f'{ROOT}/public/models/driver.glb'
CACHE = f'{tempfile.gettempdir()}/break-line-suit.npz'
SIZE = 2048


def textures():
    """드라이버 GLB에 든 그림 [색, 거칠기와 금속성, 법선]."""
    data = open(DRIVER, 'rb').read()
    length = struct.unpack('<I', data[12:16])[0]
    info = json.loads(data[20:20+length]); blob = data[28+length:]
    def read(index):
        view = info['bufferViews'][info['images'][info['textures'][index].get('source', info['textures'][index].get('extensions', {}).get('EXT_texture_webp', {}).get('source'))]['bufferView']]
        start = view.get('byteOffset', 0)
        image = Image.open(io.BytesIO(blob[start:start+view['byteLength']])).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)
        return np.asarray(image, np.float32)[::-1]/255
    m = info['materials'][0]
    return read(m['pbrMetallicRoughness']['baseColorTexture']['index']), read(m['pbrMetallicRoughness']['metallicRoughnessTexture']['index'])


def body():
    """몸의 텍셀마다 [위치, 법선, 그늘]. 굽는 데 오래 걸려 임시 폴더에 둔다."""
    if os.path.exists(CACHE):
        return dict(np.load(CACHE))
    reset()
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=DRIVER)
    ob = next(o for o in set(bpy.data.objects)-before if o.type == 'MESH' and len(o.data.vertices) > 1000)
    ob.data.materials.clear(); ob.data.materials.append(bpy.data.materials['m0'])
    maps = bake_maps(ob, SIZE, 32, 0.08)
    np.savez(CACHE, **{k: maps[k] for k in ('position', 'normal', 'alpha', 'ao')})
    return dict(np.load(CACHE))


def blur(a, radius):
    """가로세로 상자 흐림 두 번."""
    for _ in range(2):
        for axis in (0, 1):
            c = np.cumsum(np.pad(a, [(radius+1, radius) if i == axis else (0, 0) for i in range(a.ndim)], 'edge'), axis, dtype=np.float64)
            n = a.shape[axis]
            a = (np.take(c, range(2*radius+1, n+2*radius+1), axis)-np.take(c, range(0, n), axis))/(2*radius+1)
    return a.astype(np.float32)


def regions(base):
    """원래 그림에서 [빨간 천, 흰 천, 검은 천]을 나눈다."""
    linear = np.where(base <= 0.04045, base/12.92, ((base+0.055)/1.055)**2.4)
    red = smooth(0.3, 0.55, (linear[..., 0]-linear[..., 2])/np.maximum(linear[..., 0], 1e-3))*smooth(0.02, 0.09, linear[..., 0])
    light = base.max(-1)
    white = (1-red)*smooth(0.3, 0.45, light)
    return red, white, (1-red)*(1-smooth(0.3, 0.45, light))


def helmet_point(angle, y, lift=0.0, size=(0.068, 0.08, 0.083), centre=(0, 0.921, -0.004), chin=0.014):
    """헬멧 표면. angle 0이 앞이고 y는 -1(아래)에서 1(꼭대기)."""
    y = np.clip(y, -1, 1); r = np.sqrt(np.maximum(0, 1-np.abs(y)**2.3))
    x, z = np.sin(angle)*r, np.cos(angle)*r
    low = smooth(0.0, 0.75, -y)
    k = 1+lift
    return np.stack([centre[0]+x*(size[0]-0.007*low)*k, centre[1]+y*size[1]*k, centre[2]+(z*(size[2]-0.006*low)+np.maximum(0, z)*low*chin)*k], -1)


def patch(angles, lower, upper, lift, mat, columns=48, rows=12, edge=0.16, **shape):
    """헬멧 위에 볼록하게 얹은 판. `lower`와 `upper`는 각도에 따른 아래위 경계."""
    a = np.linspace(*angles, columns+1); t = np.linspace(0, 1, rows+1)
    A, T = np.meshgrid(a, t)
    lo, hi = np.broadcast_to(lower(a), a.shape), np.broadcast_to(upper(a), a.shape)
    Y = lo+(hi-lo)*T
    u = np.linspace(0, 1, columns+1)[None]
    rim = np.minimum(smooth(0, edge, T)*smooth(0, edge, 1-T), smooth(0, edge*0.5, u)*smooth(0, edge*0.5, 1-u))
    v = helmet_point(A, Y, lift*np.sqrt(rim)-0.02*(rim == 0), **shape).reshape(-1, 3)
    n = columns+1
    f = [(r*n+c, r*n+c+1, (r+1)*n+c+1, (r+1)*n+c) for r in range(rows) for c in range(columns)]
    return mesh(v, f, mat)


def shell(mat, bottom=-0.9, **shape):
    rings = [helmet_point(np.linspace(0, 2*np.pi, 64, endpoint=False), np.full(64, y), **shape) for y in np.sin(np.linspace(np.arcsin(bottom), np.pi/2-0.02, 30))]
    return skin(rings, mat)


def save_suit(folder, base, rough, metal, glow=None):
    save = lambda data, name: Image.fromarray((np.clip(data[::-1], 0, 1)*255+0.5).astype(np.uint8)).save(f'{folder}/suit-{name}.png')
    save(base, 'base'); save(np.stack([np.ones_like(rough), rough, metal], -1), 'orm')
    if glow is not None:
        save(np.repeat(glow[..., None], 3, -1), 'glow')
