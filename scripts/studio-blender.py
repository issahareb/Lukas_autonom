# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Convert a local Lukas Studio project and its neighbouring media into editable Blender 4.3 strips."""
from pathlib import Path
import json
import math
import sys

import bpy


def check(ok, message):
    if not ok:
        raise ValueError(message)


def project(path):
    check(path.stat().st_size <= 500000, "Project too large")
    data = json.loads(path.read_text(encoding="utf-8"))
    check(data["version"] == 1 and 0 < len(data["clips"]) <= 80, "Unknown or empty project")
    size = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080)}[data["format"]]
    result = []
    total = 0
    for clip in data["clips"]:
        name, _, count = clip["source"].rpartition("#")
        check(name and not any(x in name for x in "/\\:\0"), "Local filenames only")
        media = path.parent / name
        check(media.suffix.lower() in {".mp4", ".mov", ".webm", ".m4v"}, "Unsupported media")
        check(not media.is_symlink() and media.is_file() and media.resolve().parent == path.parent,
              "Put the original videos beside the project")
        check(0 < media.stat().st_size == int(count) <= 256 * 1024**2, "Original file differs")
        start, end = clip["start"], clip["end"]
        check(0 <= start < end and math.isfinite(end) and .199 <= end - start <= 180.001,
              "Invalid in/out points")
        total += end - start
        check(total <= 180.001 and 1 <= clip["zoom"] <= 1.6, "Invalid timeline")
        check(isinstance(clip["title"], str) and len(clip["title"]) <= 90, "Invalid title")
        check(isinstance(clip["muted"], bool), "Invalid audio setting")
        result.append((clip, str(media), round(start * 30), round((end - start) * 30)))
    return size, result


def import_cut(source, destination):
    check(bpy.app.background and bpy.data.filepath == "", "Start with a fresh background session")
    check(destination.suffix == ".blend" and not destination.exists() and not destination.is_symlink(),
          "Use a new .blend filename")
    size, clips = project(source.resolve(strict=True))
    scene = bpy.context.scene
    scene.name = "Lukas Studio"
    scene.render.fps = 30
    scene.render.fps_base = 1
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Standard"
    strips = scene.sequence_editor_create().sequences
    at = 1
    for i, (clip, filename, offset, length) in enumerate(clips, 1):
        end = at + length
        strip = strips.new_movie(f"Clip {i}", filename, 2, at - offset, fit_method="FILL")
        check(abs(strip.fps - 30) < .001, "Use constant 30 fps sources for Blender")
        check(offset + length <= strip.frame_duration, "Source is shorter than this clip")
        strip.frame_final_start, strip.frame_final_end = at, end
        for axis in ("scale_x", "scale_y"):
            strip.transform.keyframe_insert(data_path=axis, frame=at)
            setattr(strip.transform, axis, getattr(strip.transform, axis) * clip["zoom"])
            strip.transform.keyframe_insert(data_path=axis, frame=end - 1)
        if clip["fade"]:
            strip.blend_type = "ALPHA_OVER"
            span = min(7, (length - 1) // 2)
            for frame, value in [(at, 0), (at + span, 1), (end - span - 1, 1), (end - 1, 0)]:
                strip.blend_alpha = value
                strip.keyframe_insert(data_path="blend_alpha", frame=frame)
        if not clip["muted"]:
            try:
                sound = strips.new_sound(f"Audio {i}", filename, 1, at - offset)
            except RuntimeError as err:
                print(f"No readable sound for clip {i}: {err}")
            else:
                sound.frame_final_start, sound.frame_final_end = at, end
        if clip["title"]:
            title = strips.new_effect(f"Title {i}", "TEXT", 3, at, frame_end=end)
            title.text = clip["title"]
            title.font_size = 60
            title.use_shadow = True
            title.location = (.5, .15)
            title.keyframe_insert(data_path="location", frame=at)
            title.location = (.5, .22)
            title.keyframe_insert(data_path="location", frame=min(at+14, end-1))
        at = end
    scene.frame_start, scene.frame_end = 1, at - 1
    scene.frame_set(1)
    bpy.ops.wm.save_as_mainfile(filepath=str(destination.absolute()), relative_remap=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    check(len(args) == 2, "Expected project.json and a new output.blend")
    import_cut(Path(args[0]), Path(args[1]))
