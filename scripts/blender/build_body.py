"""
body.glb 재조립 — 기존 표피·심장은 유지하고, 골격과 신경계를 Z-Anatomy 메시로 교체한다.

  python build_body.py <raw_dir> <out.glb> [bone_tris] [nerve_tris]

raw_dir 에는 Draco 를 풀어 둔 body.glb / skeletal.glb / nervous.glb 가 있어야 한다
(PyPI 판 bpy 에는 Draco 브리지가 없어 압축 glb 를 직접 못 읽는다).

출처: BodyParts3D (DBCLS, CC BY-SA 2.1 JP) → Z-Anatomy (CC BY-SA 4.0).
뇌신경: University of Dundee CAHID (CC BY 4.0).
제외: 라이선스가 명시되지 않은 대뇌 겉질·백질·기저핵(Brainder / White matter),
      비상업 조건의 내이(CC BY-NC-SA), 감각기관, 경막, 밖에서 보이지 않는 속 구조.
      학교 전시용으로 외부 생식기(표피 조각과 그리로 가는 신경 가지)도 뺐다.
"""
import bpy, sys, re, os
import numpy as np
import bmesh
from mathutils.bvhtree import BVHTree
_ = bpy.app.version
from mathutils import Vector

RAW, OUT = sys.argv[1], sys.argv[2]
BONE_TRIS = int(sys.argv[3]) if len(sys.argv) > 3 else 110_000
NERVE_TRIS = int(sys.argv[4]) if len(sys.argv) > 4 else 80_000

bpy.ops.wm.read_factory_settings(use_empty=True)


