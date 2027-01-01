"""포뮬러 카트들이 함께 쓰는 바퀴와 핸들."""
from kit import *


def spokes_ten(h, rim):
    parts = []
    for i in range(10):
        a = i/10*2*np.pi
        for d in (-0.085, 0.085):
            p = lambda r, x, t: (x, r*np.cos(t), r*np.sin(t))
            parts.append(tube([p(rim*0.2, h*0.42, a+d*1.6), p(rim*0.6, h*0.5, a+d), p(rim*0.93, h*0.74, a+d*1.2)], rim*0.042, RIM, 8, 5))
    return parts


def slick_wheel(width, tyre, rim, name, out, spokes=spokes_ten, ring='#e9c21f', rim_colour=None, lip='#c9ced5'):
    """슬릭 타이어와 휠. 왼쪽 기준이다. `ring`은 타이어 옆면의 줄 색, `rim_colour`는 휠 색."""
    h = width/2
    parts = [lathe([(-h*0.72, rim*0.98), (-h*0.93, rim*1.04), (-h, rim*1.25), (-h*0.96, tyre*0.9), (-h*0.84, tyre*0.975), (-h*0.66, tyre), (h*0.66, tyre), (h*0.84, tyre*0.975), (h*0.96, tyre*0.9), (h, rim*1.25), (h*0.93, rim*1.04), (h*0.72, rim*0.98)], TYRE, 64),
             lathe([(-h*0.78, rim*0.9), (-h*0.8, rim*1.02), (-h*0.7, rim*1.02), (h*0.7, rim*1.0), (h*0.86, rim*1.03), (h*0.88, rim*0.97), (h*0.78, rim*0.9), (h*0.3, rim*0.86), (-h*0.6, rim*0.84)], RIM, 64),
             lathe([(h*0.2, 0.001), (h*0.2, rim*0.3), (h*0.52, rim*0.27), (h*0.6, rim*0.16), (h*0.72, rim*0.14), (h*0.74, 0.001)], METAL, 32),
             lathe([(-h*0.1, rim*0.2), (-h*0.1, rim*0.74), (0.0, rim*0.74), (0.0, rim*0.2)], METAL, 48)]
    parts += spokes(h, rim)
    ob = join(parts, name)
    def marks(maps, base, rough, metal):
        q, mid = maps['position'], maps['id']
        r = np.hypot(q[..., 1], q[..., 2]); angle = np.arctan2(q[..., 2], q[..., 1])
        side = np.abs(maps['normal'][..., 0]) > 0.55
        stripe = (1-smooth(0.008, 0.01, np.abs(r-(tyre*0.52+rim*0.56))))*side*(mid == TYRE)*(np.abs(np.sin(angle)) > 0.42)
        base[:] = base*(1-stripe[..., None])+srgb(ring)*stripe[..., None]
        worn = (mid == TYRE)*(~side)*noise(q, 24, 5)*0.5
        base[:] = base*(1-worn[..., None])+srgb('#33322f')*worn[..., None]
        if rim_colour:
            base[mid == RIM] = srgb(rim_colour)
        edge = smooth(rim*0.965, rim*0.985, r)*(mid == RIM)*(q[..., 0] > 0)
        base[:] = base*(1-edge[..., None])+srgb(lip)*edge[..., None]
    unwrap(ob)
    maps = bake_maps(ob, 1024, 32, 0.15)
    finish(ob, material(name, out, *paint_maps(maps, marks)))
    return ob


def steering(out, at, tilt=0.5):
    """위가 열린 경주용 핸들. 운전자 쪽으로 기울어 있다."""
    grip = mirror(lambda s: tube([(s*0.1, 0.1, 0), (s*0.19, 0.085, 0), (s*0.215, 0.02, 0), (s*0.2, -0.06, 0), (s*0.12, -0.095, 0)], 0.022, BLACK, 12))
    plate_ = box((0, 0, 0.005), (0.26, 0.15, 0.03), CARBON, 0.02)
    screen = box((0, 0.025, -0.013), (0.11, 0.055, 0.008), DARK, 0.004, 1)
    knobs = [box((x, y, -0.014), (0.018, 0.018, 0.012), m, 0.005, 2) for x, y, m in ((-0.09, 0.04, GLOW), (0.09, 0.04, WHITE), (-0.09, -0.01, WHITE), (0.09, -0.01, GLOW), (-0.045, -0.045, CHROME), (0.045, -0.045, CHROME), (0, -0.045, PAINT))]
    wheel = join([grip, plate_, screen, knobs], 'steering_wheel')
    def panel(maps, base, rough, metal):
        q = maps['position']
        lit = (maps['id'] == DARK)*(maps['normal'][..., 2] < -0.8)*(np.abs(q[..., 0]) < 0.045)*(np.abs(q[..., 1]-0.025) < 0.018)
        base[lit] = srgb('#5fd8ff')*0.8
    unwrap(wheel)
    finish(wheel, material('steering', out, *paint_maps(bake_maps(wheel, 512, 32, 0.1), panel)))
    wheel.rotation_euler = (tilt, 0, 0)
    wheel.location = to_blender(np.array([at]))[0]
