"""Check a Boon Studio checkout. Pass --archive PATH to also verify private media."""
import argparse
import hashlib
import json
from pathlib import Path

STUDIO = Path(__file__).resolve().parents[1]


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def verify(path, expected):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != expected:
        raise ValueError(f"Checksum mismatch for {path}")


def check_studio(project, productions):
    character = project["character"]
    brand = project["brand"]
    web = productions["website"]
    film = productions["long-tail"]
    cover = productions["social/x"]["xCover"]
    files = [
        project["master"], project["seeker"]["screenSource"], project["environment"]["backdrop"],
        character["model"], character["rig"], character["turntable"], *character["turnarounds"],
        *character["illustrations"], *character["artDirection"],
        brand["logo"], brand["colors"], brand["license"], *brand["fonts"],
        web["render"], web["composite"], web["encode"], web["timing"],
        film["opening"], film["closing"], film["script"], film["captions"], "pipeline/new_shot.py",
    ]
    kit = project["seeker"]["screenKit"]
    if web["openingScreen"] not in kit:
        raise ValueError("Website opening screen missing from Seeker kit")
    for screen in kit.values():
        files.extend(screen[variant] for variant in ("flat", "phone", "texture"))
    outputs = set()
    for study in project["originalStudies"]:
        files.append(study["source"])
        if "input" in study and study["input"] not in outputs:
            files.append(study["input"])
        outputs.add(study["output"])
    for template in {p["template"] for p in productions.values() if "template" in p}:
        for name in ("package.json", "prep.cjs", "cut.cjs", "score.cjs", "edit.txt"):
            files.append(Path(template) / name)
    for view in web["views"]:
        for clip in [*web["openings"], *range(1, 6)]:
            files.append(Path(web["clips"]) / f"{view}-{clip}.mp4")
        for still in web["openings"]:
            files.append(Path(web["clips"]) / f"{view}-{still}.webp")
    for name in files:
        if not (STUDIO / name).is_file():
            raise FileNotFoundError(name)
    verify(STUDIO / cover["file"], cover["sha256"])
    verify(STUDIO / web["overlayMaster"], web["overlaySha256"])
    print(f"Studio OK: {len(productions)} productions, approved cover and website artwork verified.")


def check_archive(root, project, productions):
    for entry in [project, *productions.values()]:
        for name in entry.get("local", {}).values():
            if not (root / name).exists():
                raise FileNotFoundError(root / name)
    files = read(root / project["local"]["inventory"])["files"]
    for item in files:
        path = (root / item["path"]).resolve()
        path.relative_to(root)
        verify(path, item["sha256"])
    print(f"Archive OK: {len(files)} files verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Local folder containing inventory.json")
    args = parser.parse_args()
    project = read(STUDIO / "project.json")
    productions = {key: read(STUDIO / path) for key, path in project["productions"].items()}
    check_studio(project, productions)
    if args.archive:
        check_archive(args.archive.resolve(), project, productions)


if __name__ == "__main__":
    main()
