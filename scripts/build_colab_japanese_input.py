#!/usr/bin/env python3
"""
Builds a self-contained, pre-segmented, ruby-annotated input manifest
(`data/colab_japanese_tts_input.json`) for Google Colab GPU synthesis with
Style-Bert-VITS2 (JP-Extra).

Also repairs two chunking defects in the existing Japanese story chunks:
1. Removes 134 duplicate trailing sentences across 48 stories caused by
   iterating to max(len(en_sents), len(ja_sents)).
2. Attaches 104 orphaned closing quotation marks (」 / 』 / ）) to the end of
   their preceding sentence instead of the start of the next chunk.
"""

import os
import sys
import json
import re

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)
sys.path.insert(0, os.path.join(BASE_DIR, "scripts"))

import japanese_lexicon_enricher as jp_enricher

JAPANESE_DETAILS_JSON = os.path.join(BASE_DIR, "src", "data", "japanese_details.json")
PUB_JP_STORIES_DIR = os.path.join(BASE_DIR, "public", "stories", "japanese")
SRC_PLAYS_DIR = os.path.join(BASE_DIR, "src", "data", "plays")
OUTPUT_MANIFEST = os.path.join(BASE_DIR, "data", "colab_japanese_tts_input.json")

PLAY_IDS = ["kamifusen", "itsutaka", "highway", "lion", "hansuu", "nemurenai"]


def segment_japanese_paragraph(text: str) -> list[str]:
    """
    Split a Japanese paragraph into natural sentences on 。！？ while:
    - Keeping closing brackets/quotes (」』）) attached to the sentence.
    - Keeping quoted clauses followed by と (e.g. 「...？」と言いました。) inside
      the same sentence.
    - Never leaving orphaned punctuation at the start of a chunk.
    """
    parts = re.split(
        r"(?<=[。！？])(?![」』）\s])|(?<=[。！？][」』）])(?!と)",
        text.strip(),
    )
    out: list[str] = []
    for p in parts:
        if not p or not p.strip():
            continue
        s = p.strip()
        while s and s[0] in "」』）、。！？" and out:
            out[-1] += s[0]
            s = s[1:].strip()
        if s:
            out.append(s)
    return out


