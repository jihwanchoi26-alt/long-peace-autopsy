"""
body.glb 재조립 — 기존 표피·심장은 유지하고, 골격과 신경계를 Z-Anatomy 메시로 교체한다.

  python build_body.py <raw_dir> <out.glb> [bone_tris] [nerve_tris]

raw_dir 에는 Draco 를 풀어 둔 body.glb / skeletal.glb / nervous.glb 가 있어야 한다
(PyPI 판 bpy 에는 Draco 브리지가 없어 압축 glb 를 직접 못 읽는다).

출처: BodyParts3D (DBCLS, CC BY-SA 2.1 JP) → Z-Anatomy (CC BY-SA 4.0).
뇌신경: University of Dundee CAHID (CC BY 4.0).
제외: 라이선스가 명시되지 않은 대뇌 겉질·백질·기저핵(Brainder / White matter),
      비상업 조건의 내이(CC BY-NC-SA), 감각기관, 경막, 밖에서 보이지 않는 속 구조.
"""
import bpy, sys, re, os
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
