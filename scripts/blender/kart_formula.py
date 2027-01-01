"""포뮬러 카트. 실행: python scripts/blender/kart_formula.py <결과 폴더> [미리보기.png]"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from formula_parts import *

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
reset()

FRONT, REAR = (0.86, 0.3, 1.02), (0.83, 0.36, -1.14)
WHEEL = (0, 0.79, 0.27)

# 차체: 낮은 코에서 운전석을 지나 엔진 덮개로 이어진다.
hull = loft([(1.765, 0.25, 0.02, 0.01, 2), (1.75, 0.252, 0.055, 0.028, 2.1), (1.6, 0.27, 0.13, 0.07, 2.4), (1.25, 0.325, 0.185, 0.115, 2.7), (0.85, 0.4, 0.25, 0.17, 3), (0.5, 0.455, 0.33, 0.225, 3.2),
             (0.1, 0.47, 0.4, 0.26, 3.2), (-0.4, 0.475, 0.43, 0.275, 3.2), (-0.8, 0.49, 0.39, 0.29, 3), (-1.15, 0.5, 0.26, 0.25, 2.8), (-1.5, 0.48, 0.14, 0.15, 2.6), (-1.6, 0.47, 0.1, 0.11, 2.6), (-1.62, 0.47, 0.08, 0.09, 2.6)], PAINT, 64, 48)
cut(hull, tub([(0.27, -0.1, 0.25, 0.5, 3), (0.45, -0.1, 0.31, 0.58, 3), (0.7, -0.1, 0.335, 0.63, 3), (1.3, -0.1, 0.4, 0.72, 3)], BLACK))
bevel(hull, 0.012, 2, 0.7)
# 머리 뒤 흡기구와 등지느러미
hump = loft([(-0.7, 0.86, 0.15, 0.2, 2.6), (-0.9, 0.86, 0.155, 0.19, 2.5), (-1.2, 0.74, 0.1, 0.16, 2.3), (-1.55, 0.58, 0.04, 0.07, 2.2)], PAINT, 28, 36)
cut(hump, loft([(-0.55, 0.9, 0.11, 0.11, 2.6), (-0.85, 0.89, 0.07, 0.08, 2.5)], DARK, 6, 32))
fin = plate([(-0.95, 1.02), (-1.5, 0.94), (-1.56, 0.62), (-1.1, 0.8)], 0.018, CARBON, 0)

def sidepod(s):
    pod = loft([(0.3, 0.37, 0.2, 0.17, 4, s*0.55), (0.1, 0.375, 0.215, 0.185, 4, s*0.56), (-0.3, 0.37, 0.21, 0.18, 3.6, s*0.55), (-0.75, 0.32, 0.15, 0.13, 3, s*0.47), (-1.0, 0.27, 0.07, 0.07, 2.6, s*0.38)], PAINT, 40, 40)
    cut(pod, loft([(0.5, 0.385, 0.165, 0.125, 4, s*0.565), (0.08, 0.385, 0.14, 0.1, 4, s*0.55)], DARK, 4, 32))
    bevel(pod, 0.01, 2, 0.7)
    vanes = [box((s*0.55, 0.385-0.075+0.05*i, 0.2), (0.32, 0.008, 0.09), CARBON, 0.002, 1) for i in range(4)]
    barge = plate([(0.72, 0.13), (0.7, 0.36), (0.5, 0.44), (0.42, 0.13)], 0.014, CARBON, s*0.5)
    return [pod, barge, *vanes]

floor = loft([(0.72, 0.1, 0.3, 0.018, 8), (0.5, 0.1, 0.5, 0.02, 8), (0.2, 0.1, 0.78, 0.02, 8), (-0.7, 0.1, 0.78, 0.02, 8), (-0.85, 0.1, 0.5, 0.02, 8), (-1.5, 0.13, 0.46, 0.02, 8)], CARBON, 40, 40)
strakes = [plate([(-1.1, 0.1), (-1.58, 0.1), (-1.6, 0.27), (-1.15, 0.2)], 0.012, CARBON, x) for x in (-0.42, -0.21, 0, 0.21, 0.42)]

# 앞날개
front = [wing(1.86, 0.26, (0, 0.12, 1.68), WHITE, 0.08, 0.1, 0.1, 0.02), wing(1.8, 0.13, (0, 0.185, 1.53), PAINT, 0.42, 0.1, 0.09, 0.02),
         mirror(lambda s: plate([(1.72, 0.07), (1.74, 0.16), (1.5, 0.29), (1.36, 0.29), (1.36, 0.07)], 0.016, PAINT, s*0.92)),
         mirror(lambda s: plate([(1.72, 0.12), (1.66, 0.26), (1.5, 0.27), (1.56, 0.12)], 0.014, CARBON, s*0.085))]
# 뒷날개
rear = [wing(1.36, 0.34, (0, 1.06, -1.55), PAINT, 0.16, 0.11), wing(1.36, 0.17, (0, 1.17, -1.74), WHITE, 0.62, 0.1),
        mirror(lambda s: plate([(-1.33, 0.9), (-1.34, 1.16), (-1.42, 1.25), (-1.84, 1.29), (-1.84, 0.84), (-1.7, 0.66), (-1.5, 0.68)], 0.018, CARBON, s*0.69)),
        mirror(lambda s: tube([(s*0.09, 0.56, -1.45), (s*0.1, 0.8, -1.5), (s*0.11, 1.05, -1.54)], 0.02, METAL, 10)),
        wing(1.34, 0.13, (0, 0.7, -1.64), CARBON, 0.1, 0.1)]

def suspension(s):
    fx, fy, fz = FRONT; rx, ry, rz = REAR
    arm = lambda a, b, r=0.014: tube([a, b], r, CARBON, 8, 1)
    hub = s*(fx-0.14); back = s*(rx-0.2)
    return [arm((s*0.2, 0.4, fz+0.22), (hub, fy+0.1, fz)), arm((s*0.24, 0.42, fz-0.26), (hub, fy+0.1, fz)), arm((s*0.18, 0.26, fz+0.2), (hub, fy-0.1, fz)), arm((s*0.24, 0.26, fz-0.26), (hub, fy-0.1, fz)),
            arm((s*0.22, 0.48, fz-0.02), (hub, fy-0.06, fz), 0.011), lathe([(-0.05, 0.001), (-0.05, 0.13), (0.04, 0.13), (0.04, 0.001)], METAL, 24, (hub, fy, fz)),
            arm((s*0.2, 0.55, rz+0.25), (back, ry+0.12, rz)), arm((s*0.13, 0.55, rz-0.26), (back, ry+0.12, rz)), arm((s*0.2, 0.3, rz+0.25), (back, ry-0.13, rz)), arm((s*0.13, 0.3, rz-0.26), (back, ry-0.13, rz)),
            tube([(s*0.1, ry, rz), (back, ry, rz)], 0.03, METAL, 12, 1), lathe([(-0.05, 0.001), (-0.05, 0.16), (0.04, 0.16), (0.04, 0.001)], METAL, 24, (back, ry, rz))]

def details(s):
    stalk = tube([(s*0.36, 0.68, 0.22), (s*0.46, 0.76, 0.24), (s*0.52, 0.79, 0.25)], 0.01, CARBON, 8)
    glass = loft([(0.3, 0.8, 0.02, 0.015, 2.4, s*0.57), (0.26, 0.8, 0.075, 0.04, 3, s*0.57), (0.21, 0.8, 0.078, 0.043, 3, s*0.57)], PAINT, 12, 24)
    face = box((s*0.57, 0.8, 0.207), (0.135, 0.07, 0.006), CHROME, 0.003, 1)
    pipe = tube([(s*0.2, 0.5, -0.95), (s*0.3, 0.52, -1.15), (s*0.28, 0.5, -1.45), (s*0.27, 0.5, -1.66)], 0.05, CHROME, 18)
    bore = lathe([(-0.002, 0.001), (-0.002, 0.04), (0.002, 0.04), (0.002, 0.001)], DARK, 18)
    bore.rotation_euler = (0, 0, np.pi/2); bore.location = to_blender(np.array([(s*0.27, 0.5, -1.663)]))[0]
    bpy.context.view_layer.update()
    return [stalk, glass, face, pipe, bore]

# 좌석과 머리받침, 계기판
seat = [loft([(-0.34, 0.72, 0.21, 0.02, 3), (-0.42, 0.7, 0.25, 0.26, 3.4), (-0.56, 0.72, 0.26, 0.29, 3.4), (-0.62, 0.72, 0.22, 0.25, 3.4)], BLACK, 18, 36),
        box((0, 0.68, 0.49), (0.36, 0.13, 0.06), CARBON, 0.02), tube([(0, 0.66, 0.46), (0, 0.78, 0.29)], 0.022, METAL, 12, 1)]
lamp = box((0, 0.47, -1.63), (0.1, 0.05, 0.03), GLOW, 0.008)

body = join([hull, hump, fin, mirror(sidepod), floor, strakes, front[:2], *front[2:], rear[:2], *rear[2:4], rear[4], mirror(suspension), mirror(details), seat, lamp], 'body')

def livery(maps, base, rough, metal):
    p, n, mid = maps['position'], maps['normal'], maps['id']
    x, y, z = np.abs(p[..., 0]), p[..., 1], p[..., 2]
    red = mid == PAINT
    white, black = srgb('#eceef1'), srgb('#16181c')
    def lay(mask, colour):
        m = (np.clip(mask, 0, 1)*red)[..., None]
        base[:] = base*(1-m)+colour*m
    w = 0.003
    hull = x < 0.46
    # 코 윗면을 따라 넓어지는 흰 줄과 가는 검은 테
    spine = x-(0.045+0.05*smooth(1.6, 0.5, z))
    lay((1-smooth(-w, w, spine-0.016))*(n[..., 1] > 0.15)*(z > 0.45), black)
    lay((1-smooth(-w, w, spine))*(n[..., 1] > 0.15)*(z > 0.45), white)
    # 옆구리의 사선
    slant = y-0.42-(z+0.5)*0.34
    for lo, hi, colour in ((-0.105, 0.075, black), (-0.09, 0.06, white)):
        lay(smooth(lo-w, lo+w, slant)*(1-smooth(hi-w, hi+w, slant))*(np.abs(n[..., 0]) > 0.35)*(z < 0.28)*(z > -1.5), colour)
    # 아래쪽은 검은 띠로 눌러 준다.
    lay((1-smooth(0.262, 0.268, y-0.02*(z > 9)))*(z < 0.9)*(y < 0.3), black)
    # 등 흡기구의 흰 번호판 자리
    lay((1-smooth(0.085, 0.09, np.hypot(z+1.02, (y-0.86)*1.1)))*(x < 0.3)*(y > 0.6), white)
    # 꽁무니의 변속기 덮개
    lay((z < -1.5)*(x < 0.2)*(y < 0.66), black)
    # 판 사이 틈
    groove = np.maximum.reduce([line(z, at, 0.004)*hull for at in (1.3, 0.66, -0.78)]+[line(z, -0.2, 0.004)*(x > 0.46)])*((mid == PAINT) | (mid == WHITE))
    base[:] *= (1-0.75*groove)[..., None]
    rough[:] = np.maximum(rough, groove*0.8)
    # 바닥 가까이 묻은 먼지
    dust = smooth(0.32, 0.05, y)*noise(p, 9, 3)*0.3
    base[:] = base*(1-dust[..., None])+srgb('#6d6254')*dust[..., None]
    rough[:] += dust*0.6

unwrap(body)
maps = bake_maps(body, 2048)
base, rough, metal = paint_maps(maps, livery)
finish(body, material('formula_body', out, base, rough, metal))

place_wheels([(label, hub, slick_wheel(*size, f'wheel_{label}', out)) for label, hub, size in (('front', FRONT, (0.3, 0.3, 0.19)), ('rear', REAR, (0.42, 0.36, 0.205)))])
steering(out, WHEEL)
save_kart('kart-formula', sys.argv)
