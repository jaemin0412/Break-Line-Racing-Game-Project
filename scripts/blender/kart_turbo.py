"""포뮬러 터보. 각진 차체와 넓은 뒷바퀴, 드러난 엔진이 있는 1980년대 형태다. 특정 팀이나 차를 본뜨지 않았다.
실행: python scripts/blender/kart_turbo.py <결과 폴더> [미리보기.png]"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from formula_parts import *

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
reset()

FRONT, REAR = (0.84, 0.31, 1.0), (0.79, 0.42, -1.08)
WHEEL = (0, 0.79, 0.27)

hull = loft([(1.66, 0.2, 0.13, 0.015, 5), (1.62, 0.205, 0.15, 0.035, 5), (1.3, 0.27, 0.19, 0.085, 5.5), (0.9, 0.36, 0.25, 0.155, 6), (0.55, 0.44, 0.31, 0.22, 6), (0.1, 0.47, 0.35, 0.25, 6), (-0.45, 0.48, 0.38, 0.265, 6), (-0.72, 0.48, 0.36, 0.255, 6), (-0.76, 0.48, 0.34, 0.24, 6)], PAINT, 56, 56)
cut(hull, tub([(0.27, -0.1, 0.25, 0.5, 4), (0.45, -0.1, 0.3, 0.56, 4), (0.7, -0.1, 0.315, 0.58, 4), (1.3, -0.1, 0.34, 0.62, 4)], BLACK))
bevel(hull, 0.012, 2, 0.7)
# 운전석 앞의 낮은 바람막이 턱
cowl = loft([(0.86, 0.53, 0.14, 0.02, 4), (0.66, 0.62, 0.22, 0.07, 4), (0.54, 0.68, 0.25, 0.09, 4), (0.5, 0.68, 0.24, 0.08, 4)], PAINT, 16, 32)

def side(s):
    pod = loft([(0.62, 0.3, 0.2, 0.17, 7, s*0.56), (0.58, 0.3, 0.215, 0.185, 7, s*0.565), (-0.3, 0.31, 0.22, 0.195, 7, s*0.57), (-0.56, 0.27, 0.2, 0.15, 7, s*0.55), (-0.68, 0.22, 0.17, 0.09, 6, s*0.52)], PAINT, 36, 44)
    cut(pod, loft([(0.8, 0.31, 0.17, 0.135, 7, s*0.565), (0.4, 0.31, 0.16, 0.125, 7, s*0.565)], DARK, 4, 36))
    bevel(pod, 0.01, 2, 0.7)
    core = [box((s*0.565, 0.31, 0.43), (0.31, 0.24, 0.02), METAL, 0.004, 1), [box((s*0.565, 0.2+0.036*i, 0.445), (0.31, 0.006, 0.02), DARK, 0.001, 1) for i in range(7)]]
    slats = [box((s*0.57, 0.512, 0.16-0.07*i), (0.26, 0.012, 0.045), CARBON, 0.003, 1, turn=(0.45, 0, 0)) for i in range(6)]
    skirt = box((s*0.79, 0.13, -0.02), (0.016, 0.1, 1.25), CARBON, 0.004, 1)
    # 뒷바퀴 앞의 작은 날개
    winglet = [wing(0.3, 0.2, (s*0.66, 0.6, -0.5), PAINT, 0.35, 0.1, steps=9), plate([(-0.38, 0.5), (-0.4, 0.66), (-0.6, 0.74), (-0.62, 0.42)], 0.012, CARBON, s*0.81)]
    mirror_ = [tube([(s*0.3, 0.71, 0.3), (s*0.48, 0.8, 0.3)], 0.01, CARBON, 8, 1), box((s*0.52, 0.82, 0.31), (0.17, 0.085, 0.07), PAINT, 0.02, 4), box((s*0.52, 0.82, 0.272), (0.145, 0.062, 0.006), CHROME, 0.002, 1)]
    fx, fy, fz = FRONT; rx, ry, rz = REAR
    hub, back = s*(fx-0.14), s*(rx-0.24)
    arm = lambda a, b, r=0.017: tube([a, b], r, METAL, 10, 1)
    drum = lambda x, y, z, r: lathe([(-0.05, 0.001), (-0.05, r), (0.05, r), (0.05, 0.001)], METAL, 28, (x, y, z))
    suspension = [arm((s*0.22, 0.4, fz+0.2), (hub, fy+0.1, fz)), arm((s*0.27, 0.44, fz-0.24), (hub, fy+0.1, fz)), arm((s*0.2, 0.22, fz+0.2), (hub, fy-0.1, fz)), arm((s*0.25, 0.22, fz-0.24), (hub, fy-0.1, fz)), arm((s*0.24, 0.46, fz-0.02), (hub, fy-0.08, fz), 0.012), drum(hub, fy, fz, 0.13),
                  arm((s*0.16, 0.56, rz+0.2), (back, ry+0.13, rz), 0.02), arm((s*0.12, 0.54, rz-0.26), (back, ry+0.13, rz), 0.02), arm((s*0.2, 0.25, rz+0.26), (back, ry-0.15, rz), 0.02), arm((s*0.12, 0.25, rz-0.26), (back, ry-0.15, rz), 0.02), tube([(s*0.12, ry-0.02, rz), (back, ry, rz)], 0.035, METAL, 12, 1), drum(back, ry, rz, 0.16),
                  spring((s*0.13, 0.66, rz+0.04), (s*(rx-0.34), ry-0.06, rz+0.04), 0.045, 7, GLOW, 0.01)]
    # 터보차저: 달팽이집과 흡기관, 배기관
    spiral = [(s*(0.33), 0.5+0.075*np.cos(t)*(1-t/16), -0.84+0.075*np.sin(t)*(1-t/16)) for t in np.linspace(0, 1.75*np.pi, 16)]
    turbo = [tube(spiral, 0.042, METAL, 14, 2), lathe([(-0.05, 0.001), (-0.05, 0.055), (0.07, 0.065), (0.085, 0.055), (0.06, 0.03), (0.06, 0.001)], CHROME, 28, (s*0.37, 0.5, -0.84)),
             tube([(s*0.3, 0.57, -0.84), (s*0.3, 0.74, -0.86), (s*0.2, 0.85, -0.92), (s*0.1, 0.86, -0.98)], 0.04, CHROME, 16, 8), tube([(s*0.3, 0.44, -0.9), (s*0.3, 0.42, -1.1), (s*0.22, 0.48, -1.35), (s*0.2, 0.54, -1.6)], 0.052, CHROME, 20, 8), tube([(s*0.2, 0.539, -1.597), (s*0.2, 0.541, -1.607)], 0.042, DARK, 18, 1)]
    heads = [box((s*0.15, 0.6, -1.0), (0.13, 0.1, 0.42), PAINT, 0.02, 3, turn=(0, 0, -s*0.5)), [tube([(s*0.2, 0.54, z), (s*0.28, 0.5, z+0.02), (s*0.3, 0.46, -0.9)], 0.018, CHROME, 10, 5) for z in (-0.86, -1.0, -1.14)]]
    front_wing = [wing(0.74, 0.36, (s*0.53, 0.145, 1.5), PAINT, 0.07, 0.1, steps=9), wing(0.74, 0.09, (s*0.53, 0.2, 1.3), WHITE, 0.5, 0.1, steps=9), plate([(1.72, 0.07), (1.72, 0.2), (1.24, 0.28), (1.24, 0.07)], 0.018, PAINT, s*0.905)]
    return [pod, core, slats, skirt, winglet, mirror_, suspension, turbo, heads, front_wing]

engine = [box((0, 0.44, -1.0), (0.26, 0.34, 0.5), METAL, 0.02), box((0, 0.84, -1.0), (0.2, 0.09, 0.42), CHROME, 0.04, 5), [box((0, 0.89, -0.84-0.055*i), (0.16, 0.012, 0.02), METAL, 0.004, 1) for i in range(6)], [tube([(s*0.05, 0.8, z), (s*0.12, 0.66, z)], 0.022, CHROME, 10, 1) for s in (1, -1) for z in (-0.86, -1.0, -1.14)],
          box((0, 0.4, -1.42), (0.2, 0.26, 0.36), METAL, 0.03)]
hoop = [tube([(-0.25, 0.7, -0.66), (-0.24, 1.2, -0.68), (-0.14, 1.36, -0.68), (0.14, 1.36, -0.68), (0.24, 1.2, -0.68), (0.25, 0.7, -0.66)], 0.026, CHROME, 14, 7), [tube([(s*0.2, 1.28, -0.68), (s*0.12, 0.66, -1.2)], 0.018, CHROME, 10, 1) for s in (1, -1)]]
floor = loft([(0.72, 0.1, 0.26, 0.015, 9), (0.6, 0.1, 0.78, 0.016, 9), (-0.6, 0.1, 0.78, 0.016, 9), (-0.72, 0.1, 0.5, 0.016, 9), (-1.4, 0.14, 0.45, 0.016, 9)], CARBON, 30, 40)
# 크고 네모난 뒷날개
rear = [wing(1.44, 0.46, (0, 1.06, -1.5), PAINT, 0.2, 0.11), wing(1.44, 0.2, (0, 1.24, -1.74), WHITE, 0.72, 0.1), wing(1.44, 0.16, (0, 0.86, -1.3), CARBON, 0.1, 0.1),
        mirror(lambda s: plate([(-1.18, 0.78), (-1.18, 1.06), (-1.5, 1.3), (-1.84, 1.36), (-1.84, 0.78)], 0.02, PAINT, s*0.73, 0.008)), plate([(-1.34, 0.5), (-1.3, 1.02), (-1.6, 1.06), (-1.56, 0.5)], 0.03, CARBON, 0.0)]
seat = [loft([(-0.34, 0.74, 0.21, 0.02, 4), (-0.42, 0.74, 0.25, 0.28, 4), (-0.56, 0.76, 0.26, 0.31, 4), (-0.62, 0.76, 0.22, 0.27, 4)], BLACK, 18, 36), box((0, 0.68, 0.48), (0.34, 0.12, 0.05), CARBON, 0.02), tube([(0, 0.66, 0.46), (0, 0.78, 0.29)], 0.022, METAL, 12, 1)]
lamp = box((0, 0.42, -1.61), (0.16, 0.08, 0.03), GLOW, 0.008)
body = join([hull, cowl, mirror(side), engine, hoop, floor, rear, seat, lamp], 'body')

def livery(maps, base, rough, metal):
    p, n, mid = maps['position'], maps['normal'], maps['id']
    x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
    lay = layer(maps, base)
    white, dark = '#eceef1', '#15171c'
    # 아래는 흰색, 경계에 가는 줄 세 개. 경계는 앞으로 갈수록 낮아진다.
    edge = 0.37-0.14*smooth(0.5, 1.6, z)
    skirted = (z > -0.8)*(z < 1.7)*(x < 0.8)*(n[..., 1] < 0.8)
    lay(skirted*(y < edge), white)
    for k in range(3):
        lay(skirted*band(y-edge, 0.016+0.026*k, 0.028+0.026*k, 0.002), white if k != 1 else dark)
    lay((x < 0.07)*(n[..., 1] > 0.6)*(z > 0.55)*(z < 1.66), white)
    # 날개 옆판의 사선
    plates = (x > 0.7)*(z < -1.15)*(y > 0.75)
    for k in range(3):
        lay(plates*band(z+y*0.8, -0.74-0.11*k, -0.68-0.11*k), white if k != 1 else dark)
    lay((x < 0.68)*(z < -1.25)*(y > 0.95)*band(x, 0.2, 0.42)*(n[..., 1] > 0), white)
    groove = np.maximum.reduce([line(z, at, 0.004)*(x < 0.34) for at in (1.28, 0.92)]+[line(z, 0.3, 0.004)*(x > 0.34)])*((mid == PAINT))
    base[:] *= (1-0.75*groove)[..., None]
    rough[:] = np.maximum(rough, groove*0.8)
    hot = (mid == CHROME)*(z < -0.84)*(y < 0.62)
    base[:] = base*(1-0.5*hot[..., None])+srgb('#8a5a34')*0.5*hot[..., None]
    dirt(maps, base, rough, 0.3, 0.3)

unwrap(body)
maps = bake_maps(body, 2048)
finish(body, material('turbo_body', out, *paint_maps(maps, livery)))

def lace(h, rim):
    """가는 살이 엇갈린 그물 휠."""
    parts = []
    p = lambda r, x, t: (x, r*np.cos(t), r*np.sin(t))
    for i in range(16):
        a = i/16*2*np.pi
        for d in (-0.38, 0.38):
            parts.append(tube([p(rim*0.22, h*0.5, a), p(rim*0.58, h*0.46, a+d*0.55), p(rim*0.94, h*0.56, a+d)], rim*0.03, RIM, 6, 4))
    return parts

place_wheels([(label, hub, slick_wheel(*size, f'wheel_{label}', out, lace, '#f2f3f5', '#c79a3c', '#e9ebee')) for label, hub, size in (('front', FRONT, (0.3, 0.31, 0.2)), ('rear', REAR, (0.52, 0.42, 0.23)))])
steering(out, WHEEL)
save_kart('kart-turbo', sys.argv)
