"""로봇. 실행: python scripts/blender/driver_robot.py <결과 폴더> [미리보기.png]
흰 금속판과 검은 관절, 유리 얼굴에 눈이 빛난다. 빨간 판과 빛은 게임에서 플레이어 색으로 물든다."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from suit import *

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

maps = body()
p, n = maps['position'], maps['normal']
x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
base = np.zeros((*x.shape, 3), np.float32); rough = np.full(x.shape, 0.34, np.float32); metal = np.full(x.shape, 0.35, np.float32)
height = np.ones_like(x)
def lay(mask, colour, r=0.34, m=0.35):
    k = np.asarray(mask, np.float32)[..., None]
    base[:] = base*(1-k)+srgb(colour)[None, None]*k
    rough[:] = rough*(1-k[..., 0])+r*k[..., 0]; metal[:] = metal*(1-k[..., 0])+m*k[..., 0]
stripe = lambda value, a, b: smooth(a-0.001, a, value)*(1-smooth(b, b+0.001, value))
arm = x > 0.125+0.1*smooth(0.72, 0.66, y)
arm = arm*(y > 0.66)
leg = (~(arm > 0))*(y < 0.5)
trunk = (~(arm > 0))*(y >= 0.5)
lay(np.ones_like(x), '#dfe3e8')

# 관절: 주름진 검은 고무
joint = np.maximum.reduce([arm*stripe(x, 0.125, 0.148), arm*stripe(x, 0.238, 0.288), arm*stripe(x, 0.388, 0.408), leg*stripe(y, 0.244, 0.302)*(1-(z > 0.02)*stripe(y, 0.256, 0.29)), leg*stripe(y, 0.085, 0.112), trunk*stripe(y, 0.575, 0.632), stripe(y, 0.455, 0.5)*(x < 0.03+0.5*(y-0.455))*leg, trunk*(y > 0.822)])
along = np.where(arm > 0, x, y)
ribs = 0.5+0.5*np.cos(along*2*np.pi/0.0095)
lay(joint, '#191c21', 0.7, 0.1)
base *= (1-joint*0.5*(1-ribs))[..., None]
height = height*(1-joint)+joint*(0.35+0.3*ribs)

# 손과 발은 짙은 금속
hand = arm*(x >= 0.408); foot = leg*(y < 0.085)
lay(np.maximum(hand, foot), '#3b424d', 0.36, 0.8)

# 플레이어 색 판: 어깨, 팔뚝 바깥, 가슴 위쪽, 허벅지 앞, 정강이
up = n[..., 1]
paint = np.maximum.reduce([arm*stripe(x, 0.152, 0.196), arm*stripe(x, 0.3, 0.372)*(up > 0.1), trunk*stripe(y, 0.742+0.25*x, 0.818), leg*stripe(y, 0.34, 0.43)*(np.abs(n[..., 2]) > 0.55)*(z > -0.01), leg*stripe(y, 0.256, 0.29)*(z > 0.02), leg*stripe(y, 0.15, 0.225)*(z < -0.01)*(np.abs(n[..., 2]) > 0.5)])
lay(paint, '#cf1620', 0.3, 0.2)

# 판 사이의 홈
seams = [trunk*line(y, 0.742+0.25*x, 0.0016), trunk*line(x, 0.0, 0.0014)*(y > 0.632)*(y < 0.742), trunk*line(y, 0.68-0.35*x, 0.0014), trunk*line(y, 0.53+0.3*x, 0.0014),
         arm*line(x, 0.198, 0.0016), arm*line(x, 0.15, 0.0014), arm*line(x, 0.297, 0.0014), arm*line(x, 0.374, 0.0014), arm*line(up, 0.1, 0.03)*(x > 0.297)*(x < 0.374), leg*line(y, 0.34, 0.0016), leg*line(y, 0.43, 0.0016), leg*line(y, 0.225, 0.0016), leg*line(y, 0.15, 0.0014), leg*line(n[..., 0], 0.0, 0.03)*(y > 0.112)*(y < 0.24), trunk*line(z, -0.008, 0.0014)*(x > 0.05)*(y > 0.632)*(y < 0.742)]
inside = smooth(0.96, 1.0, blur((maps['alpha'] > 0.5).astype(np.float32), 4))
edge = np.abs(np.gradient(blur(paint.astype(np.float32), 1), axis=0))+np.abs(np.gradient(blur(paint.astype(np.float32), 1), axis=1))
groove = np.clip(np.maximum.reduce(seams+[smooth(0.05, 0.25, edge)*inside]), 0, 1)*(1-joint)
base *= (1-0.85*groove)[..., None]; rough[:] = np.maximum(rough, 0.8*groove)
height = height-0.5*groove*(1-joint)

# 나사
def bolts(mask, u, v, points):
    out_ = np.zeros_like(x)
    for a, b in points:
        out_ = np.maximum(out_, 1-smooth(0.0026, 0.0034, np.hypot(u-a, v-b)))
    return out_*mask
b = np.maximum.reduce([bolts(trunk*(np.abs(n[..., 2]) > 0.4), x, y, [(0.03, 0.735), (0.085, 0.655), (0.03, 0.65), (0.05, 0.55), (0.09, 0.8)]), bolts(leg*(np.abs(n[..., 2]) > 0.4), x, y, [(0.055, 0.445), (0.055, 0.325), (0.055, 0.14)]), bolts(arm*(np.abs(up) > 0.3), x, z+0.034, [(0.215, 0.012), (0.215, -0.012)])])
lay(b, '#59616d', 0.3, 0.9)

# 빛: 가슴의 둥근 등, 팔과 다리의 짧은 선
front = (z > 0)*trunk*(n[..., 2] > 0.2)
r = np.hypot(p[..., 0], y-0.7)
lay(front*(r < 0.031), '#23272e', 0.4, 0.7)
spokes = 0.5+0.5*np.cos(np.arctan2(y-0.7, p[..., 0])*6)
core = front*np.maximum(1-smooth(0.011, 0.012, r), stripe(r, 0.018, 0.0245)*smooth(0.1, 0.25, spokes))
glow = np.maximum.reduce([core, arm*(up > 0.75)*stripe(x, 0.315, 0.358)*(np.abs(z+0.034) < 0.0035), leg*(n[..., 2] > 0.6)*stripe(y, 0.165, 0.215)*(np.abs(x-0.055) < 0.003), (z < 0)*trunk*(x < 0.004)*stripe(y, 0.65, 0.73)])
glow = np.clip(glow, 0, 1)*inside
base = base*(1-glow[..., None])+0.85*glow[..., None]
# 모서리의 닳은 자국과 그늘
wear = noise(p, 40, 3)*noise(p, 9, 7)
base *= (0.93+0.14*wear)[..., None]; rough[:] = np.clip(rough+0.14*(wear-0.3), 0.1, 1)
base *= (0.5+0.5*maps['ao'])[..., None]
save_suit(out, base, rough, metal, glow)
# 천 주름 대신 판의 높낮이로 만든 법선
h = blur(height, 1)*(SIZE/512)
dv, du = np.gradient(h)
normal = np.stack([-du*1.1*inside, -dv*1.1*inside, np.ones_like(h)], -1)
normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
Image.fromarray(((normal[::-1]*0.5+0.5)*255+0.5).astype(np.uint8)).save(f'{out}/suit-normal.png')

reset()
form = dict(size=(0.07, 0.076, 0.082), chin=0.006)
parts = [shell(WHITE, -0.93, **form)]
# 유리 얼굴
lower = lambda a: -0.52+0.14*smooth(0.5, 1.1, np.abs(a))
upper = lambda a: 0.46-0.16*smooth(0.5, 1.1, np.abs(a))
parts.append(patch((-1.12, 1.12), lower, upper, 0.045, DARK, 60, 20, 0.1, **form))
a = np.linspace(-1.14, 1.14, 50)
parts.append(tube(np.concatenate([helmet_point(a, upper(a)+0.02, 0.012, **form), helmet_point(a[::-1], lower(a[::-1])-0.02, 0.012, **form)]), 0.0034, METAL, 8, 2, True))
# 눈: 둥근 사각 등 두 개와 아래의 작은 선
for s in (1, -1):
    parts.append(patch(tuple(sorted((s*0.24, s*0.56))), lambda a: -0.14+0*a, lambda a: 0.2+0*a, 0.078, GLOW, 16, 12, 0.5, **form))
parts.append(patch((-0.15, 0.15), lambda a: -0.31+0*a, lambda a: -0.27+0*a, 0.066, GLOW, 14, 4, 0.4, **form))
# 정수리의 색 판, 뒤통수의 방열판, 턱
parts.append(patch((-0.5, 0.5), lambda a: 0.56+0*a, lambda a: 0.975+0*a, 0.05, PAINT, 24, 18, 0.12, **form))
parts.append(patch((np.pi-0.7, np.pi+0.7), lambda a: 0.1+0*a, lambda a: 0.975+0*a, 0.05, PAINT, 30, 24, 0.1, **form))
for k in range(5):
    parts.append(patch((np.pi-0.55, np.pi+0.55), lambda a, k=k: -0.68+0.14*k+0*a, lambda a, k=k: -0.6+0.14*k+0*a, 0.05, DARK, 24, 4, 0.3, **form))
parts.append(patch((-0.42, 0.42), lambda a: -0.9+0*a, lambda a: -0.64+0*a, 0.07, METAL, 24, 8, 0.25, **form))
for s in (1, -1):
    centre = helmet_point(np.array(s*1.62), np.array(-0.04), **form)
    pod = lathe([(-0.008, 0.0001), (-0.008, 0.026), (0.006, 0.0245), (0.009, 0.021), (0.007, 0.018), (0.007, 0.011), (0.013, 0.0095), (0.013, 0.0001)], METAL, 40)
    ring = tube([(0.0088, 0.0146*np.cos(t), 0.0146*np.sin(t)) for t in np.linspace(0, 2*np.pi, 24, endpoint=False)], 0.0018, GLOW, 8, 2, True)
    for o in (pod, ring):
        o.location = to_blender(centre[None])[0]; o.rotation_euler = (0, 0, 0.05 if s > 0 else np.pi-0.05)
    parts += [pod, ring]
# 한쪽에만 있는 짧은 안테나
q = helmet_point(np.array(1.62), np.array(-0.04), **form)
parts.append(tube([q+np.array([0.004, 0.018, -0.006]), q+np.array([0.007, 0.055, -0.016]), q+np.array([0.008, 0.086, -0.026])], 0.0022, METAL, 8, 5))
tip = lathe([(-0.005, 0.0001), (-0.0035, 0.0035), (0, 0.005), (0.0035, 0.0035), (0.005, 0.0001)], GLOW, 16); tip.location = to_blender((q+np.array([0.008, 0.089, -0.027]))[None])[0]
# 목의 주름관
parts += [tip, [lathe([(-0.0045, 0.03), (-0.0045, 0.041), (0, 0.044), (0.0045, 0.041), (0.0045, 0.03)], BLACK, 36, (0, 0, 0)) for _ in range(3)]]
for k, o in enumerate(parts[-1]):
    o.rotation_euler = (0, np.pi/2, 0); o.location = to_blender(np.array([[0, 0.856-0.0095*k, -0.006]]))[0]
bpy.context.view_layer.update()
helmet = join(parts, 'helmet')

def finish_helmet(maps, base, rough, metal):
    q, mid = maps['position'], maps['id']
    glass = mid == DARK
    base[glass] = srgb('#06080c'); rough[glass] = 0.05; metal[glass] = 0.6
    body_ = mid == WHITE
    base[body_] = srgb('#dfe3e8'); rough[body_] = 0.3; metal[body_] = 0.3
    cut_ = np.maximum(line(q[..., 2], -0.012, 0.0009), line(q[..., 1], 0.885, 0.0009)*(q[..., 2] < 0.04))*body_
    base[:] *= (1-0.8*cut_)[..., None]
unwrap(helmet, 1.2, 0.004)
hm = bake_maps(helmet, 1024, 48, 0.03)
b, r, me = paint_maps(hm, finish_helmet, 900)
light = np.repeat((hm['id'] == GLOW).astype(np.float32)[..., None], 3, -1)
b[hm['id'] == GLOW] = 0.85
finish(helmet, material('helmet', out, b, r, me, light))
export(f'{out}/helmet.glb')
print('triangles', sum(len(f.vertices)-2 for f in helmet.data.polygons))
if len(sys.argv) > 2:
    preview(sys.argv[2], (0.22, 0.97, 0.42), (0, 0.925, 0), (700, 700), 60)
    preview(sys.argv[2].replace('.png', '-back.png'), (-0.36, 1.0, -0.3), (0, 0.925, 0), (700, 700), 60)
