#!/usr/bin/env python3
"""
Local Importer & Cloudflare R2 Synchronizer for Colab Japanese SBV2 Bundle
==========================================================================
Unpacks `polyglot_japanese_sbv2_bundle.zip` produced by
`scripts/colab_style_bert_vits2_japanese.py` and:
1. Installs all 206 story MP3s into `public/audio/japanese/`
2. Installs all 19 play scene MP3s into `public/audio/plays/`
3. Synchronizes updated story chunk timestamps in lockstep across:
   - `src/data/japanese_details.json`
   - `public/stories/japanese/*.json`
   - `data/japanese_stories/stories.json`
   - `/home/kami/Desktop/codebase/language/japanese/stories.json`
4. Synchronizes updated play JSONs and `plays_catalog.json` in lockstep across:
   - `src/data/plays/*.json`
   - `public/plays/*.json`
5. Updates `src/data/audio_sizes.json` with exact byte sizes
6. Runs automated timestamp monotonicity & play integrity audits
7. Uploads all regenerated Japanese story & play MP3s to Cloudflare R2
"""

import os
import sys
import json
import shutil
import zipfile
import tempfile
import argparse
import subprocess
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PYTHON_BIN = "/home/kami/Desktop/codebase/main/bin/python3"

JAPANESE_DETAILS_JSON = BASE_DIR / "src" / "data" / "japanese_details.json"
PUB_JP_STORIES_DIR = BASE_DIR / "public" / "stories" / "japanese"
LOCAL_JP_STORIES_JSON = BASE_DIR / "data" / "japanese_stories" / "stories.json"
DESKTOP_JP_STORIES_JSON = Path("/home/kami/Desktop/codebase/language/japanese/stories.json")

SRC_PLAYS_DIR = BASE_DIR / "src" / "data" / "plays"
PUB_PLAYS_DIR = BASE_DIR / "public" / "plays"

PUB_JP_AUDIO_DIR = BASE_DIR / "public" / "audio" / "japanese"
PUB_PLAYS_AUDIO_DIR = BASE_DIR / "public" / "audio" / "plays"
AUDIO_SIZES_JSON = BASE_DIR / "src" / "data" / "audio_sizes.json"