def imp(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def base(name):
    return re.sub(r"(\.[lr]'?)?(\.\d{3})?$", "", name).strip()


def side(name):
    m = re.search(r"\.([lr])'?(\.\d{3})?$", name)
    return m.group(1) if m else None


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def center(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return sum(pts, Vector()) / 8


# ── 1. 기존 모델: 표피·심장만 남긴다 ─────────────────────────
cur = imp(os.path.join(RAW, 'body.glb'))
keep_prefix = ('SKIN_TORSO', 'SKIN_LIMBS', 'HEART')
kept_cur = []
for o in cur:
    if o.type == 'MESH' and o.name.startswith(keep_prefix):
        kept_cur.append(o)
for o in cur:
    if o not in kept_cur and o.type == 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)
print('kept from current:', [o.name for o in kept_cur])


def remove_genitals(o):
    """학교 전시용: 외부 생식기를 표피에서 들어내고 그 자리를 매끄러운 살로 메운다.
    원 모델에서 생식기는 SKIN_TORSO 안의 따로 떨어진 조각(위치가 같은 정점끼리 이은 연결 성분)이다.
    몸 중앙(|x| < 1cm), 골반 높이, 폭 8cm 미만인 성분을 찾는다. 조각을 지우기만 하면 뿌리 자리가
    어두운 틈으로 남으므로, 뿌리의 테두리 고리만 남기고 속을 지운 뒤 막(膜)으로 메운다 —
    채운 면을 잘게 나누고 테두리를 고정한 채 고르게 펴서 마네킹처럼 밋밋한 곡면을 만든다."""
    import bmesh
    from collections import defaultdict
    bm = bmesh.new(); bm.from_mesh(o.data)
    mw = o.matrix_world
    key = {v: tuple(round(c, 5) for c in (mw @ v.co)) for v in bm.verts}
    parent = {}
    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    for f in bm.faces:
        ks = [find(key[v]) for v in f.verts]
        for k in ks[1:]: parent[find(k)] = find(ks[0])
    comps = defaultdict(list)
    for f in bm.faces: comps[find(key[f.verts[0]])].append(f)
    zs = [(mw @ v.co).z for v in bm.verts]
    zmin, zmax = min(zs), max(zs)
    found = []
    for faces in comps.values():
        pts = [mw @ v.co for f in faces for v in f.verts]
        xs = [p.x for p in pts]; zc = sum(p.z for p in pts) / len(pts); xc = sum(xs) / len(xs)
        if max(xs) - min(xs) < 0.08 and abs(xc) < 0.01 and zmin - 0.01 < zc < zmin + 0.15 * (zmax - zmin) and len(faces) > 200:
            found.append(faces)
    assert len(found) == 1, f'genital component: found {len(found)}'
    faces = found[0]
    region = {v for f in faces for v in f.verts}
    bmesh.ops.remove_doubles(bm, verts=list(region), dist=1e-5)   # 노멀 이음매로 갈라진 정점을 붙인다
    region = {v for v in region if v.is_valid}
    faces = [f for f in bm.faces if all(v in region for v in f.verts)]
    fset = set(faces)
    rim = [e for e in {e for f in faces for e in f.edges} if sum(lf in fset for lf in e.link_faces) == 1]
    rim_verts = {v for e in rim for v in e.verts}
    print(f'  {o.name}: genital faces = {len(faces)}, rim edges = {len(rim)}')

    bmesh.ops.delete(bm, geom=faces, context='FACES_ONLY')
    inner_edges = [e for e in bm.edges if e.is_valid and not e.link_faces and e not in set(rim)]
    bmesh.ops.delete(bm, geom=inner_edges, context='EDGES')
    loose = [v for v in bm.verts if v.is_valid and not v.link_edges]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')

    # 채운 면은 정수 면 레이어로 표시해 둔다 — 나눠도 레이어 값은 새 면으로 이어진다.
    patch = bm.faces.layers.int.new('patch')
    filled = bmesh.ops.holes_fill(bm, edges=rim, sides=0)['faces']
    filled = bmesh.ops.triangulate(bm, faces=filled, quad_method='BEAUTY', ngon_method='BEAUTY')['faces']
    for f in filled: f[patch] = 1
    patch_faces = lambda: [f for f in bm.faces if f[patch] == 1]
    for _ in range(3):  # 잘게 나눈다(막이 곡면을 이루려면 속 정점이 필요하다)
        edges = list({e for f in patch_faces() for e in f.edges})
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=1, use_grid_fill=True)
    filled = patch_faces()
    inner = list({v for f in filled for v in f.verts} - rim_verts)
    for _ in range(400):  # 테두리를 고정하고 고르게 편다 — 최소 곡면에 가까워진다
        bmesh.ops.smooth_vert(bm, verts=inner, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    for f in filled: f.smooth = True
    # 면 방향을 앞(-Y, glTF +Z)으로 맞춘다
    bm.normal_update()
    if sum(f.normal.y for f in filled) > 0: bmesh.ops.reverse_faces(bm, faces=filled)
    bm.faces.layers.int.remove(patch)
    bm.to_mesh(o.data); bm.free()
    print(f'  {o.name}: patch faces = {len(filled)}, inner verts = {len(inner)}')


def _shift_max(a, r):
    """원판 반경 r(셀) 회색 팽창 — 각 셀에서 반경 안 최댓값."""
    out = np.full_like(a, -np.inf)
    H, W = a.shape
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy > r * r: continue
            sh = np.full_like(a, -np.inf)
            ys, yd = (slice(dy, H), slice(0, H - dy)) if dy >= 0 else (slice(0, H + dy), slice(-dy, H))
            xs, xd = (slice(dx, W), slice(0, W - dx)) if dx >= 0 else (slice(0, W + dx), slice(-dx, W))
            sh[yd, xd] = a[ys, xs]
            out = np.maximum(out, sh)
    return out

def _blur(a, n):
    for _ in range(n):
        p = np.pad(a, 1, mode='edge')
        a = (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:] + 4 * a) / 8
    return a

