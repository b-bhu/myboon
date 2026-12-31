"""Rehearse Boon's wake-up, discovery and action on the Seeker rig, then render.

blender -b Boon-Seeker.blend -t 4 -P performance.py -- /path/to/frames
Render individual sequences with --opening, --cards, --feed, --apps or --coffee.
Source frames at 24fps. The compositing pass adds the reading time.
"""
from pathlib import Path
import json
import math
import sys

import bpy
from mathutils import Euler, Quaternion

dest = Path(sys.argv[sys.argv.index('--') + 1])
dest.mkdir(parents=True, exist_ok=True)
scene = bpy.context.scene
rig = bpy.data.objects['BOON | Performance controls']
action = rig.animation_data.action.copy()
action.name = 'Boon | Follow the timestamps'
rig.animation_data.action = action
curves = action.layers[0].strips[0].channelbags[0].fcurves


def replace(curve, keys):
    first, last = keys[0][0], keys[-1][0]
    for key in list(curve.keyframe_points)[::-1]:
        if first <= key.co.x <= last:
            curve.keyframe_points.remove(key, fast=True)
    for frame, value in keys:
        key = curve.keyframe_points.insert(frame, value, options={'FAST'})
        key.interpolation = 'BEZIER'
        key.handle_left_type = key.handle_right_type = 'AUTO_CLAMPED'
    curve.update()


def expression(name, keys):
    replace(curves.find('["' + name + '"]'), keys)


opening = '--opening' in sys.argv
if opening:
    # Reach the original seated pose before the fingers meet the Seeker.
    # Cache the unmodified transforms first: inserting a key changes its
    # neighbours' tangents. Let the head lead the shoulders off the pillow.
    bones = rig.pose.bones
    controls = ('Chest', 'Neck', 'Head')
    rest = {}
    for frame in range(1, 71):
        scene.frame_set(frame)
        rest[frame] = (bones['Spine'].location.copy(),
                       [bones[n].rotation_quaternion.copy() for n in controls])

    def settle(frame, start, end):
        t = min(1, max(0, (frame - start) / (end - start)))
        return 1 - t*t*(3 - 2*t)

    for frame, (position, rotations) in rest.items():
        body = settle(frame, 18, 68)
        lift = settle(frame, 10, 55)
        nod = settle(frame, 55, 69) - settle(frame, 40, 55)
        position.x += .32 * body
        position.y -= .93 * body - .045 * nod
        bones['Spine'].location = position
        bones['Spine'].keyframe_insert('location', frame=frame)
        offsets = [(-15*body, -3*body, 8*body),
                   (2*lift, 0, 6*lift),
                   (5*lift - 2.5*nod, -5*lift, 24*lift - 2*nod)]
        for name, rotation, angles in zip(controls, rotations, offsets):
            bones[name].rotation_quaternion = rotation @ Euler(tuple(map(math.radians, angles))).to_quaternion()
            bones[name].keyframe_insert('rotation_quaternion', frame=frame)

    # The Seeker mesh supplies its own bezel and camera. Use the display
    # texture without the Android system bars or a second phone frame.
    studio = Path(__file__).resolve().parents[4] / 'creative/boon'
    project = json.loads((studio / 'project.json').read_text(encoding='utf-8'))
    website = json.loads((studio / project['productions']['website']).read_text(encoding='utf-8'))
    seeker = project['seeker']
    screen = bpy.data.images[seeker['screenTexture']]
    artwork = studio / seeker['screenKit'][website['openingScreen']]['texture']
    replacement = bpy.data.images.load(str(artwork))
    screen.user_remap(replacement)

# A glance leads the head turn. Positive local X looks left on camera.
# Question the chat, check the price twice, then follow Replay back in time.
glances = [
    (192, -.065, -.162), (195, -.058, -.158), (201, .188, .115),
    (214, .18, .122), (218, .164, .112), (225, -.177, .127),
    (240, -.147, .13), (242, -.116, .084), (249, .169, -.04),
    (259, .162, -.023), (262, .142, -.047), (269, -.176, -.04),
    (284, -.164, -.033), (287, -.156, -.021), (291, .18, .126),
    (295, .173, .113), (299, -.178, .123), (303, -.17, .117),
    (308, .181, .118), (314, .166, .097), (319, .044, -.122),
    (325, .151, .062), (338, .126, .028), (343, .081, -.048),
    (350, .124, .031), (356, .124, .035), (375, .188, .04),
    (384, .187, .04), (391, .156, -.049), (400, .141, -.052),
    (406, .111, -.066), (413, .131, -.068),
    (420, -.022, -.132), (426, -.085, -.158), (435, -.039, -.132),
    (443, .133, .046), (452, .089, -.034), (459, .146, -.048),
    (467, .089, -.051), (480, .112, -.05),
]
for axis, col in [(0, 1), (2, 2)]:
    replace(curves.find('pose.bones["Look"].location', index=axis),
            [(row[0], row[col]) for row in glances])