def import_bundle(zip_path: Path, skip_r2: bool = False):
    if not zip_path.exists():
        raise FileNotFoundError(f"ZIP bundle not found: {zip_path}")

    print(f"=== Importing Colab Japanese SBV2 Bundle: {zip_path} ===")
    with tempfile.TemporaryDirectory(prefix="sbv2_import_") as tmp_dir:
        stage = Path(tmp_dir)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(stage)

        # 1. Install Japanese story MP3s
        staged_jp_audio = stage / "audio" / "japanese"
        PUB_JP_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
        jp_mp3_count = 0
        if staged_jp_audio.exists():
            for mp3 in sorted(staged_jp_audio.glob("*.mp3")):
                shutil.copy2(mp3, PUB_JP_AUDIO_DIR / mp3.name)
                jp_mp3_count += 1
        print(f"[+] Installed {jp_mp3_count} Japanese story MP3s -> {PUB_JP_AUDIO_DIR}")

        # 2. Install Japanese play scene MP3s
        staged_play_audio = stage / "audio" / "plays"
        PUB_PLAYS_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
        play_mp3_count = 0
        if staged_play_audio.exists():
            for mp3 in sorted(staged_play_audio.glob("*.mp3")):
                shutil.copy2(mp3, PUB_PLAYS_AUDIO_DIR / mp3.name)
                play_mp3_count += 1
        print(f"[+] Installed {play_mp3_count} Japanese play scene MP3s -> {PUB_PLAYS_AUDIO_DIR}")

        # 3. Synchronize Story JSONs in Lockstep
        with open(JAPANESE_DETAILS_JSON, "r", encoding="utf-8") as f:
            jp_details = json.load(f)

        staged_stories_dir = stage / "stories" / "japanese"
        updated_stories = 0
        if staged_stories_dir.exists():
            for sfile in sorted(staged_stories_dir.glob("*.json")):
                sid = sfile.stem
                bundle_story = json.loads(sfile.read_text(encoding="utf-8"))
                chunks = bundle_story.get("chunks", [])
                if sid in jp_details and chunks:
                    st = jp_details[sid]
                    st["chunks"] = chunks
                    st["total_chunks"] = bundle_story.get("total_chunks", len(chunks))
                    st["audio_duration"] = bundle_story.get("audio_duration", 0)
                    st["has_chunk_audio"] = True
                    if bundle_story.get("audio_url"):
                        st["audio_url"] = bundle_story["audio_url"]

                    pub_story_file = PUB_JP_STORIES_DIR / f"{sid}.json"
                    pub_story_file.parent.mkdir(parents=True, exist_ok=True)
                    pub_story_file.write_text(
                        json.dumps(st, ensure_ascii=False, indent=2),
                        encoding="utf-8",
                    )
                    updated_stories += 1

        JAPANESE_DETAILS_JSON.write_text(
            json.dumps(jp_details, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"[+] Synchronized {updated_stories} stories in {JAPANESE_DETAILS_JSON} and {PUB_JP_STORIES_DIR}")

        # Sync list-based stories.json files if present
        for list_json_path in [LOCAL_JP_STORIES_JSON, DESKTOP_JP_STORIES_JSON]:
            if list_json_path.exists():
                try:
                    stories_list = json.loads(list_json_path.read_text(encoding="utf-8"))
                    if isinstance(stories_list, list):
                        for item in stories_list:
                            sid_str = str(item.get("id"))
                            if sid_str in jp_details:
                                item["chunks"] = jp_details[sid_str].get("chunks", [])
                                item["total_chunks"] = jp_details[sid_str].get("total_chunks", 0)
                                item["audio_duration"] = jp_details[sid_str].get("audio_duration", 0)
                                item["has_chunk_audio"] = True
                        list_json_path.write_text(
                            json.dumps(stories_list, ensure_ascii=False, indent=2),
                            encoding="utf-8",
                        )
                        print(f"[+] Synchronized {list_json_path}")
                except Exception as e:
                    print(f"[!] Warning updating {list_json_path}: {e}")

        # 4. Synchronize Play JSONs & Catalog in Lockstep
        staged_plays_dir = stage / "plays"
        updated_plays = 0
        if staged_plays_dir.exists():
            SRC_PLAYS_DIR.mkdir(parents=True, exist_ok=True)
            PUB_PLAYS_DIR.mkdir(parents=True, exist_ok=True)
            for pfile in sorted(staged_plays_dir.glob("*.json")):
                shutil.copy2(pfile, SRC_PLAYS_DIR / pfile.name)
                shutil.copy2(pfile, PUB_PLAYS_DIR / pfile.name)
                updated_plays += 1
        print(f"[+] Synchronized {updated_plays} play files across {SRC_PLAYS_DIR} and {PUB_PLAYS_DIR}")

        # 5. Update src/data/audio_sizes.json from actual disk MP3 sizes
        audio_sizes = {}
        if AUDIO_SIZES_JSON.exists():
            audio_sizes = json.loads(AUDIO_SIZES_JSON.read_text(encoding="utf-8"))

        audio_sizes.setdefault("japanese", {})
        for mp3 in sorted(PUB_JP_AUDIO_DIR.glob("*.mp3")):
            audio_sizes["japanese"][mp3.name] = mp3.stat().st_size

        audio_sizes.setdefault("plays", {})
        for mp3 in sorted(PUB_PLAYS_AUDIO_DIR.glob("*.mp3")):
            audio_sizes["plays"][mp3.name] = mp3.stat().st_size

        AUDIO_SIZES_JSON.write_text(
            json.dumps(audio_sizes, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"[+] Updated {AUDIO_SIZES_JSON}")

    # 6. Run Verification Audits
    py_exe = PYTHON_BIN if os.path.exists(PYTHON_BIN) else sys.executable
    print("\n=== Running Automated Timestamp & Play Integrity Audits ===")
    subprocess.run(
        [py_exe, str(BASE_DIR / "scripts" / "batch_retranslate_story_chunks.py"), "--verify-only"],
        check=True,
    )
    subprocess.run(
        [py_exe, str(BASE_DIR / "scripts" / "audit_all_plays_integrity.py")],
        check=True,
    )

    # 7. Upload to Cloudflare R2
    if not skip_r2:
        print("\n=== Uploading Regenerated Japanese Audio to Cloudflare R2 ===")
        subprocess.run(["node", str(BASE_DIR / "scripts" / "upload-to-r2.mjs"), "japanese"], check=True)
        subprocess.run(["node", str(BASE_DIR / "scripts" / "upload-to-r2.mjs"), "plays"], check=True)

    print("\n🎉 All Japanese story and play audio imported, synchronized in lockstep, verified, and uploaded to R2!")


def main():
    parser = argparse.ArgumentParser(description="Import Colab Japanese SBV2 ZIP Bundle and upload to R2")
    parser.add_argument(
        "zip_path",
        nargs="?",
        default="polyglot_japanese_sbv2_bundle.zip",
        help="Path to downloaded polyglot_japanese_sbv2_bundle.zip",
    )
    parser.add_argument(
        "--skip-r2",
        action="store_true",
        help="Skip Cloudflare R2 upload step",
    )
    args = parser.parse_args()
    import_bundle(Path(args.zip_path), skip_r2=args.skip_r2)


if __name__ == "__main__":
    main()
