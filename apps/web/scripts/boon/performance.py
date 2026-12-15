"""Rehearse the discovery and action beats on the Seeker rig, then render.

blender -b Boon-Seeker.blend -t 4 -P performance.py -- /path/to/frames
Source frames at 24fps. The compositing pass adds the reading time.
"""
from pathlib import Path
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


# A glance leads the head turn. Positive local X looks left on camera.
# Watch the chart and headline, doubt the chat, then read the correction.
glances = [
    (192, -.065, -.162), (200, -.058, -.158), (206, .167, .095),
    (214, .18, .122), (224, .164, .112), (231, -.155, .112),
    (240, -.147, .13), (248, -.116, .084), (254, .145, -.04),
    (265, .162, -.023), (270, .142, -.047), (277, -.158, -.04),
    (285, -.164, -.033), (291, -.119, -.025), (297, -.157, -.052),
    (303, .127, -.038), (309, .162, -.046), (313, .016, -.13),
    (319, -.153, -.062), (326, -.149, -.026), (333, .166, .091),
    (340, .158, .11), (346, -.14, .107), (352, -.163, .114),
    (359, .114, .043), (372, .162, .021), (385, .171, .04),
    (397, .143, .056), (404, .101, .025), (413, .131, -.068),
    (420, -.022, -.132), (426, -.085, -.158), (435, -.039, -.132),
    (443, .133, .046), (452, .089, -.034), (459, .146, -.048),
    (467, .089, -.051), (480, .112, -.05),
]
for axis, col in [(0, 1), (2, 2)]:
    replace(curves.find('pose.bones["Look"].location', index=axis),
            [(row[0], row[col]) for row in glances])

for side in ['L', 'R']:
    expression('Eye.' + side, [
        (192, .695), (199, .69), (202, .02), (206, .84), (215, .95),
        (225, .88), (233, .99), (246, .93), (256, .77), (263, .72),
        (270, .85), (281, 1), (295, .97), (305, .99), (311, 0),
        (313, 0), (318, .81), (329, .89), (344, .93), (360, .87),
        (372, .73), (375, .03), (379, .81), (391, .92), (405, .86),
        (415, .79), (421, .02), (425, .79), (442, .92), (454, .86),
        (463, .8), (480, .82), (525, .87), (538, .72), (546, .69),
        (551, .86), (563, .89),
    ])
expression('Brow.R', [
    (192, -.05), (205, .18), (220, .29), (235, .98), (246, .73),
    (258, .34), (268, -.19), (281, .94), (302, .78), (312, -.29),
    (325, .24), (345, .66), (365, .39), (382, .16), (405, .63),
    (423, .04), (441, .31), (452, .58), (477, .16)])
expression('Brow.L', [
    (192, .51), (203, .28), (215, .81), (237, .62), (248, .33),
    (261, .92), (269, .69), (286, .83), (301, .92), (312, -.31),
    (323, .59), (339, .21), (365, .14), (382, .41), (407, .12),
    (427, .05), (441, .39), (455, .74), (477, .64)])
expression('Smile', [
    (192, 1), (209, .48), (223, .11), (240, -.08), (257, -.34),
    (266, -.42), (278, -.23), (292, -.35), (305, -.51), (314, -.22),
    (331, -.06), (354, .03), (375, .19), (397, .29), (423, .37),
    (438, .52), (453, .97), (466, 1), (480, .89)])
expression('Yawn', [
    (192, 0), (222, 0), (235, .077), (250, 0), (271, .018),
    (281, .143), (295, .115), (310, 0), (382, 0), (391, .042), (404, 0)])

# Secondary motion stays on the head bone. Leave the phone, shoulders,
# wrists and finger contacts in their original, constrained poses.
head = [curves.find('pose.bones["Head"].rotation_quaternion', index=i) for i in range(4)]
poses = []
for frame, pitch, yaw, tilt in [
    (192, 0, 0, 0), (210, -1, 0, .5), (221, -1.4, 0, .8),
    (235, -1, 0, -1), (252, .3, 0, -.4), (265, .6, 1, -3.1),
    (280, -1.7, 0, 1.9), (295, -1.5, 0, .4), (309, 1, 0, -1),
    (320, 0, 0, 0), (375, .6, 0, .5), (395, -.6, 0, -.7),
    (412, 0, 0, 0), (438, 0, 0, 0), (449, -1.3, 0, -.7),
    (456, 2.65, 0, 0), (464, -.82, 0, 0), (475, 0, 0, 0),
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

scene.render.use_sequencer = False
scene.render.resolution_percentage = 80
scene.cycles.samples = 6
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
for frame in dict.fromkeys([193, 205, 214, 299, 319, 349, 358, 366, 379, 390, 410, 423, 431, 439, 463, 477, 483, 490, 496, 503, 512, 525, 545, 584, 607, 636, 684, 720, *times]):
    path = dest / (str(int(frame)).zfill(4) + ('.5' if frame % 1 else '') + '.png')
    if '--even' in sys.argv and int(frame) % 2:
        continue
    if '--odd' in sys.argv and not int(frame) % 2:
        continue
    if not path.exists():
        scene.frame_set(int(frame), subframe=frame % 1)
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