for side in ['L', 'R']:
    expression('Eye.' + side, [
        (192, .695), (194, .69), (197, .04), (201, .94), (215, .95),
        (225, .88), (233, .99), (246, .93), (255, .77 if side == 'R' else .52),
        (262, .71 if side == 'R' else .45), (270, .85), (281, 1),
        (295, .93), (301, .86), (308, 1), (314, .94), (317, 0),
        (320, .62), (329, .89), (344, .93), (360, .81),
        (372, .8), (380, .98), (391, .93), (405, .86),
        (415, .79), (421, .02), (425, .79), (442, .84), (449, 1), (456, .76),
        (463, .8), (480, .82), (508, .85), (524, .87), (529, .73),
        (535, .97), (542, 1), (547, .91), (552, .81), (563, .89),
    ])
expression('Brow.R', [
    (192, -.05), (205, .18), (220, .29), (235, .98), (246, .73),
    (256, 1), (262, .97), (269, -.19), (281, .94), (302, .78), (312, -.29),
    (325, .24), (345, .66), (365, .39), (380, .89), (405, .38),
    (423, .04), (441, .18), (448, .92), (458, .34), (477, .16)])
expression('Brow.L', [
    (192, .51), (203, .28), (215, .81), (237, .62), (248, .33),
    (257, -.65), (263, -.54), (269, .69), (286, .83), (301, .92), (312, -.31),
    (323, .59), (339, .21), (365, .14), (382, .41), (407, .12),
    (427, .05), (441, .39), (455, .74), (477, .64)])
expression('Smile', [
    (192, 1), (209, .48), (223, .11), (240, -.08), (257, -.34),
    (266, -.42), (278, -.23), (292, -.48), (305, -.72), (314, -.42),
    (331, -.06), (354, -.09), (375, .04), (388, .76), (397, .94), (410, .7), (423, .37),
    (441, .33), (450, .68), (457, 1), (466, 1), (480, .89)])
expression('Yawn', [
    (192, 0), (222, 0), (235, .077), (250, 0), (271, .018),
    (281, .143), (295, .115), (310, 0), (382, 0), (391, .042), (404, 0)])

# A small lift in one brow as Boon recognises Phoenix, then a smile.
expression('Brow.R', [(524, .54), (530, .16), (536, .81), (542, .72),
                      (548, .31), (553, .16), (558, .56)])
expression('Brow.L', [(524, .22), (530, .1), (537, .34), (545, .25),
                      (550, .04), (558, .56)])
expression('Smile', [(527, .48), (532, .25), (541, .86), (546, .89),
                     (552, .57), (560, .69)])

# Secondary motion stays on the head bone. Leave the phone, shoulders,
# wrists and finger contacts in their original, constrained poses.
head = [curves.find('pose.bones["Head"].rotation_quaternion', index=i) for i in range(4)]
poses = []
for frame, pitch, yaw, tilt in [
    (192, 0, 0, 0), (210, -1, 0, .5), (221, -1.4, 0, .8),
    (235, -1, 0, -1), (252, .3, 0, -.4), (262, .8, 1, -5.2),
    (280, -2.3, 0, 3.2), (287, -.3, 0, 1.7), (295, -2, -6, -2),
    (303, -1.5, 6, 1.8), (313, -2, -5, -1.5), (320, 0, 0, 0),
    (354, -.5, 0, .5), (376, -2, -5, -.8), (386, 2, -4, -1),
    (395, -.6, -2, -.7),
    (412, 0, 0, 0), (438, 0, 0, 0), (449, -2.2, 0, -1.4),
    (456, 4.25, 0, 0), (464, -.82, 0, 0), (475, 0, 0, 0),
    (530, 0, 0, 0), (541, -1.1, 0, 0), (547, 2.3, 0, -.5),
    (555, -.6, 0, 0), (564, 0, 0, 0),
]:
    poses.append((frame, Euler(tuple(map(math.radians, (pitch, yaw, tilt)))).to_quaternion()))
