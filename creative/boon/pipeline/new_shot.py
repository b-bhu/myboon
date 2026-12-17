"""Make a new performance with a different Seeker screen. Run on the master in background mode.

blender -b library/motion/Boon-Seeker.blend --python-exit-code 1 -P pipeline/new_shot.py -- screen.png out/shot.blend
"""
import json
import sys
from pathlib import Path

import bpy


def main():
    studio = Path(__file__).resolve().parents[1]
    project = json.loads((studio / "project.json").read_text(encoding="utf-8"))
    if not bpy.app.background or "--" not in sys.argv:
        raise ValueError("Run Blender in background mode with -- <portrait image> <new .blend>")
    source, target = (Path(arg).resolve() for arg in sys.argv[sys.argv.index("--") + 1:])
    if target.suffix.lower() != ".blend" or target.exists():
        raise ValueError("Choose a new .blend path. Existing shots are protected.")
    if not source.is_file() or source.suffix.lower() not in (".png", ".webp", ".jpg", ".jpeg"):
        raise ValueError("Supply a PNG, WebP or JPEG screen capture.")

    slot = project["seeker"]
    material = bpy.data.materials[slot["screenMaterial"]]
    original = bpy.data.images[slot["screenTexture"]]
    if not any(getattr(node, "image", None) == original for node in material.node_tree.nodes):
        raise ValueError("The Seeker screen material has changed.")
    replacement = bpy.data.images.load(str(source), check_existing=False)
    width, height = replacement.size
    if width <= 0 or height <= width:
        raise ValueError("Use a readable portrait screen capture.")
    replacement.pack()
    original.user_remap(replacement)
    bpy.data.images.remove(original)
    replacement.name = slot["screenTexture"]
    replacement.filepath_raw = "//" + source.name
    target.parent.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(target), compress=True, copy=True)


main()