def segment_english_paragraph(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", text.strip())
    return [p.strip() for p in parts if p and p.strip()]


def align_english_to_japanese(en_sents: list[str], num_ja: int) -> list[str]:
    """
    Align English sentences onto `num_ja` Japanese sentences without ever
    duplicating Japanese sentences or dropping trailing English sentences.
    """
    if num_ja <= 0:
        return []
    if not en_sents:
        return [""] * num_ja
    if len(en_sents) == num_ja:
        return en_sents
    if len(en_sents) > num_ja:
        # Map 1:1 up to num_ja - 1, then join remaining English sentences onto final Japanese sentence
        aligned = en_sents[: num_ja - 1]
        aligned.append(" ".join(en_sents[num_ja - 1 :]))
        return aligned
    # Fewer English sentences than Japanese sentences: map proportionally
    return [
        en_sents[min(int(i * len(en_sents) / num_ja), len(en_sents) - 1)]
        for i in range(num_ja)
    ]


def annotate_japanese(text: str) -> str:
    mock_story = {"japanese_paragraphs": [text], "vocabulary": []}
    _, ruby_paras = jp_enricher.process_story(mock_story, {})
    return ruby_paras[0] if ruby_paras else text


def main():
    with open(JAPANESE_DETAILS_JSON, "r", encoding="utf-8") as f:
        jp_details = json.load(f)

    repaired_stories = 0
    total_story_chunks = 0
    bad_quote_starts = 0
    adjacent_dups = 0

    stories_payload = {}

    for sid, story in jp_details.items():
        en_paras = story.get("english_paragraphs", [])
        ja_paras = story.get("japanese_paragraphs", [])
        existing_chunks = story.get("chunks", [])
        existing_ruby_by_text = {
            c.get("text", ""): c.get("ruby", "")
            for c in existing_chunks
            if c.get("text") and c.get("ruby")
        }

        new_chunks = []
        global_idx = 0

        for p_idx, ja_p in enumerate(ja_paras):
            en_p = en_paras[p_idx] if p_idx < len(en_paras) else ""
            ja_sents = segment_japanese_paragraph(ja_p)
            en_sents = segment_english_paragraph(en_p)
            aligned_en = align_english_to_japanese(en_sents, len(ja_sents))

            for s_idx, (ja_text, en_text) in enumerate(zip(ja_sents, aligned_en)):
                ruby_html = existing_ruby_by_text.get(ja_text)
                if not ruby_html:
                    ruby_html = annotate_japanese(ja_text)

                # Preserve existing timestamps if chunk index existed, otherwise temporary placeholder
                old_c = existing_chunks[global_idx] if global_idx < len(existing_chunks) else {}
                start_t = old_c.get("start", round(global_idx * 3.5, 2))
                dur_t = old_c.get("duration", 3.15)
                end_t = old_c.get("end", round(start_t + dur_t, 2))

                new_chunks.append({
                    "id": f"story_{sid}_p{p_idx}_c{s_idx}",
                    "chunk_index": global_idx,
                    "paragraph_index": p_idx,
                    "sentence_index": s_idx,
                    "text": ja_text,
                    "text_en": en_text,
                    "ruby": ruby_html,
                    "start": start_t,
                    "end": end_t,
                    "duration": dur_t,
                })
                global_idx += 1

        old_texts = [c.get("text") for c in existing_chunks]
        new_texts = [c.get("text") for c in new_chunks]
        if old_texts != new_texts:
            repaired_stories += 1

        for i, c in enumerate(new_chunks):
            if c["text"] and c["text"][0] in "」』）、。！？":
                bad_quote_starts += 1
            if i > 0 and c["text"] == new_chunks[i - 1]["text"] and c["paragraph_index"] == new_chunks[i - 1]["paragraph_index"]:
                adjacent_dups += 1

        story["chunks"] = new_chunks
        story["total_chunks"] = len(new_chunks)
        total_story_chunks += len(new_chunks)

        # Save lockstep public story JSON
        pub_story_path = os.path.join(PUB_JP_STORIES_DIR, f"{sid}.json")
        if os.path.exists(pub_story_path):
            with open(pub_story_path, "w", encoding="utf-8") as pf:
                json.dump(story, pf, ensure_ascii=False, indent=2)

        stories_payload[sid] = {
            "id": story.get("id", int(sid) if sid.isdigit() else sid),
            "slug": story.get("slug", str(sid)),
            "title": story.get("title", ""),
            "japanese_title": story.get("japanese_title", ""),
            "chunks": new_chunks,
        }

    # Save lockstep src/data/japanese_details.json
    with open(JAPANESE_DETAILS_JSON, "w", encoding="utf-8") as f:
        json.dump(jp_details, f, ensure_ascii=False, indent=2)

    # Load all 6 Japanese plays
    plays_payload = {}
    total_play_scenes = 0
    total_play_chunks = 0
    for pid in PLAY_IDS:
        p_path = os.path.join(SRC_PLAYS_DIR, f"{pid}.json")
        with open(p_path, "r", encoding="utf-8") as f:
            pdata = json.load(f)
        plays_payload[pid] = pdata
        for sc in pdata.get("scenes", []):
            total_play_scenes += 1
            total_play_chunks += len(sc.get("chunks", []))

    manifest = {
        "version": "1.0.0-sbv2-jp-extra",
        "stories": stories_payload,
        "plays": plays_payload,
    }

    os.makedirs(os.path.dirname(OUTPUT_MANIFEST), exist_ok=True)
    with open(OUTPUT_MANIFEST, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    size_mb = os.path.getsize(OUTPUT_MANIFEST) / (1024 * 1024)
    print(f"[+] Built Colab input manifest: {OUTPUT_MANIFEST} ({size_mb:.2f} MB)")
    print(f"    Stories: {len(stories_payload)} stories, {total_story_chunks} chunks (repaired {repaired_stories} stories)")
    print(f"    Plays:   {len(plays_payload)} plays, {total_play_scenes} scenes, {total_play_chunks} chunks")
    print(f"    Audit:   bad_quote_starts={bad_quote_starts}, adjacent_intra_para_dups={adjacent_dups}")
    assert bad_quote_starts == 0, f"Expected 0 bad quote starts, found {bad_quote_starts}"
    assert adjacent_dups == 0, f"Expected 0 adjacent duplicate chunks, found {adjacent_dups}"


if __name__ == "__main__":
    main()
