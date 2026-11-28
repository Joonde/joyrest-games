"""Скелеты танцев (src/s9/*_world.npz + *_ext.npz) → JSON для браузера (three.js) по общему контракту.

Оси исходника (sim/ground.py, floor_frame): G в метрах, x — вправо по картинке (вправо для зрителя),
y — вверх от пола (пол = 0, щиколотка стоящей стопы на высоте ANKLE_H = 0,08 м), z — к камере.
Это ровно оси three.js из контракта, поэтому оси НЕ переставляются и не отражаются; только центрирование по x, z.
Порядок 17 точек — Human3.6M (sim/skeleton3d.py): 1–3 правая нога, 4–6 левая, 11–13 левая рука, 14–16 правая;
стороны взяты из COCO-точек модели (5 = левое плечо самого человека) → имена l_/r_ — стороны самого танцора.
ext.npz: hands [танцор][L,R][середина ладони, кончик кисти, ребро ладони][xyz], feet [танцор][L,R][пятка, носок][xyz].

python3 tools/export_motion.py            — все три файла (bailar-short, bailar, scream) + проверки
python3 tools/export_motion.py bailar 20 35 out.json  — любой танец и окно (секунды)"""
import base64, json, os, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src", "s9")
OUT = os.path.join(ROOT, "data")
JOINTS = ["pelvis", "r_hip", "r_knee", "r_ankle", "l_hip", "l_knee", "l_ankle", "spine", "thorax", "neck", "head",
          "l_shoulder", "l_elbow", "l_wrist", "r_shoulder", "r_elbow", "r_wrist"]
BONES = [(0, 1), (1, 2), (2, 3), (0, 4), (4, 5), (5, 6), (0, 7), (7, 8), (8, 9), (9, 10), (8, 11), (11, 12), (12, 13),
         (8, 14), (14, 15), (15, 16)]
MISS = -32768


def b64(a): return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode("ascii")


def i16(x, k):
    """Метры (или единичный вектор) × k → Int16 LE, NaN → -32768."""
    v = np.asarray(x, np.float64) * k
    bad = ~np.isfinite(v)
    v = np.clip(np.round(np.nan_to_num(v)), -32767, 32767).astype("<i2")
    v[bad] = MISS
    return v


def center_of(G, ok):
    """Общий центр группы по x, z: среднее средних положений таза каждого танцора по достоверным кадрам ролика."""
    c = []
    for n in range(G.shape[1]):
        m = ok[:, n] & np.isfinite(G[:, n, 0, 0])
        c.append(G[m, n, 0][:, [0, 2]].mean(0))
    return np.mean(c, 0)


def export(dance, t0=None, t1=None, out=None, log=print):
    w = np.load(os.path.join(SRC, f"{dance}_world.npz"))
    e = np.load(os.path.join(SRC, f"{dance}_ext.npz"))
    fps = float(w["fps"]); G = w["G"].astype(np.float64); ok = w["ok"].astype(bool); C = w["contact"].astype(bool)
    hf, hu = e["head_f"].astype(np.float64), e["head_u"].astype(np.float64)
    hands, feet = e["hands"].astype(np.float64), e["feet"].astype(np.float64)
    assert len(hf) == len(G) and hands.shape[1] == G.shape[1], "ext и world разной длины"
    cx, cz = center_of(G, ok)                      # центр — по всему ролику, и для короткого окна тоже
    shift = np.array([cx, 0.0, cz])
    G = G - shift; hands = hands - shift; feet = feet - shift
    a = 0 if t0 is None else int(round(t0 * fps)); b = len(G) if t1 is None else min(len(G), int(round(t1 * fps)))
    sl = slice(a, b)
    G, ok, C, hf, hu, hands, feet = G[sl], ok[sl], C[sl], hf[sl], hu[sl], hands[sl], feet[sl]
    F, P = G.shape[:2]
    head = np.concatenate([hf, hu], -1)
    doc = {
        "dance": dance, "fps": int(round(fps)), "frames": int(F), "people": int(P), "start": round(a / fps, 4),
        "joints": JOINTS, "units": "m",
        "axes": "three.js: +y вверх, пол = y 0, +z — к зрителю (камере), +x — вправо для зрителя",
        "pos": b64(i16(G, 1000)),
        "ok": b64(ok.astype(np.uint8)),
        "contact": b64(C.astype(np.uint8)),
        "head": b64(i16(head, 10000)),
        "hands": b64(i16(hands, 1000)),
        "feet": b64(i16(feet, 1000)),
        "notes": (
            "Источник: src/s9/%s_world.npz (G) и %s_ext.npz. Оси исходника (sim/ground.py floor_frame) уже совпадают с three.js: "
            "x вправо для зрителя, y вверх от пола (пол горизонтален, y=0), z к камере — перестановок и отражений нет. "
            "Метры получены в ground.py из одной камеры при допущении роста 1,7 м (фокус ~40° по вертикали), глубина z шумнее x и y. "
            "Порядок точек Human3.6M, стороны — самого танцора (из COCO-точек модели): у танцора лицом к камере "
            "l_shoulder − r_shoulder направлен в +x (его левая рука справа для зрителя). "
            "Щиколотка стоящей стопы — на высоте 0,08 м (так задано в ground.py), пятка и носок (feet) при опоре — y=0. "
            "spine — середина pelvis–thorax, head — макушка (точки 7 и 10 достроены конвейером, длины костей постоянны). "
            "hands: [L,R][середина ладони, кончик кисти, ребро ладони]; feet: [L,R][пятка, носок]. "
            "head: head_forward и head_up — единичные векторы ×10000. "
            "Центр: среднее положение таза по достоверным кадрам всего ролика (для группы — среднее по танцорам) сдвинуто в x=0, z=0 "
            "(сдвиг x=%.3f, z=%.3f м); окно start берёт кадры из того же центрированного ролика. "
            "ok=0 — кадр недостоверен (точки могут быть, рисовать бледно или скрыть); -32768 — точки нет."
        ) % (dance, dance, cx, cz),
    }
    out = out or os.path.join(OUT, f"{dance}.json")
    with open(out, "w") as f: json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    log(f"{os.path.basename(out)}: кадров {F}, танцоров {P}, start {doc['start']} с, {os.path.getsize(out) / 1e6:.2f} МБ")
    check(out, log)
    return out


