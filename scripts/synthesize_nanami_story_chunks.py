#!/usr/bin/env python3
"""
synthesize_nanami_story_chunks.py
==================================
Synthesise all 206 Japanese stories via edge-tts `ja-JP-NanamiNeural`,
using the SentenceBoundary streaming approach to obtain per-chunk
timestamps (start / end / duration in seconds).

Each story is a single TTS call with all chunk-texts joined by "\n".
SentenceBoundary events map 1-to-1 to chunks when segmentation is correct.
Mismatches are logged and the story is skipped for timestamp update.

Concurrency: SEM_LIMIT = 2  (safe from DNS failures at higher concurrency)
Retries:     3 attempts with 5 s exponential backoff per story

Outputs:
  - public/audio/japanese/<sid>_<slug>.mp3   (whole-story MP3, overwritten)
  - src/data/japanese_details.json           (start/end/duration updated)
  - public/stories/japanese/<sid>.json       (per-story public copy)
  - src/data/audio_sizes.json                (japanese section updated)

Usage:
  source /home/kami/Desktop/codebase/main/bin/activate
  python3 scripts/synthesize_nanami_story_chunks.py [--resume] [--sid SID ...]

Options:
  --resume        Skip stories whose MP3 already exists and was modified
                  after this script's start time (useful for interrupted runs).
  --sid SID ...   Only process the listed story IDs (space-separated).
  --dry-run       Print what would be done without making API calls.
"""

import asyncio
import json
import os
import socket
import sys
import time
import argparse
import logging
from pathlib import Path
from copy import deepcopy

import aiohttp
import edge_tts

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
PROJECT_ROOT   = Path(__file__).resolve().parent.parent
DATA_DIR       = PROJECT_ROOT / "src" / "data"
PUBLIC_JP_STORY = PROJECT_ROOT / "public" / "stories" / "japanese"
# Audio is stored at the real path; the symlink public/audio/japanese/ points here.
AUDIO_REAL_DIR = Path("/home/kami/Desktop/codebase/language/japanese/audio")
AUDIO_SIZES_JSON = DATA_DIR / "audio_sizes.json"
DETAILS_JSON   = DATA_DIR / "japanese_details.json"

VOICE          = "ja-JP-NanamiNeural"
RATE           = "-4%"
SEM_LIMIT      = 2      # max concurrent stories
MAX_RETRIES    = 3
RETRY_BASE_S   = 5.0    # seconds (doubles each retry)

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("nanami_synth")

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def load_json(path: Path) -> dict:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_json(path: Path, data, indent: int = 2):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=indent)


# ---------------------------------------------------------------------------
# Core synthesis
# ---------------------------------------------------------------------------

