"""클래식 레이서. 실행: python scripts/blender/driver_classic.py <결과 폴더> [미리보기.png]
아이보리색 면 작업복에 얼굴이 열린 헬멧과 고글을 쓴다. 빨간 부분은 게임에서 플레이어 색으로 물든다."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from suit import *

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

maps = body()
src, orm = textures()
red, white, black = regions(src)
p, n = maps['position'], maps['normal']
x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
shade = np.clip(src.max(-1)/0.86, 0, 1.12)
base = np.zeros_like(src); rough = np.full(x.shape, 0.86, np.float32); metal = np.zeros_like(rough)
def lay(mask, colour, r=0.86, m=0.0, tone=None):
    k = np.asarray(mask, np.float32)[..., None]
    base[:] = base*(1-k)+srgb(colour)[None, None]*(shade if tone is None else tone)[..., None]*k
    rough[:] = rough*(1-k[..., 0])+r*k[..., 0]; metal[:] = metal*(1-k[..., 0])+m*k[..., 0]
redshade = np.clip(src[..., 0]/0.82, 0, 1.12)
# 장갑과 신발은 검은 가죽, 나머지는 아이보리색 면.
leather = np.maximum(smooth(0.388, 0.392, x), 1-smooth(0.105, 0.11, y))
cloth = np.clip(np.where(red > 0.5, redshade, np.where(white > 0.5, shade, np.clip(src.max(-1)*2.4, 0.55, 1.0))), 0.5, 1.1)
weave = 0.97+0.03*np.sin(p[..., 1]*5200)*np.sin((p[..., 0]+p[..., 2])*5200)
lay(np.ones_like(x), '#dcd6ca', tone=cloth*weave)
lay(leather, '#1b1a1c', 0.5, tone=np.clip(src.max(-1)*1.6, 0.6, 1.5))
# 가슴과 팔을 지나는 플레이어 색 띠
torso = x < 0.15
sleeve = (x > 0.17)*(x < 0.388)
stripe = lambda value, a, b: smooth(a-0.001, a, value)*(1-smooth(b, b+0.001, value))
lay(torso*stripe(y, 0.685, 0.725)*(y < 0.8), '#cf1620', 0.8, tone=cloth)
lay(torso*stripe(y, 0.668, 0.676), '#cf1620', 0.8, tone=cloth)
lay(sleeve*stripe(x, 0.205, 0.235), '#cf1620', 0.8, tone=cloth)
lay(sleeve*stripe(x, 0.242, 0.248), '#cf1620', 0.8, tone=cloth)
lay((y > 0.8)*(y < 0.87)*(x < 0.07), '#cf1620', 0.8, tone=cloth)
# 바지 옆선, 허리띠와 버클
lay((np.abs(n[..., 0]) > 0.9)*(y < 0.53)*(y > 0.11)*(np.abs(z+0.008) < 0.012)*(x > 0.06), '#cf1620', 0.8, tone=cloth)
belt = torso*stripe(y, 0.552, 0.575)
lay(belt, '#26201d', 0.45, tone=np.ones_like(x))
lay(belt*(x < 0.018)*(z > 0), '#c9ced5', 0.25, 1.0, np.ones_like(x))
lay(belt*(x < 0.012)*(z > 0)*stripe(y, 0.558, 0.569), '#26201d', 0.45, 0, np.ones_like(x))
# 지퍼와 가슴 주머니의 박음질
front = (z > 0)*(n[..., 2] > 0.3)
lay(line(x, 0, 0.0022)*front*(y > 0.58)*(y < 0.81), '#8d9299', 0.35, 0.9, np.ones_like(x))
pocket = front*(x < 0.085)*(x > 0.03)
seam = np.maximum(pocket*(line(y, 0.66, 0.001)+line(y, 0.612, 0.001)), front*(y > 0.612)*(y < 0.66)*(line(x, 0.031, 0.001)+line(x, 0.084, 0.001)))
lay(np.clip(seam, 0, 1)*0.7, '#6f6a62')
base *= (0.5+0.5*maps['ao'])[..., None]
save_suit(out, base, rough, metal)

reset()
# 얼굴을 덮은 흰 두건. 헬멧보다 조금 작다.
inner = dict(size=(0.0585, 0.071, 0.071))
parts = [shell(WHITE, -0.96, **inner)]
# 코와 입 쪽의 완만한 굴곡
parts.append(patch((-0.3, 0.3), lambda a: -0.36+0*a, lambda a: 0.06+0*a, 0.14, WHITE, 20, 16, 0.45, **inner))
# 헬멧: 이마 위와 옆, 뒤를 덮고 얼굴은 열려 있다.
def brim(a):
    a = np.abs((a+np.pi) % (2*np.pi)-np.pi)
    return 0.3-1.0*smooth(0.92, 1.3, a)
angles = np.linspace(-np.pi, np.pi, 97)
outer = [helmet_point(angles[:-1], brim(angles[:-1])+(0.9996-brim(angles[:-1]))*t, 0.012) for t in np.sin(np.linspace(0, np.pi/2, 30))]
lining = [helmet_point(angles[:-1], brim(angles[:-1]), k) for k in (-0.11, -0.03, 0.0)]
parts.append(skin(lining+outer, PAINT))
parts.append(tube(helmet_point(angles[:-1], brim(angles[:-1]), 0.006), 0.0024, CHROME, 8, 1, True))
# 작은 챙과 똑딱단추
visor = [helmet_point(np.linspace(-0.72, 0.72, 25), np.full(25, 0.33), k)+np.stack([0*angles[:25], -0.006*np.full(25, k*3), 0*angles[:25]], -1) for k in (0.0, 0.1, 0.2)]
v = np.concatenate([r for r in visor]+[r-np.array([0, 0.0022, 0]) for r in visor]); m = 25
faces = []
for r in range(2):
    for c in range(m-1):
        a = r*m+c; faces += [(a, a+m, a+m+1, a+1), (a+3*m, a+3*m+1, a+4*m+1, a+4*m)]
faces += [(2*m+c, 5*m+c, 5*m+c+1, 2*m+c+1) for c in range(m-1)]
parts.append(mesh(v, faces, BLACK))
for a in (-0.55, 0, 0.55):
    q = helmet_point(np.array(a), np.array(0.4), 0.015)
    parts.append(lathe([(-0.0, 0.0001), (-0.0, 0.0034), (0.0016, 0.003), (0.0022, 0.0001)], CHROME, 16))
    parts[-1].location = to_blender(q[None])[0]; parts[-1].rotation_euler = (0, 0, -np.pi/2+a)
# 고글: 둥근 렌즈 두 개, 가죽 받침, 헬멧을 감는 끈
def lens(s):
    c = s*0.36
    t = np.linspace(0, 2*np.pi, 36, endpoint=False)
    ring = lambda r, k: helmet_point(c+np.cos(t)*0.33*r, -0.02+np.sin(t)*0.235*r, k, **inner)
    return [skin([ring(1.16, 0.0), ring(1.14, 0.09), ring(1.0, 0.15), ring(0.9, 0.15)], BLACK, False), tube(ring(0.98, 0.16), 0.0026, CHROME, 8, 1, True),
            skin([ring(0.96, 0.15), ring(0.7, 0.19), ring(0.35, 0.21), ring(0.02, 0.215)], DARK)]
parts += [lens(1), lens(-1)]
parts.append(tube(helmet_point(np.linspace(-0.07, 0.07, 6), np.full(6, 0.02), 0.17, **inner), 0.0028, CHROME, 8, 1))
def strap(a0, a1, count, lift, low, high):
    a = np.linspace(a0, a1, count)
    k = lift(a)
    return skin([np.stack([helmet_point(t, lo, l) for lo, l in ((low, q-0.012), (low, q), (high, q), (high, q-0.012))]) for t, q in zip(a, k)], BLACK)
parts.append(strap(0.72, 2*np.pi-0.72, 72, lambda a: 0.026-0.1*(1-smooth(0.7, 1.05, np.minimum(a, 2*np.pi-a))), -0.07, 0.05))
# 턱끈과 목의 스카프
parts.append(mirror(lambda s: tube([helmet_point(np.array(s*1.25), np.array(-0.55), 0.0), helmet_point(np.array(s*0.95), np.array(-0.82), 0.0, **inner), helmet_point(np.array(s*0.3), np.array(-0.95), 0.02, **inner)], 0.0034, BLACK, 8, 5)))
bpy.context.view_layer.update()
helmet = join(parts, 'helmet')

def finish_helmet(maps, base, rough, metal):
    q, mid, nn = maps['position'], maps['id'], maps['normal']
    hx, hz = np.abs(q[..., 0]), q[..., 2]
    shellp = mid == PAINT
    # 가운데 흰 줄 두 개
    k = shellp*stripe(hx, 0.007, 0.0165)
    base[:] = base*(1-k[..., None])+srgb('#eceae4')*k[..., None]
    rough[shellp] = 0.22
    cloth_ = mid == WHITE
    base[cloth_] = srgb('#d9d3c8')*(0.94+0.06*np.sin(q[..., 1]*3000))[cloth_][:, None]; rough[cloth_] = 0.95
    glass = mid == DARK
    base[glass] = srgb('#1c2730'); rough[glass] = 0.05; metal[glass] = 0.75
unwrap(helmet, 1.2, 0.004)
hm = bake_maps(helmet, 1024, 48, 0.03)
finish(helmet, material('helmet', out, *paint_maps(hm, finish_helmet, 900)))
export(f'{out}/helmet.glb')
print('triangles', sum(len(f.vertices)-2 for f in helmet.data.polygons))
if len(sys.argv) > 2:
    preview(sys.argv[2], (0.22, 0.97, 0.42), (0, 0.925, 0), (700, 700), 60)
    preview(sys.argv[2].replace('.png', '-back.png'), (-0.36, 1.0, -0.3), (0, 0.925, 0), (700, 700), 60)