def dec(s, dt, shape):
    a = np.frombuffer(base64.b64decode(s), dt).reshape(shape)
    if dt == "<i2": a = np.where(a == MISS, np.nan, a.astype(np.float64))
    return a


def check(path, log=print):
    """Проверки по самому JSON (декодируем как браузер)."""
    d = json.load(open(path)); F, P = d["frames"], d["people"]
    G = dec(d["pos"], "<i2", (F, P, 17, 3)) / 1000; ok = dec(d["ok"], "u1", (F, P)).astype(bool)
    C = dec(d["contact"], "u1", (F, P, 2)).astype(bool); H = dec(d["head"], "<i2", (F, P, 6)) / 10000
    hands = dec(d["hands"], "<i2", (F, P, 2, 3, 3)) / 1000; feet = dec(d["feet"], "<i2", (F, P, 2, 2, 3)) / 1000
    J = {n: i for i, n in enumerate(d["joints"])}
    res = {}
    worst = 0
    for n in range(P):
        for a, b in BONES:
            L = np.linalg.norm(G[ok[:, n], n, a] - G[ok[:, n], n, b], axis=-1); L = L[np.isfinite(L)]
            if len(L): worst = max(worst, np.percentile(L, 99.5) - np.percentile(L, 0.5))
    res["кости: разброс длины у танцора (99,5−0,5 перцентиль), мм, худшая кость"] = round(worst * 1000, 1)
    for k, (an, nm) in enumerate(((J["l_ankle"], "левая"), (J["r_ankle"], "правая"))):
        m = C[:, :, k] & ok
        y = G[:, :, an, 1][m]; ft = feet[:, :, k, :, 1][m]
        res[f"опора {nm}: кадров; щиколотка y медиана/95%, см"] = [int(m.sum()), round(np.nanmedian(y) * 100, 1), round(np.nanpercentile(y, 95) * 100, 1)]
        res[f"опора {nm}: пятка/носок |y| макс, см"] = round(np.nanmax(np.abs(ft)) * 100, 2)
        res[f"опора {nm}: доля кадров |щиколотка−0,08| <= 3 см"] = round(float(np.mean(np.abs(y - 0.08) <= 0.03)), 4)
    an = G[:, :, [J["l_ankle"], J["r_ankle"]], 1].min(-1)[ok]
    res["самая низкая щиколотка (ok), см"] = round(float(np.nanmin(an)) * 100, 1)
    res["самая низкая точка тела (ok), см"] = round(float(np.nanmin(G[..., 1][ok])) * 100, 1)
    dh = (G[:, :, J["head"], 1] - G[:, :, J["pelvis"], 1])[ok]
    res["голова−таз по y: мин/медиана, м; доля >0"] = [round(float(np.nanmin(dh)), 3), round(float(np.nanmedian(dh)), 3), round(float(np.nanmean(dh > 0)), 4)]
    side = G[:, :, J["l_shoulder"], 0] - G[:, :, J["r_shoulder"], 0]; m = ok & (H[..., 2] > 0.7)
    res["лицом к камере (head_f.z>0,7): кадров; доля l_sh−r_sh в +x; среднее, м"] = [int(m.sum()), round(float(np.mean(side[m] > 0)), 4), round(float(np.nanmean(side[m])), 3)]
    s3 = G[:, :, J["l_shoulder"]] - G[:, :, J["r_shoulder"]] + G[:, :, J["l_hip"]] - G[:, :, J["r_hip"]]
    f = np.cross(s3, G[:, :, J["thorax"]] - G[:, :, J["pelvis"]]); f[..., 1] = 0; f /= np.linalg.norm(f, axis=-1, keepdims=True) + 1e-9
    res["cos(вперёд туловища=(лев−прав)×вверх, head_forward) медиана"] = round(float(np.nanmedian((f * H[..., :3]).sum(-1)[ok])), 3)
    res["head_up y медиана"] = round(float(np.nanmedian(H[..., 4][ok])), 3)
    d1 = np.linalg.norm(hands[:, :, 0, 0] - G[:, :, J["l_wrist"]], axis=-1)[ok]; d2 = np.linalg.norm(feet[:, :, 0, 0] - G[:, :, J["l_ankle"]], axis=-1)[ok]
    res["hands[L][0]−l_wrist, feet[L][пятка]−l_ankle медиана, см"] = [round(float(np.nanmedian(d1)) * 100, 1), round(float(np.nanmedian(d2)) * 100, 1)]
    pc = [np.nanmean(G[ok[:, n], n, 0][:, [0, 2]], 0) for n in range(P)]
    res["таз, среднее x,z по танцорам в этом файле (м)"] = [[round(float(v), 3) for v in p] for p in pc]
    res["ok доля по танцорам"] = [round(float(v), 3) for v in ok.mean(0)]
    for k, v in res.items(): log(f"   {k}: {v}")
    return res


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    if len(sys.argv) > 1:
        a = sys.argv[1:]
        export(a[0], float(a[1]) if len(a) > 1 else None, float(a[2]) if len(a) > 2 else None, a[3] if len(a) > 3 else None)
    else:
        export("bailar", 20, 35, os.path.join(OUT, "bailar-short.json"))
        export("bailar"); export("scream")