for frame in range(192, 565):
    i = next(i for i in range(1, len(poses)) if poses[i][0] >= frame)
    a, p = poses[i - 1]
    b, q = poses[i]
    t = (frame - a) / (b - a)
    pose = Quaternion([c.evaluate(frame) for c in head]).normalized()
    result = pose @ p.slerp(q, t * t * (3 - 2 * t))
    if frame == 192:
        samples = []
    samples.append((frame, result))
for i, curve in enumerate(head):
    replace(curve, [(frame, v[i]) for frame, v in samples])

# Meet the viewer's eyes just above the rising mug, then look back down
# before contact. Keep the original lip, wrist and cup animation intact.
for axis, values in [(0, [.02, .016]), (2, [.024, .019])]:
    curve = curves.find('pose.bones["Look"].location', index=axis)
    replace(curve, [(600, curve.evaluate(600)), (606, values[0]), (615, values[1]),
                    (622, curve.evaluate(622))])
for name, peak in [('Eye.L', .91), ('Eye.R', .91), ('Brow.R', .86), ('Smile', .81)]:
    curve = curves.find('["' + name + '"]')
    replace(curve, [(600, curve.evaluate(600)), (608, peak), (613, peak * .96),
                    (622, curve.evaluate(622))])

# Phoenix sits to the left of Boon's face in landscape and directly
# overhead in portrait. Let the pupils lead the turn, stay on the seal
# through the selection, then follow its arc to the handset.
def app_gaze(portrait):
    if portrait:
        looks = [(499, .154, .04), (508, .131, .149), (517, .123, .157),
                 (521, -.14, .148), (528, -.128, .135), (532, -.043, .122),
                 (535, .011, .238), (541, .011, .238), (548, .011, .237),
                 (551, -.106, .152), (554, -.165, .006), (558, -.061, -.142)]
        offsets = [(499, 0, 0, 0), (513, -6, -11, 1), (517, -6, -11, 1),
                   (525, -7, 1, -2), (530, -7, 1, -2), (538, -19, -13, 1),
                   (544, -21, -15, 1), (548, -19, -15, 1), (554, -2, 1, -2)]
    else:
        looks = [(499, .154, .04), (508, .177, -.047), (517, .17, -.068),
                 (521, -.178, .034), (528, -.16, -.023), (532, .08, -.09),
                 (535, .197, .001), (541, .19, .008), (548, .191, .006),
                 (551, .159, .028), (554, .068, -.055), (558, -.061, -.142)]
        offsets = [(499, 0, 0, 0), (513, 1, -9, 1), (517, 1, -9, 1),
                   (525, -3, 2, -2), (530, -3, 1, -1), (538, -6, -22, 2),
                   (544, -8, -25, 2), (548, -6, -25, 1), (554, 0, -7, -1)]
    for axis, col in [(0, 1), (2, 2)]:
        replace(curves.find('pose.bones["Look"].location', index=axis),
                [(frame[0], frame[col]) for frame in [*looks, (560, -.049, -.121)]])
    # Both versions use the original head animation as their base.
    for i, curve in enumerate(head):
        keys = []
        for frame, pitch, yaw, tilt in [*offsets, (560, 0, 0, 0)]:
            delta = Euler(tuple(map(math.radians, (pitch, yaw, tilt)))).to_quaternion()
            keys.append((frame, (samples[frame - 192][1] @ delta)[i]))
        replace(curve, keys)


def replay_gaze():
    # The headline sits high and to the right in portrait. Track it to
    # the rally on the left. Land back at the shared blink above the feed.
    looks = [(319, .044, -.122), (327, -.081, .16), (338, -.103, .21),
             (348, -.108, .226), (354, -.108, .222), (367, -.015, .222),
             (378, .083, .213), (384, .083, .21), (391, .04, .145),
             (403, .016, .127), (410, .025, .113), (420, -.022, -.132)]
    for axis, col in [(0, 1), (2, 2)]:
        replace(curves.find('pose.bones["Look"].location', index=axis),
                [(row[0], row[col]) for row in looks])
    offsets = [(319, 0, 0, 0), (332, -11, 5, 2), (348, -16, 7, 1),
               (357, -16, 7, 1), (380, -15, -4, -1), (391, -10, -3, 0),
               (406, -9, 0, 0), (420, 0, 0, 0)]
    for i, curve in enumerate(head):
        keys = []
        for frame, pitch, yaw, tilt in offsets:
            delta = Euler(tuple(map(math.radians, (pitch, yaw, tilt)))).to_quaternion()
            keys.append((frame, (samples[frame - 192][1] @ delta)[i]))
        replace(curve, keys)

