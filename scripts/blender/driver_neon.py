"""네온 레이서. 실행: python scripts/blender/driver_neon.py <결과 폴더> [미리보기.png]
빛나는 선은 게임에서 플레이어 색으로 물든다."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from suit import *

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

# 슈트: 흰 천은 육각 무늬의 검은 갑옷천, 빨간 천은 짙은 회색 판. 팔뚝과 정강이, 허리띠만 플레이어 색으로 남긴다.
maps = body()
src, orm = textures()
red, white, black = regions(src)
p, n = maps['position'], maps['normal']
x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
shade = np.clip(src.max(-1)/0.86, 0, 1.15)

def hexagons(u, v, size):
    """육각 칸의 경계까지 거리(0이 경계)."""
    s = np.array([1, np.sqrt(3)])*size
    q = np.stack([u, v], -1)
    a, b = q % s-s/2, (q-s/2) % s-s/2
    g = np.where(((a**2).sum(-1) < (b**2).sum(-1))[..., None], a, b)
    g = np.abs(g)
    return size/2-np.maximum(g[..., 0], g[..., 0]*0.5+g[..., 1]*np.sqrt(3)/2)
front = np.abs(n[..., 2]) > 0.6
cells = np.where(x > 0.13, hexagons(p[..., 0], z+0*y, 0.011), hexagons(p[..., 0]+0.0*z, y, 0.011))
cells = np.where(front | (x > 0.13), cells, hexagons(z, y, 0.011))
inner = smooth(0.0004, 0.0012, cells)

keep = np.maximum.reduce([smooth(0.345, 0.35, x), 1-smooth(0.17, 0.175, y), smooth(0.545, 0.55, y)*(1-smooth(0.585, 0.59, y))*(x < 0.12)])
base = np.zeros_like(src); rough = np.full(x.shape, 0.55, np.float32); metal = np.zeros_like(rough)
def lay(mask, colour, r, m):
    k = mask[..., None]
    base[:] = base*(1-k)+(colour if colour.ndim == 3 else colour[None, None]*shade[..., None])*k
    rough[:] = rough*(1-mask)+r*mask; metal[:] = metal*(1-mask)+m*mask
lay(white, (srgb('#262b34')[None, None]*(0.55+0.45*inner[..., None]))*shade[..., None], 0.5, 0.25)
dark = np.clip(src.max(-1)*2.2, 0.35, 1.3)[..., None]
lay(black, srgb('#14171d')[None, None]*dark, 0.7, 0)
redshade = np.clip(src[..., 0:1]/0.82, 0, 1.15)
lay(red*(1-keep), srgb('#4a515e')[None, None]*redshade, 0.34, 0.55)
lay(red*keep, src, 0.4, 0)

# 빨간 천의 가장자리를 따라 빛나는 선. 텍스처 조각의 경계에서는 그리지 않는다.
inside = smooth(0.96, 1.0, blur((maps['alpha'] > 0.5).astype(np.float32), 4))
m = blur((red > 0.5).astype(np.float32), 2)
edge = smooth(0.28, 0.5, 1-np.abs(2*m-1))*inside*(y < 0.83)*(y > 0.1)
# 주름에서 생긴 짧은 선은 흐리게 만들어 지운다.
edge *= smooth(0.1, 0.2, blur(edge, 10))
chest = (x < 0.1)*(z > 0)*(y > 0.6)*(y < 0.8)
bars = np.maximum.reduce([line(y+x*0.7, at, 0.0035) for at in (0.742, 0.722)])*smooth(0.014, 0.016, x)*(1-smooth(0.052, 0.054, x))*chest
spine = line(x, 0, 0.005)*(z < 0)*(y > 0.62)*(y < 0.8)
glow = np.clip(np.maximum.reduce([edge, bars, spine]), 0, 1)
base = base*(1-glow[..., None])+0.85*glow[..., None]
base *= (0.55+0.45*maps['ao'])[..., None]
save_suit(out, base, rough, metal, glow)

# 헬멧
reset()
parts = [shell(CARBON)]
lower = lambda a: -0.34-0.16*np.cos(a*1.3)+0.1*smooth(0.9, 1.5, np.abs(a))
upper = lambda a: 0.3+0.05*np.cos(a*1.2)-0.22*smooth(0.85, 1.5, np.abs(a))
parts.append(patch((-1.5, 1.5), lower, upper, 0.05, DARK, 72, 14, 0.12))
def rim_line(offset, lift, radius, mat):
    a = np.linspace(-1.53, 1.53, 60)
    top = helmet_point(a, upper(a)+offset, lift); low = helmet_point(a[::-1], lower(a[::-1])-offset, lift)
    return tube(np.concatenate([top, low]), radius, mat, 8, 2, True)
parts += [rim_line(0.035, 0.018, 0.0021, GLOW), rim_line(0.075, 0.012, 0.0032, METAL)]
# 정수리 판, 옆 판, 턱 보호대
parts.append(patch((-0.36, 0.36), lambda a: 0.43+0*a, lambda a: 0.985+0*a, 0.045, PAINT, 20, 20, 0.1))
parts.append(patch((np.pi-0.42, np.pi+0.42), lambda a: -0.55+0*a, lambda a: 0.985+0*a, 0.045, PAINT, 20, 30, 0.08))
for s in (1, -1):
    parts.append(patch(tuple(sorted((s*0.62, s*2.35))), lambda a: 0.46+0*a, lambda a: 0.93+0*a, 0.035, CARBON, 32, 10, 0.12))
    parts.append(patch(tuple(sorted((s*2.0, s*2.62))), lambda a: -0.6+0*a, lambda a: 0.3+0*a, 0.035, CARBON, 16, 12, 0.14))
    parts.append(patch(tuple(sorted((s*0.2, s*1.25))), lambda a: -0.86+0*a, lambda a: -0.58+0.12*smooth(0.4, 1.2, np.abs(a)), 0.07, PAINT, 30, 8, 0.2))
    parts.append(patch(tuple(sorted((s*0.34, s*0.52))), lambda a: -0.78+0*a, lambda a: -0.68+0*a, 0.085, GLOW, 8, 4, 0.2))
    # 귀 쪽의 통신 장치
    centre = helmet_point(np.array(s*1.72), np.array(-0.12))
    pod = lathe([(-0.006, 0.0001), (-0.006, 0.024), (0.006, 0.0225), (0.0085, 0.019), (0.0065, 0.017), (0.0065, 0.0135), (0.009, 0.0125), (0.0095, 0.0001)], METAL, 40)
    ring = tube([(0.0078, 0.0153*np.cos(t), 0.0153*np.sin(t)) for t in np.linspace(0, 2*np.pi, 24, endpoint=False)], 0.0014, GLOW, 8, 2, True)
    for o in (pod, ring):
        o.location = to_blender(centre[None])[0]; o.rotation_euler = (0, 0, 0.12 if s > 0 else np.pi-0.12)
    parts += [pod, ring]
    blade = plate([(centre[2]-0.004, 0.925), (centre[2]-0.05, 0.968), (centre[2]-0.064, 0.964), (centre[2]-0.034, 0.915)], 0.004, CARBON, s*0.0725, 0.0008)
    parts.append(blade)
bpy.context.view_layer.update()
helmet = join(parts, 'helmet')

def finish_helmet(maps, base, rough, metal):
    q, mid = maps['position'], maps['id']
    visor = mid == DARK
    base[visor] = srgb('#07090d'); rough[visor] = 0.05; metal[visor] = 0.6
    light = mid == GLOW
    base[light] = 0.85
    grey = mid == CARBON
    base[grey] *= 1.15; rough[grey] = 0.3
unwrap(helmet, 1.2, 0.004)
hm = bake_maps(helmet, 1024, 48, 0.03)
b, r, me = paint_maps(hm, finish_helmet, 900)
glow_map = np.repeat((hm['id'] == GLOW).astype(np.float32)[..., None], 3, -1)
b[hm['id'] == GLOW] = 0.85
finish(helmet, material('helmet', out, b, r, me, glow_map))
export(f'{out}/helmet.glb')
print('triangles', sum(len(f.vertices)-2 for f in helmet.data.polygons))
if len(sys.argv) > 2:
    preview(sys.argv[2], (0.22, 0.97, 0.42), (0, 0.925, 0), (700, 700), 60)
    preview(sys.argv[2].replace('.png', '-back.png'), (-0.36, 1.0, -0.3), (0, 0.925, 0), (700, 700), 60)