def cover_pelvic_gap(skin_objs, target, x_half=0.12, z0=0.74, z1=0.97, cell=0.002, radius=0.035,
                     pit=0.004, behind=0.0025, hole_x=0.07, hole_z0=0.80):
    """생식기 조각이 가리고 있던 골반 앞 오목한 틈(몸통 표피 아래 끝의 V자 홈)을 덮는다.
    정면에서 2mm 간격으로 광선을 쏘아 살의 높이 지도를 만들고, 닫힘 연산으로 오목을 메운 면을
    부드럽게 다듬어 격자 패치로 붙인다. 패치는 실제 살보다 2.5mm 뒤에 있어 틈에서만 보인다."""
    bm = bmesh.new()
    for o in skin_objs:
        tmp = bmesh.new(); tmp.from_mesh(o.data); tmp.transform(o.matrix_world)
        me = bpy.data.meshes.new('t'); tmp.to_mesh(me); tmp.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    tree = BVHTree.FromBMesh(bm); bm.free()
    xs = np.arange(-x_half, x_half + 1e-9, cell); zs = np.arange(z0, z1 + 1e-9, cell)
    h = np.full((len(zs), len(xs)), np.nan)      # 앞으로 튀어나온 높이 = -y
    for i, z in enumerate(zs):
        for j, x in enumerate(xs):
            hit = tree.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)))
            if hit[0] is not None: h[i, j] = -hit[0].y
    miss = np.isnan(h)
    a = np.where(miss, -1.0, h)
    r = int(round(radius / cell))
    closed = -_shift_max(-_shift_max(a, r), r)   # 닫힘(팽창 후 침식) — 폭이 2r 보다 좁은 오목을 메운다
    hole = (closed - a > pit) & ~miss
    X, Z = np.meshgrid(xs, zs)
    hole &= (np.abs(X) < hole_x) & (Z > hole_z0)
    # 구멍과 이어진 덩어리 중 가운데(x=0) 것만 — 사타구니 주름 같은 다른 오목은 건드리지 않는다
    lab = np.zeros(hole.shape, int); cur = 0
    for (i, j) in zip(*np.nonzero(hole)):
        if lab[i, j]: continue
        cur += 1; st = [(i, j)]
        while st:
            a_, b_ = st.pop()
            if not (0 <= a_ < hole.shape[0] and 0 <= b_ < hole.shape[1]) or not hole[a_, b_] or lab[a_, b_]: continue
            lab[a_, b_] = cur; st += [(a_+1,b_),(a_-1,b_),(a_,b_+1),(a_,b_-1)]
    jc = int(np.argmin(np.abs(xs)))
    keep = set(lab[:, jc][lab[:, jc] > 0].tolist())
    hole = np.isin(lab, list(keep))
    # 다리 사이의 진짜 틈(광선이 몸에 안 맞음)은 메우지 않는다
    print('  cover: hole cells', int(hole.sum()), 'of', hole.size)
    if not hole.any(): return 0
    # 패치 영역: 구멍 + 둘레 6셀(살 뒤로 숨어 들어가는 여유)
    reg = hole.copy()
    for _ in range(4):
        p = np.pad(reg, 1); reg = reg | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    reg &= ~miss
    surf = _blur(np.where(hole, closed, a), 20)   # 구멍은 닫힌 면, 나머지는 실제 살 — 부드럽게
    surf = np.minimum(surf, np.where(hole, surf, a))  # 구멍 밖에서는 실제 살보다 앞으로 나오지 않는다
    y = -(surf - behind)
    bm = bmesh.new(); vid = {}
    for i in range(len(zs)):
        for j in range(len(xs)):
            if reg[i, j]: vid[i, j] = bm.verts.new((xs[j], y[i, j], zs[i]))
    n = 0
    for i in range(len(zs) - 1):
        for j in range(len(xs) - 1):
            q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
            if all(k in vid for k in q):
                f = bm.faces.new([vid[k] for k in q]); f.smooth = True; n += 1
    bm.normal_update()
    if sum(f.normal.y for f in bm.faces) > 0: bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    inv = target.matrix_world.inverted(); bm.transform(inv)
    tb = bmesh.new(); tb.from_mesh(target.data)
    me = bpy.data.meshes.new('p'); bm.to_mesh(me); bm.free(); tb.from_mesh(me); bpy.data.meshes.remove(me)
    tb.to_mesh(target.data); tb.free()
    print('  cover: patch quads', n)
    return n


for o in kept_cur:
    if o.name.startswith('SKIN_TORSO'):
        remove_genitals(o)