# Track sideways as the news breaks. The window is a distant camera
# plate, so the handset travels further than Boon's face. Settle before
# the reading hold. The foreground duvet leads on the return.
camera = scene.camera
cam_curves = camera.animation_data.action.layers[0].strips[0].channelbags[0].fcurves
for axis, factor in enumerate((.9, -.43)):
    curve = cam_curves.find('location', index=axis)
    keys = []
    for frame in range(192, 398):
        def smooth(a, b):
            t = max(0, min(1, (frame - a) / (b - a)))
            return t*t*(3-2*t)
        travel = .29*smooth(192, 248) - .45*smooth(248, 319) + .16*smooth(319, 397)
        keys.append((frame, curve.evaluate(frame) + factor*travel))
    replace(curve, keys)

duvet = bpy.data.objects['Duvet • front']
for f, x, y in [(192, 0, 0), (248, -.047, -.008), (319, .036, -.006),
                (365, .019, .012), (397, 0, 0)]:
    duvet.location = (x, y, 0)
    duvet.keyframe_insert('location', frame=f)

scene.render.use_sequencer = False
scene.render.resolution_percentage = 110 if opening else 80
scene.cycles.samples = 8 if opening else 6
scene.render.image_settings.compression = 12
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'OPTIX'
prefs.refresh_devices()
if any(device.type == 'OPTIX' for device in prefs.devices):
    for device in prefs.devices:
        device.use = device.type == 'OPTIX'
    scene.cycles.device = 'GPU'
else:
    scene.cycles.device = 'CPU'

# Render review frames first and resume interrupted passes without duplicates.
# Spend extra frames on reading the sheet, the explanation and picking an app.
# Render the rig at half ticks here so Boon keeps breathing through those beats.
times = []
for frame in range(193, 721):
    times.append(frame)
    if 397 <= frame < 417 or 441 <= frame < 469 or 518 <= frame < 542:
        times.append(frame + .5)
assert len(times) == 600
if '--odd' not in sys.argv:
    (dest / 'times.json').write_text(str(times))
queue = [193, 214, 258, 295, 314, 349, 379, 410, 449, 457, 525, 560, *times]
if opening:
    queue = [1, 23, 37, 50, 64, 100, 120, *range(1, 121)]
elif '--replay' in sys.argv:
    queue = [350, 378, 397, *[f for f in times if 319 < f < 420]]
elif '--coffee' in sys.argv:
    queue = times[661 - 193:]
elif '--cards' in sys.argv:
    queue = [204, 214, 227, 238, 251, 260, 272, 285, 298, 334, 350, *times[:361 - 193]]
elif '--feed' in sys.argv:
    queue = [382, *times[361 - 193:529 - 193]]
elif '--apps' in sys.argv:
    queue = [539, 545, 535, 526, 516, 531, 551, 554, 558, 509, 522, 533, 549, 560, 567,
             *times[529 - 193:661 - 193]]
for portrait in (False, True):
    if ('--portrait' in sys.argv and not portrait) or ('--wide' in sys.argv and portrait):
        continue
    app_gaze(portrait)
    if portrait:
        replay_gaze()
    for frame in dict.fromkeys(queue):
        if portrait and not (319 < frame < 420 or 499 < frame < 560):
            continue
        if '--middle' in sys.argv and frame > 588:
            continue
        name = str(int(frame)).zfill(4) + ('.5' if frame % 1 else '') + '.png'
        path = dest / ('portrait-' + name if portrait else name)
        if '--even' in sys.argv and int(frame) % 2:
            continue
        if '--odd' in sys.argv and not int(frame) % 2:
            continue
        if not path.exists():
            scene.frame_set(int(frame), subframe=frame % 1)
            scene.render.filepath = str(path)
            bpy.ops.render.render(write_still=True)