async def synthesise_story(sid: str, story: dict, dry_run: bool = False) -> dict | None:
    """
    Call edge-tts for a single story and return updated story dict on success,
    or None on failure after all retries.

    Returns a dict with keys:
        story      – updated story dict (chunks have start/end/duration)
        mp3_bytes  – raw MP3 bytes
        mp3_name   – filename  e.g. "23410_a-happy-day.mp3"
        boundary_count – how many SentenceBoundary events we received
        chunk_count    – len(story["chunks"])
    """
    slug = story["slug"]
    mp3_name = f"{sid}_{slug}.mp3"
    chunks = story["chunks"]
    n_chunks = len(chunks)

    joined_text = "\n".join(c["text"] for c in chunks)

    if dry_run:
        log.info("[DRY-RUN] Would synthesise %s (%d chunks)", mp3_name, n_chunks)
        return None

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            connector = aiohttp.TCPConnector(
                family=socket.AF_INET,   # force IPv4 — avoids IPv6 happy-eyeballs issues
                limit=1,
            )
            comm = edge_tts.Communicate(
                joined_text,
                VOICE,
                rate=RATE,
                connector=connector,
            )

            audio_bytes = bytearray()
            boundaries: list[dict] = []

            async for msg in comm.stream():
                mtype = msg.get("type")
                if mtype == "audio":
                    audio_bytes.extend(msg["data"])
                elif mtype == "SentenceBoundary":
                    boundaries.append(msg)

            await connector.close()

            if not audio_bytes:
                raise ValueError(f"Empty audio stream for story {sid}")

            # Map boundaries to chunks
            updated_chunks = deepcopy(chunks)
            boundary_count = len(boundaries)

            if boundary_count == n_chunks:
                for chunk, bound in zip(updated_chunks, boundaries):
                    offset_ticks = bound["offset"]          # 100-ns ticks
                    dur_ticks    = bound["duration"]        # 100-ns ticks
                    chunk["start"]    = round(offset_ticks / 1e7, 3)
                    chunk["end"]      = round((offset_ticks + dur_ticks) / 1e7, 3)
                    chunk["duration"] = round(dur_ticks / 1e7, 3)
            else:
                log.warning(
                    "BOUNDARY MISMATCH story=%s: got %d boundaries for %d chunks — "
                    "MP3 saved but timestamps NOT updated.",
                    sid, boundary_count, n_chunks,
                )
                # Return result with mismatch flag; caller decides whether to write timestamps
                updated_chunks = chunks  # leave original timestamps

            updated_story = deepcopy(story)
            updated_story["chunks"] = updated_chunks

            return {
                "story":           updated_story,
                "mp3_bytes":       bytes(audio_bytes),
                "mp3_name":        mp3_name,
                "boundary_count":  boundary_count,
                "chunk_count":     n_chunks,
                "mismatch":        boundary_count != n_chunks,
            }

        except Exception as exc:
            wait = RETRY_BASE_S * (2 ** (attempt - 1))
            if attempt < MAX_RETRIES:
                log.warning(
                    "Story %s attempt %d/%d failed: %s — retrying in %.0f s",
                    sid, attempt, MAX_RETRIES, exc, wait,
                )
                await asyncio.sleep(wait)
            else:
                log.error("Story %s FAILED after %d attempts: %s", sid, MAX_RETRIES, exc)
                return None


# ---------------------------------------------------------------------------
# Worker
# ---------------------------------------------------------------------------

async def worker(
    sid: str,
    story: dict,
    sem: asyncio.Semaphore,
    results: dict,
    dry_run: bool,
):
    async with sem:
        log.info("→ [%s] %s (%d chunks) …", sid, story["slug"], len(story["chunks"]))
        t0 = time.monotonic()
        result = await synthesise_story(sid, story, dry_run=dry_run)
        elapsed = time.monotonic() - t0

        if result is None:
            results[sid] = {"status": "failed"}
            log.error("✗ [%s] failed (%.1f s)", sid, elapsed)
        else:
            results[sid] = result
            status = "mismatch" if result["mismatch"] else "ok"
            log.info(
                "✓ [%s] %s  boundaries=%d  chunks=%d  bytes=%d  %.1f s",
                sid, status,
                result["boundary_count"], result["chunk_count"],
                len(result["mp3_bytes"]), elapsed,
            )


# ---------------------------------------------------------------------------
# Post-processing — write files and update JSON
# ---------------------------------------------------------------------------