skins = [o for o in kept_cur if o.name.startswith(('SKIN_TORSO', 'SKIN_LIMBS'))]
cover_pelvic_gap(skins, next(o for o in skins if o.name.startswith('SKIN_TORSO')))

# ── 2. 골격 ────────────────────────────────────────────────
ARM = re.compile(r'Humerus|Radius|Ulna|Scapula|Clavicle|Capitate|Hamate|Lunate|Scaphoid|Trapezi|Triquetr|Pisiform|metacarpal|of hand|Sesamoid bones of hand', re.I)
LEG = re.compile(r'Femur|Tibia|Fibula|Patella|metatarsal|of foot|Calcaneus|Talus|Cuboid|cuneiform|Navicular', re.I)
PELVIS = re.compile(r'Hip bone|Sacrum|Coccyx|Pubic', re.I)
SPINE = re.compile(r'vertebra|Atlas|Axis|Intervertebral', re.I)
THORAX = re.compile(r'rib|Sternum|sternum|Xiphoid|Costal', re.I)


def bone_group(o):
    n = o.name
    s = side(n)
    if ARM.search(n): return f'BONE_ARM_{(s or "x").upper()}'
    if LEG.search(n): return f'BONE_LEG_{(s or "x").upper()}'
    if PELVIS.search(n): return 'BONE_PELVIS'
    if SPINE.search(n): return 'BONE_SPINE'
    if THORAX.search(n): return 'BONE_THORAX'
    return 'BONE_SKULL'


sk = [o for o in imp(os.path.join(RAW, 'skeletal.glb')) if o.type == 'MESH']

# ── 3. 신경계 ──────────────────────────────────────────────
EXCLUDE = re.compile('|'.join([
    # 대뇌 겉질·백질·기저핵 (Brainder / White matter — 라이선스 미표기)
    r'gyr', r'sulc', r'Lat_Fis', r'pole\b', r'Cuneus', r'Precuneus', r'Insula', r'Temporal plane',
    r'Superior parietal lobule', r'White matter of telencephalon', r'Corpus callosum', r'Fornix',
    r'commissure', r'Septum pellucidum', r'Stria terminalis', r'Hippocamp', r'Amygdal', r'Caudate',
    r'Putamen', r'Globus pallidus', r'Lentiform', r'Septal nuclei', r'^Thalamus',
    # 속 구조(겉에서 보이지 않음)·공간
    r'[Nn]ucle', r'ventricle', r'Aqueduct', r'Central canal', r'Interpeduncular', r'horn of spinal cord',
    r'tract', r'fasciculus', r'Intermedio', r'intermediate substance', r'reticular process', r'Choroid',
    # 막
    r'Falx', r'Tentorium', r'dura',
    # 내이(CC BY-NC-SA)와 감각기관
    r'Tympanic', r'Cochle', r'Vestibul', r'Auditory tube', r'acrimal', r'eyeball', r'Cornea', r'Iris',
    r'Lens', r'Vitreous', r'Retina', r'Sclera', r'Zonular', r'Suspensory ligament',
    # 학교 전시용: 외부 생식기로 가는 가지
    r'Genital branch',
]))
CRANIAL = re.compile(r'\((I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)\)|Chorda tympani|Maxillary|Ophthalmic|mandibular|Mandibular|Buccal|Mental nerve|alveolar|Lingual nerve|mylohyoid|trigeminal|Meningeal', re.I)
ARM_N = re.compile(r'brachial|ulnar|radial|median|axillary|musculocutaneous|antebrachial|pectoral|subscapular|thoracodorsal|scapular|thoracic nerve|Subclavian|interosseous nerve of forearm|palmar', re.I)
LEG_N = re.compile(r'sciatic|tibial|fibular|sural|plantar|femoral|saphenous|obturator|gluteal|piriformis|quadratus|pudendal|genitofemoral|ilio|crural|dorsal cutaneous nerve of foot|infrapatellar|deep fibular|digital branches of (deep|superficial) fibular', re.I)
BRAIN = re.compile(r'Medulla|Pons|Midbrain|peduncle|collicul|Olive|Pyramid|cerebell|vermis|lobule|Flocculus|Culmen|Declive|Lingula|Nodule|Pyramis|Tuber|Uvula|Tonsil|Central lobule|Folium|Hypothal|Mamillary|geniculate|Optic|Habenula', re.I)


