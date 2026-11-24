#!/usr/bin/env python3
"""
fix_mismatch_stories.py
========================
For each story that had a SentenceBoundary mismatch during the main synthesis,
synthesise every chunk INDIVIDUALLY (one edge-tts call per chunk), concatenate
the resulting audio with no gap, and derive exact start/end/duration from
the actual duration of each chunk's audio.

MP3 frame duration is derived from the SentenceBoundary event of that single
chunk call. For chunks that produce zero boundaries (e.g. empty / punctuation-
only text), the duration is computed from the audio byte count using the
cbr_estimate helper (128 kbps CBR fallback).

Usage:
  source /home/kami/Desktop/codebase/main/bin/activate
  python3 scripts/fix_mismatch_stories.py
"""

import asyncio
import json
import logging
import socket
import time
from copy import deepcopy
from pathlib import Path

import aiohttp
import edge_tts

PROJECT_ROOT    = Path(__file__).resolve().parent.parent
DATA_DIR        = PROJECT_ROOT / "src" / "data"
PUBLIC_JP_STORY = PROJECT_ROOT / "public" / "stories" / "japanese"
AUDIO_REAL_DIR  = Path("/home/kami/Desktop/codebase/language/japanese/audio")
AUDIO_SIZES_JSON = DATA_DIR / "audio_sizes.json"
DETAILS_JSON    = DATA_DIR / "japanese_details.json"

VOICE  = "ja-JP-NanamiNeural"
RATE   = "-4%"
SEM_LIMIT  = 2
MAX_RETRIES = 3

MISMATCH_SIDS = [
    "21751", "18973", "13440", "13547", "11751", "11905", "10036",
    "4153",  "3824",  "3649",  "3625",  "3633",  "3147",  "2764",
    "1981",  "1805",  "1789",  "1373",
]

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("fix_mismatch")


def load_json(p: Path) -> dict:
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def save_json(p: Path, data, indent=2):
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=indent)


# ---------------------------------------------------------------------------
# Synthesise a single chunk, return (audio_bytes, duration_seconds)
# ---------------------------------------------------------------------------

async def synth_chunk(text: str) -> tuple[bytes, float]:
    """
    Returns (mp3_bytes, duration_seconds).
    duration_seconds is derived from the SentenceBoundary event when available,
    otherwise estimated from byte length at 128 kbps CBR.
    """
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            connector = aiohttp.TCPConnector(family=socket.AF_INET, limit=1)
            comm = edge_tts.Communicate(text, VOICE, rate=RATE, connector=connector)

            audio = bytearray()
            dur_ticks = 0

            async for msg in comm.stream():
                if msg["type"] == "audio":
                    audio.extend(msg["data"])
                elif msg["type"] == "SentenceBoundary":
                    # Take the last boundary's end as duration
                    dur_ticks = msg["offset"] + msg["duration"]

            await connector.close()

            dur_s = dur_ticks / 1e7 if dur_ticks else len(audio) / (128 * 1024 / 8)
            return bytes(audio), round(dur_s, 3)

        except Exception as exc:
            wait = 5.0 * (2 ** (attempt - 1))
            if attempt < MAX_RETRIES:
                log.warning("Chunk synth attempt %d failed: %s — retry in %.0f s", attempt, exc, wait)
                await asyncio.sleep(wait)
            else:
                raise


# ---------------------------------------------------------------------------
# Process one story: per-chunk synthesis → concatenate → timestamps
# ---------------------------------------------------------------------------

async def process_story(sid: str, story: dict, sem: asyncio.Semaphore, results: dict):
    async with sem:
        slug   = story["slug"]
        chunks = story["chunks"]
        log.info("→ [%s] %s (%d chunks) — per-chunk synthesis", sid, slug, len(chunks))
        t0 = time.monotonic()

        all_audio = bytearray()
        updated_chunks = deepcopy(chunks)
        cursor = 0.0  # running start time in seconds

        try:
            for i, chunk in enumerate(updated_chunks):
                text = chunk["text"].strip()
                if not text:
                    # Empty chunk — assign zero-duration slot
                    chunk["start"]    = round(cursor, 3)
                    chunk["end"]      = round(cursor, 3)
                    chunk["duration"] = 0.0
                    log.warning("[%s] chunk %d is empty — zero-duration", sid, i)
                    continue

                chunk_audio, dur_s = await synth_chunk(text)
                all_audio.extend(chunk_audio)

                chunk["start"]    = round(cursor, 3)
                chunk["end"]      = round(cursor + dur_s, 3)
                chunk["duration"] = round(dur_s, 3)
                cursor += dur_s

            elapsed = time.monotonic() - t0
            log.info("✓ [%s] done  total_dur=%.1f s  bytes=%d  elapsed=%.1f s",
                     sid, cursor, len(all_audio), elapsed)

            updated_story = deepcopy(story)
            updated_story["chunks"] = updated_chunks
            results[sid] = {
                "story":     updated_story,
                "mp3_bytes": bytes(all_audio),
                "mp3_name":  f"{sid}_{slug}.mp3",
            }

        except Exception as exc:
            log.error("✗ [%s] FAILED: %s", sid, exc)
            results[sid] = {"status": "failed"}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def main():
    log.info("Loading %s …", DETAILS_JSON)
    details_data = load_json(DETAILS_JSON)
    sizes_data   = load_json(AUDIO_SIZES_JSON)
    if "japanese" not in sizes_data:
        sizes_data["japanese"] = {}

    sem     = asyncio.Semaphore(SEM_LIMIT)
    results = {}

    tasks = [
        asyncio.create_task(
            process_story(sid, details_data[sid], sem, results)
        )
        for sid in MISMATCH_SIDS
        if sid in details_data
    ]

    for coro in asyncio.as_completed(tasks):
        await coro

    # Write outputs
    failures   = []
    written    = []

    for sid, result in results.items():
        if result.get("status") == "failed":
            failures.append(sid)
            continue

        mp3_name  = result["mp3_name"]
        mp3_bytes = result["mp3_bytes"]
        mp3_path  = AUDIO_REAL_DIR / mp3_name

        mp3_path.write_bytes(mp3_bytes)
        sizes_data["japanese"][mp3_name] = len(mp3_bytes)

        updated_story = result["story"]
        details_data[sid]["chunks"] = updated_story["chunks"]

        pub_path = PUBLIC_JP_STORY / f"{sid}.json"
        save_json(pub_path, updated_story)
        written.append(sid)

    save_json(DETAILS_JSON, details_data)
    save_json(AUDIO_SIZES_JSON, sizes_data)

    log.info("=" * 60)
    log.info("FIX COMPLETE")
    log.info("  Fixed : %d", len(written))
    log.info("  Failed: %d", len(failures))
    if failures:
        log.error("Still failed: %s", failures)
    log.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