def write_outputs(results: dict, details_data: dict, resume_time: float | None):
    """
    Write MP3 files, update japanese_details.json, public story JSONs,
    and audio_sizes.json.
    """
    sizes_data = load_json(AUDIO_SIZES_JSON)
    if "japanese" not in sizes_data:
        sizes_data["japanese"] = {}

    mismatches: list[str] = []
    failures:   list[str] = []
    written:    list[str] = []

    for sid, result in results.items():
        if result.get("status") == "failed":
            failures.append(sid)
            continue

        mp3_name   = result["mp3_name"]
        mp3_bytes  = result["mp3_bytes"]
        mp3_path   = AUDIO_REAL_DIR / mp3_name
        is_mismatch = result["mismatch"]

        # Always write the MP3 (even on mismatch — the audio is correct)
        mp3_path.write_bytes(mp3_bytes)
        sizes_data["japanese"][mp3_name] = len(mp3_bytes)
        written.append(sid)

        if is_mismatch:
            mismatches.append(sid)
            log.warning("⚠ Story %s has boundary mismatch — timestamps not updated", sid)
            # Keep existing chunk data (no timestamp update)
            continue

        # Update details_data in memory
        updated_story = result["story"]
        details_data[sid]["chunks"] = updated_story["chunks"]

        # Write public story JSON  (src/data mirror is done after the loop)
        pub_path = PUBLIC_JP_STORY / f"{sid}.json"
        save_json(pub_path, updated_story)

    # Write updated details JSON (src/data) in one shot
    save_json(DETAILS_JSON, details_data)
    log.info("Saved %s", DETAILS_JSON)

    # Write audio_sizes.json
    save_json(AUDIO_SIZES_JSON, sizes_data)
    log.info("Saved %s", AUDIO_SIZES_JSON)

    return written, mismatches, failures


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--resume",  action="store_true",
                        help="Skip stories whose MP3 already exists and is newer than script start time.")
    parser.add_argument("--sid",     nargs="+", metavar="SID",
                        help="Only process these story IDs.")
    parser.add_argument("--dry-run", action="store_true",
                        help="Print plan without calling edge-tts.")
    args = parser.parse_args()

    script_start = time.time()

    log.info("Loading %s …", DETAILS_JSON)
    details_data: dict = load_json(DETAILS_JSON)
    all_sids = list(details_data.keys())
    log.info("Total stories in details JSON: %d", len(all_sids))

    # Filter to requested sids
    if args.sid:
        target_sids = [s for s in args.sid if s in details_data]
        missing = [s for s in args.sid if s not in details_data]
        if missing:
            log.warning("SIDs not found in details JSON: %s", missing)
    else:
        target_sids = all_sids

    # Resume mode: skip stories whose MP3 already exists and was written after script_start
    # (In practice this means stories done in a previous run of THIS script invocation.)
    # We detect "already done in a prior run" by checking if the MP3 mtime is newer than
    # the launch of THIS script. On fresh launch that's always false, so --resume only helps
    # when the script is relaunched after a partial run.
    if args.resume:
        skipped = []
        filtered = []
        for sid in target_sids:
            story  = details_data[sid]
            slug   = story["slug"]
            mp3    = AUDIO_REAL_DIR / f"{sid}_{slug}.mp3"
            if mp3.exists() and mp3.stat().st_mtime > script_start:
                skipped.append(sid)
            else:
                filtered.append(sid)
        log.info("--resume: skipping %d already-synthesised stories, processing %d",
                 len(skipped), len(filtered))
        target_sids = filtered

    log.info("Stories to process: %d", len(target_sids))
    if not target_sids:
        log.info("Nothing to do.")
        return

    # Build task list
    sem     = asyncio.Semaphore(SEM_LIMIT)
    results: dict = {}

    tasks = [
        asyncio.create_task(
            worker(sid, details_data[sid], sem, results, dry_run=args.dry_run)
        )
        for sid in target_sids
    ]

    total = len(tasks)
    done_count = 0

    for coro in asyncio.as_completed(tasks):
        await coro
        done_count += 1
        if done_count % 10 == 0 or done_count == total:
            ok       = sum(1 for r in results.values() if r.get("status") != "failed" and not r.get("mismatch"))
            mismatch = sum(1 for r in results.values() if r.get("mismatch"))
            fail     = sum(1 for r in results.values() if r.get("status") == "failed")
            log.info("Progress: %d/%d  ok=%d  mismatch=%d  fail=%d",
                     done_count, total, ok, mismatch, fail)

    if args.dry_run:
        log.info("[DRY-RUN] No files written.")
        return

    # Write all outputs
    log.info("Writing outputs …")
    written, mismatches, failures = write_outputs(results, details_data, script_start)

    log.info("=" * 60)
    log.info("DONE")
    log.info("  Written MP3s      : %d", len(written))
    log.info("  Timestamp mismatches: %d", len(mismatches))
    log.info("  Failures          : %d", len(failures))
    if mismatches:
        log.warning("Mismatch story IDs (manual inspection needed):\n  %s",
                    "\n  ".join(mismatches))
    if failures:
        log.error("Failed story IDs (retry with --sid):\n  %s",
                  "\n  ".join(failures))
    log.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