def nerve_group(o):
    n = o.name
    s = (side(n) or '')
    c = center(o)
    if BRAIN.search(n) or CRANIAL.search(n):
        return 'NERVE_BRAIN'
    if ARM_N.search(n):
        s = s or ('l' if c.x > 0 else 'r')
        return f'NERVE_ARM_{s.upper()}'
    if LEG_N.search(n):
        s = s or ('l' if c.x > 0 else 'r')
        return f'NERVE_LEG_{s.upper()}'
    return 'NERVE_CORD'


nv_all = [o for o in imp(os.path.join(RAW, 'nervous.glb')) if o.type == 'MESH']
nv, dropped = [], []
for o in nv_all:
    (dropped if EXCLUDE.search(base(o.name)) else nv).append(o)
print('nerve kept', len(nv), 'dropped', len(dropped))
print('KEPT NAMES:', sorted({base(o.name) for o in nv}))
for o in dropped:
    bpy.data.objects.remove(o, do_unlink=True)
# 빈 부모(empty) 정리
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        pass


# ── 4. 줄이기 · 합치기 ───────────────────────────────────────
def prepare(objs):
    """변환 적용, 재질 제거, 부모 해제."""
    for o in objs:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.make_single_user(object=True, obdata=True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in objs:
        o.data.materials.clear()


def decimate(objs, target):
    """삼각형 예산을 '눈에 보이는 크기'에 비례해 나눈다.
    같은 비율로 깎으면 이·이소골·연골 같은 작은 조각이 예산을 먹고 넙다리뼈가 막대가 된다."""
    total = sum(tris(o) for o in objs)
    size = {}
    for o in objs:
        pts = [Vector(c) for c in o.bound_box]
        mn = Vector(map(min, *pts)); mx = Vector(map(max, *pts))
        size[o] = max((mx - mn).length, 1e-4)
    wsum = sum(size.values())
    print(f'  decimate {total} -> ~{target}')
    for o in objs:
        t = tris(o)
        want = max(140, target * size[o] / wsum)
        r = min(1.0, want / max(t, 1))
        if r >= 0.999:
            continue
        m = o.modifiers.new('dec', 'DECIMATE')
        m.ratio = r
        m.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier='dec')
    print(f'  result {sum(tris(o) for o in objs)}')


def join_groups(objs, group_fn):
    groups = {}
    for o in objs:
        groups.setdefault(group_fn(o), []).append(o)
    out = []
    for name, members in sorted(groups.items()):
        bpy.ops.object.select_all(action='DESELECT')
        for o in members:
            o.select_set(True)
        bpy.context.view_layer.objects.active = members[0]
        if len(members) > 1:
            bpy.ops.object.join()
        j = bpy.context.view_layer.objects.active
        j.name = name
        j.data.name = name
        # 미러링된 반쪽 노멀 정리 + 매끈한 음영
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.remove_doubles(threshold=1e-5)
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        bpy.ops.object.shade_smooth()
        out.append(j)
        print(f'  {name}: {len(members)} parts, {tris(j)} tris')
    return out


print('== bones')
prepare(sk)
decimate(sk, BONE_TRIS)
bones = join_groups(sk, bone_group)
print('== nerves')
prepare(nv)
decimate(nv, NERVE_TRIS)
nerves = join_groups(nv, nerve_group)

prepare(kept_cur)
for o in kept_cur:
    o.name = o.name.split('.')[0]

# 남은 빈 오브젝트 제거
for o in list(bpy.data.objects):
    if o.type != 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)
for m in list(bpy.data.materials):
    bpy.data.materials.remove(m)

print('FINAL:', [(o.name, tris(o)) for o in bpy.data.objects])
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_materials='NONE',
    export_normals=True, export_texcoords=False, export_yup=True,
    export_apply=True, use_selection=False
)
print('exported', OUT)
