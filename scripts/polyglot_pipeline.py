#!/usr/bin/env python3
"""
Polyglot Reader Unified Production Pipeline
===========================================
End-to-end ingestion, translation, sentence chunking, audio synthesis,
and dual-data synchronization for all 902 MandarinBean graded readers.

Strict Constraints:
- Languages: Chinese (Mandarin) & Japanese ONLY (no Russian).
- Audio Voice (Japanese): `ja-JP-NanamiNeural` at `-4%` rate.
- Audio Voice (Mandarin): Libsyn native audio or `zh-CN-XiaoxiaoNeural` at `-5%` rate.
- Chunking Model: Sample-exact sentence chunks (`StoryChunk` schema).
- Concurrency: Strictly 2 workers max across all network and TTS calls.
- Dual Data Sync: In lockstep between `src/data/`, `public/`, and `/home/kami/Desktop/codebase/language/`.

Usage:
  /home/kami/Desktop/codebase/main/bin/python3 scripts/polyglot_pipeline.py [OPTIONS]

Options:
  --stage [all|ingest|translate|chunk|audio_ja|audio_zh|sync|status]
  --limit N         Process at most N stories (for testing / batching)
  --workers 2       Worker concurrency (default: 2, max: 2)
  --sid ID [ID...]  Process specific story IDs
"""

import os
import sys
import re
import json
import time
import html
import socket
import logging
import argparse
import asyncio
from copy import deepcopy
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import aiohttp
import edge_tts
from bs4 import BeautifulSoup
from dotenv import dotenv_values
from openai import OpenAI

# ---------------------------------------------------------------------------
# Base Directories & Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
SRC_DATA_DIR = PROJECT_ROOT / "src" / "data"
PUB_DIR = PROJECT_ROOT / "public"
PUB_STORIES_JP = PUB_DIR / "stories" / "japanese"
PUB_STORIES_ZH = PUB_DIR / "stories" / "mandarin"
LANG_STANDALONE_DIR = Path("/home/kami/Desktop/codebase/language")
AUDIO_JP_DIR = LANG_STANDALONE_DIR / "japanese" / "audio"
AUDIO_ZH_DIR = LANG_STANDALONE_DIR / "mandarin" / "audio"

MANDARIN_DETAILS_FILE = SRC_DATA_DIR / "mandarin_details.json"
JAPANESE_DETAILS_FILE = SRC_DATA_DIR / "japanese_details.json"
ALL_STORIES_FILE = SRC_DATA_DIR / "all_stories.json"
AUDIO_SIZES_FILE = SRC_DATA_DIR / "audio_sizes.json"

CACHE_DIR = PROJECT_ROOT / "data"
RAW_POSTS_CACHE = CACHE_DIR / "mandarin_raw_posts.json"
INGEST_CACHE_FILE = CACHE_DIR / "mandarin_ingest_cache.json"
TRANSLATE_CACHE_FILE = CACHE_DIR / "japanese_translate_cache.json"

sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(SCRIPT_DIR))

import japanese_lexicon_enricher as jp_enricher

# ---------------------------------------------------------------------------
# Config & Environment
# ---------------------------------------------------------------------------
ENV_CONFIG = {
    **dotenv_values(PROJECT_ROOT / ".env"),
    **dotenv_values(PROJECT_ROOT / ".env.local"),
}
OPENAI_API_KEY = ENV_CONFIG.get("OPENAI_API_KEY")
OPENAI_MODEL = ENV_CONFIG.get("OPENAI_MODEL", "gpt-4o-mini")

VOICE_JA = "ja-JP-NanamiNeural"
RATE_JA = "-4%"
VOICE_ZH = "zh-CN-XiaoxiaoNeural"
RATE_ZH = "-5%"
MAX_WORKERS = 2

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("polyglot_pipeline")

# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------
def load_json(path: Path, default=None):
    if not path.exists():
        return default if default is not None else {}
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)

def save_json(path: Path, data, indent: int = 2):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=indent)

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
        aligned = en_sents[: num_ja - 1]
        aligned.append(" ".join(en_sents[num_ja - 1 :]))
        return aligned
    return [
        en_sents[min(int(i * len(en_sents) / num_ja), len(en_sents) - 1)]
        for i in range(num_ja)
    ]


def get_hsk_and_jlpt(level_name: str, hsk_tags: list[str]) -> tuple[str, str]:
    hsk = "HSK1"
    for tag in hsk_tags:
        if "HSK" in tag:
            hsk = tag
            break
    jlpt_map = {
        "HSK1": "N5", "HSK2": "N5", "HSK3": "N4",
        "HSK4": "N3", "HSK5": "N2", "HSK6": "N1",
    }
    if hsk in jlpt_map:
        jlpt = jlpt_map[hsk]
    elif level_name == "Beginner":
        jlpt = "N5"
    elif level_name == "Intermediate":
        jlpt = "N3"
    else:
        jlpt = "N1"
    return hsk, jlpt

# ---------------------------------------------------------------------------
# Pipeline Engine
# ---------------------------------------------------------------------------
class PolyglotPipeline:
    def __init__(self, workers: int = 2):
        self.workers = min(workers, 2)  # Strict invariant: 2 workers max
        self.session = requests.Session()
        retries = Retry(
            total=3,
            backoff_factor=0.5,
            status_forcelist=[500, 502, 503, 504],
            raise_on_status=False
        )
        adapter = HTTPAdapter(max_retries=retries, pool_connections=5, pool_maxsize=10)
        self.session.mount("https://", adapter)
        self.session.mount("http://", adapter)
        self.session.headers.update({"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PolyglotReader/2.0"})

        self.openai_client = OpenAI(api_key=OPENAI_API_KEY) if OPENAI_API_KEY else None
        self.google_blocked = False
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        AUDIO_JP_DIR.mkdir(parents=True, exist_ok=True)
        AUDIO_ZH_DIR.mkdir(parents=True, exist_ok=True)

    # -----------------------------------------------------------------------
    # STAGE 1: Ingest MandarinBean Posts (Categories 3, 4, 5)
    # -----------------------------------------------------------------------
    def extract_audio_url(self, post: dict) -> str | None:
        yoast = post.get("yoast_head_json", {})
        og_images = yoast.get("og_image", [])
        if og_images and isinstance(og_images, list):
            img_url = og_images[0].get("url", "")
            match = re.search(r"/(\d+)\.(?:jpg|png|webp)", img_url)
            if match:
                audio_id = match.group(1)
                return f"https://traffic.libsyn.com/secure/learnchinese/{audio_id}.mp3"

        content_str = str(post.get("content", {}))
        match = re.search(r"https?://traffic\.libsyn\.com/secure/learnchinese/\d+\.mp3", content_str)
        if match:
            return match.group(0)
        return None

    def parse_story_content(self, html_content: str) -> dict:
        soup = BeautifulSoup(html_content, "html.parser")
        paragraphs = soup.find_all("p")

        simplified_paragraphs = []
        traditional_paragraphs = []
        pinyin_paragraphs = []
        ruby_paragraphs = []
        vocabulary = []
        seen_words = set()

        for p in paragraphs:
            if "lock_content" in p.get("class", []) or "Already a subscriber" in p.get_text():
                continue

            sim_para = []
            tr_para = []
            py_para = []
            ruby_para = []

            for child in p.children:
                if child.name == "ruby":
                    si_elem = child.find("span", class_="si")
                    tr_elem = child.find("span", class_="tr")
                    rt_elem = child.find("rt")

                    si_text = si_elem.get_text().strip() if si_elem else ""
                    tr_text = tr_elem.get_text().strip() if tr_elem else ""
                    py_text = rt_elem.get_text().strip() if rt_elem else child.get("data-mb-pinyin", "").strip()

                    defn = child.get("data-mb-definition", "").strip()
                    old_hsk = child.get("data-mb-oldhsk", "").strip()
                    new_hsk = child.get("data-mb-newhsk", "").strip()

                    sim_para.append(si_text)
                    tr_para.append(tr_text if tr_text else si_text)
                    if py_text:
                        py_para.append(py_text)

                    hsk_badge = f"HSK {new_hsk or old_hsk}" if (new_hsk or old_hsk) else ""
                    ruby_para.append(
                        f'<ruby class="mb-tooltip" data-py="{py_text}" data-defn="{html.escape(defn)}" data-hsk="{hsk_badge}">'
                        f'<span class="si">{si_text}</span><span class="tr">{tr_text or si_text}</span><rt>{py_text}</rt></ruby>'
                    )

                    if si_text and si_text not in seen_words and defn:
                        seen_words.add(si_text)
                        vocabulary.append({
                            "word": si_text,
                            "pinyin": py_text,
                            "translation": html.unescape(defn),
                            "hsk": hsk_badge,
                        })
                elif isinstance(child, str):
                    text = child
                    if text.strip() or text in "，。！？；：、“”‘’（）《》 \n":
                        sim_para.append(text)
                        tr_para.append(text)
                        py_para.append(text)
                        ruby_para.append(text)

            sim_joined = "".join(sim_para).strip()
            tr_joined = "".join(tr_para).strip()
            py_joined = " ".join(py_para).strip()
            ruby_joined = "".join(ruby_para).strip()

            py_joined = re.sub(r"\s+([，。！？；：、“”‘’（）《》])", r"\1", py_joined)

            if sim_joined:
                simplified_paragraphs.append(sim_joined)
                traditional_paragraphs.append(tr_joined)
                pinyin_paragraphs.append(py_joined)
                ruby_paragraphs.append(ruby_joined)

        return {
            "simplified_paragraphs": simplified_paragraphs,
            "traditional_paragraphs": traditional_paragraphs,
            "pinyin_paragraphs": pinyin_paragraphs,
            "ruby_paragraphs": ruby_paragraphs,
            "simplified_full": "\n\n".join(simplified_paragraphs),
            "traditional_full": "\n\n".join(traditional_paragraphs),
            "pinyin_full": "\n\n".join(pinyin_paragraphs),
            "vocabulary": vocabulary,
        }

    def translate_to_english(self, text: str) -> str:
        if not text:
            return ""
        # 1. Try Google Translate web endpoint first (if not blocked)
        if not self.google_blocked:
            url = "https://translate.googleapis.com/translate_a/single"
            data = {"client": "gtx", "sl": "zh-CN", "tl": "en", "dt": "t", "q": text}
            try:
                resp = self.session.post(url, data=data, timeout=4)
                if resp.status_code == 200:
                    res_json = resp.json()
                    translated_segments = [seg[0] for seg in res_json[0] if seg and seg[0]]
                    return "".join(translated_segments).strip()
                elif resp.status_code == 429:
                    self.google_blocked = True
                    log.info("Google Translate returned 429 — switching to OpenAI translation.")
            except Exception:
                pass

        # 2. Resilient fallback to OpenAI gpt-4o-mini
        if self.openai_client:
            try:
                resp = self.openai_client.chat.completions.create(
                    model=OPENAI_MODEL,
                    messages=[
                        {"role": "system", "content": "Translate the Chinese text accurately into natural, clear English."},
                        {"role": "user", "content": text}
                    ],
                    temperature=0.2,
                    timeout=15,
                )
                return resp.choices[0].message.content.strip()
            except Exception as exc:
                log.warning("OpenAI translation fallback failed: %s", exc)
        return ""

    def process_raw_post(self, post: dict, cat_map: dict, tag_map: dict) -> dict:
        post_id = post["id"]
        raw_title = post.get("title", {}).get("rendered", "")
        clean_title = html.unescape(raw_title)
        slug = post.get("slug", "")

        cats = [cat_map.get(cid, str(cid)) for cid in post.get("categories", [])]
        tags = [tag_map.get(tid, str(tid)) for tid in post.get("tags", [])]

        level = "Beginner"
        for c in cats:
            if c in ["Beginner", "Intermediate", "Advanced"]:
                level = c
                break

        hsk_levels = [t for t in tags if "HSK" in t]
        audio_url = self.extract_audio_url(post)
        parsed = self.parse_story_content(post.get("content", {}).get("rendered", ""))

        # English translation
        english_paragraphs = []
        english_full = ""
        if parsed["simplified_paragraphs"]:
            joined_text = "\n\n".join(parsed["simplified_paragraphs"])
            english_full = self.translate_to_english(joined_text)
            if english_full:
                parts = [p.strip() for p in english_full.split("\n\n") if p.strip()]
                if len(parts) == len(parsed["simplified_paragraphs"]):
                    english_paragraphs = parts
                else:
                    lines = [p.strip() for p in english_full.split("\n") if p.strip()]
                    if len(lines) == len(parsed["simplified_paragraphs"]):
                        english_paragraphs = lines
                    else:
                        english_paragraphs = parts if parts else [english_full]

        return {
            "id": post_id,
            "title": clean_title,
            "slug": slug,
            "url": f"/story/{slug}",
            "date": post.get("date", ""),
            "level": level,
            "categories": cats,
            "tags": tags,
            "hsk_tags": hsk_levels,
            "audio_url": f"/audio/mandarin/{post_id}_{slug}.mp3",
            "original_audio_url": audio_url,
            "simplified_paragraphs": parsed["simplified_paragraphs"],
            "traditional_paragraphs": parsed["traditional_paragraphs"],
            "pinyin_paragraphs": parsed["pinyin_paragraphs"],
            "ruby_paragraphs": parsed["ruby_paragraphs"],
            "english_paragraphs": english_paragraphs,
            "simplified_full": parsed["simplified_full"],
            "traditional_full": parsed["traditional_full"],
            "pinyin_full": parsed["pinyin_full"],
            "english_full": english_full,
            "vocabulary": parsed["vocabulary"],
        }

    def run_ingest(self, limit: int | None = None) -> dict[str, dict]:
        log.info("=== STAGE 1: INGEST MANDARINBEAN GRADED READERS (CATEGORIES 3, 4, 5) ===")
        existing_mandarin = load_json(MANDARIN_DETAILS_FILE, {})
        cache_data = load_json(INGEST_CACHE_FILE, {})
        log.info("Existing in mandarin_details.json: %d, in cache: %d", len(existing_mandarin), len(cache_data))

        merged_cache = {**existing_mandarin, **cache_data}

        # Load categories and tags taxonomies
        log.info("Fetching taxonomy maps...")
        cats_json = self.session.get("https://mandarinbean.com/wp-json/wp/v2/categories?per_page=100").json()
        cat_map = {c["id"]: c["name"] for c in cats_json}

        tag_map = {}
        for p in range(1, 4):
            tags_json = self.session.get(f"https://mandarinbean.com/wp-json/wp/v2/tags?per_page=100&page={p}").json()
            if not tags_json or not isinstance(tags_json, list):
                break
            for t in tags_json:
                tag_map[t["id"]] = t["name"]

        # Fetch all posts in categories 3, 4, 5 (or load from local cache)
        if RAW_POSTS_CACHE.exists():
            log.info("Loading raw posts from local cache: %s", RAW_POSTS_CACHE)
            all_raw_posts = load_json(RAW_POSTS_CACHE, [])
        else:
            all_raw_posts = []
            page = 1
            while True:
                url = f"https://mandarinbean.com/wp-json/wp/v2/posts?categories=3,4,5&per_page=50&page={page}"
                log.info("Fetching WP REST API page %d (per_page=50)...", page)
                resp = self.session.get(url, timeout=30)
                if resp.status_code != 200:
                    log.info("End of pages reached or status %d on page %d", resp.status_code, page)
                    break
                page_posts = resp.json()
                if not page_posts or not isinstance(page_posts, list):
                    break
                all_raw_posts.extend(page_posts)
                total_pages = int(resp.headers.get("x-wp-totalpages", "19"))
                if page >= total_pages:
                    break
                page += 1
            save_json(RAW_POSTS_CACHE, all_raw_posts)

        log.info("Retrieved %d raw posts from MandarinBean.", len(all_raw_posts))

        # Filter posts needing processing
        needed_posts = [p for p in all_raw_posts if str(p["id"]) not in merged_cache]
        log.info("Posts already processed: %d | Posts needing ingestion: %d",
                 len(all_raw_posts) - len(needed_posts), len(needed_posts))

        if limit:
            needed_posts = needed_posts[:limit]
            log.info("Limit applied: processing %d posts", len(needed_posts))

        processed_count = 0
        with ThreadPoolExecutor(max_workers=self.workers) as executor:
            future_to_post = {
                executor.submit(self.process_raw_post, p, cat_map, tag_map): p for p in needed_posts
            }
            for future in as_completed(future_to_post):
                post = future_to_post[future]
                processed_count += 1
                try:
                    story = future.result()
                    merged_cache[str(story["id"])] = story
                    log.info("[%d/%d] Ingested story %s (%s)",
                             processed_count, len(needed_posts), story["id"], story["title"][:30])
                except Exception as exc:
                    log.error("Failed to process post %s: %s", post.get("id"), exc)

                if processed_count % 10 == 0 or processed_count == len(needed_posts):
                    save_json(INGEST_CACHE_FILE, merged_cache)

        save_json(INGEST_CACHE_FILE, merged_cache)
        log.info("✓ Stage 1 Complete: %d total Mandarin stories in cache.", len(merged_cache))
        return merged_cache

    # -----------------------------------------------------------------------
    # STAGE 2: Japanese Translation & Lexical Enrichment
    # -----------------------------------------------------------------------
    def translate_japanese_gpt(self, story: dict) -> dict | None:
        if not self.openai_client:
            log.error("OpenAI client not configured.")
            return None

        system_prompt = (
            "You are a master bilingual Japanese linguist, literary translator, and native Japanese editor "
            "specializing in high-standard Japanese graded readers (mirroring the Mandarin Bean pedagogical format).\n\n"
            "Mission: Translate the source graded reader story into authentic, elegant, and native-speaker quality Japanese.\n\n"
            "Strict Translation Principles:\n"
            "1. Primary Source of Truth: Translate directly from the original Chinese ('mandarin_context') for authentic narrative nuance, cultural context, and discourse flow. Use 'english_paragraphs' as structural cross-reference.\n"
            "2. Native Speaker Fluency (Zero Calques):\n"
            "   - Absolutely avoid robotic or literal translation artifacts. Spoken dialogue and narrative must read like genuine Japanese prose written by a native speaker.\n"
            "   - Idioms & Expressions: Use natural Japanese collocations (e.g. '太りすぎず痩せすぎず' rather than '脂肪も薄くもなく'; '知り合って約3年半になります' rather than 'お互いを3年半知っています'; '配達員の青年' rather than '急使の少年').\n"
            "   - Character Names: Render Chinese names naturally in Japanese (e.g. '王さん', '李さん', '張さん' or with Katakana readings 'ワンさん', 'リーさん'). Never output awkward bare character strings like '小王は言った'.\n"
            "   - Wordplay & Puns: If the story centers around a Chinese phonetic pun, adapt or explain it with natural wit so Japanese learners easily grasp both the joke and the cultural background.\n"
            "3. Register & Politeness:\n"
            "   - Beginner (N5/N4): Accessible, natural polite register (丁寧語 〜です・〜ます), clear syntax, natural conversational particles (ね, よ) in dialogue.\n"
            "   - Intermediate/Advanced (N3/N2/N1): Rich, authentic narrative or expository prose matching the genre.\n"
            "4. Structure & Vocabulary:\n"
            "   - Return strictly the exact same number of paragraphs as 'english_paragraphs'.\n"
            "   - 'reading_paragraphs': The phonetic reading in Hiragana with natural word spacing.\n"
            "   - 'vocabulary': Extract 8 to 15 key vocabulary words at dictionary base forms (辞書形) with contextual English definitions and approximate JLPT levels ('N5'..'N1').\n\n"
            "Output strictly valid JSON with the schema:\n"
            "{\n"
            "  \"japanese_title\": \"Natural Japanese title\",\n"
            "  \"japanese_paragraphs\": [\"...\"],\n"
            "  \"reading_paragraphs\": [\"...\"],\n"
            "  \"vocabulary\": [{\"word\": \"...\", \"reading\": \"...\", \"definition\": \"...\", \"jlpt\": \"...\"}]\n"
            "}"
        )

        user_content = json.dumps({
            "title": story.get("title", ""),
            "level": story.get("level", "Beginner"),
            "english_paragraphs": story.get("english_paragraphs", []),
            "mandarin_context": story.get("simplified_paragraphs", []),
        }, ensure_ascii=False)

        for attempt in range(1, 4):
            try:
                resp = self.openai_client.chat.completions.create(
                    model=OPENAI_MODEL,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_content},
                    ],
                    response_format={"type": "json_object"},
                    temperature=0.3,
                )
                raw_json = resp.choices[0].message.content
                data = json.loads(raw_json)
                if "japanese_paragraphs" in data and len(data["japanese_paragraphs"]) > 0:
                    return data
            except Exception as exc:
                wait_s = 2.0 * attempt
                log.warning("GPT translation story %s attempt %d failed: %s (retry in %.1fs)",
                            story["id"], attempt, exc, wait_s)
                time.sleep(wait_s)
        return None

    def run_translate(self, limit: int | None = None) -> dict[str, dict]:
        log.info("=== STAGE 2: JAPANESE TRANSLATION & MORPHOLOGICAL ENRICHMENT ===")
        m_stories = load_json(INGEST_CACHE_FILE, {})
        if not m_stories:
            m_stories = load_json(MANDARIN_DETAILS_FILE, {})

        existing_jp = load_json(JAPANESE_DETAILS_FILE, {})
        cache_jp = load_json(TRANSLATE_CACHE_FILE, {})
        merged_jp = {**existing_jp, **cache_jp}

        log.info("Total Mandarin stories: %d | Already translated Japanese: %d",
                 len(m_stories), len(merged_jp))

        needed_sids = [sid for sid in m_stories if sid not in merged_jp]
        if limit:
            needed_sids = needed_sids[:limit]

        log.info("Stories needing Japanese translation: %d (Concurrency: %d workers max)", len(needed_sids), self.workers)

        def _translate_worker(sid):
            m_story = m_stories[sid]
            t0 = time.time()
            gpt_res = self.translate_japanese_gpt(m_story)
            if not gpt_res:
                log.error("Failed GPT translation for story %s", sid)
                return sid, None

            j_story = {
                "id": m_story["id"],
                "title": m_story["title"],
                "japanese_title": gpt_res.get("japanese_title", m_story["title"]),
                "level": m_story["level"],
                "hsk_tags": m_story["hsk_tags"],
                "slug": m_story["slug"],
                "audio_url": f"/audio/japanese/{sid}_{m_story['slug']}.mp3",
                "english_paragraphs": m_story["english_paragraphs"],
                "english_full": m_story["english_full"],
                "japanese_paragraphs": gpt_res["japanese_paragraphs"],
                "reading_paragraphs": gpt_res.get("reading_paragraphs", []),
                "vocabulary": gpt_res.get("vocabulary", []),
            }

            full_vocab, ruby_paras = jp_enricher.process_story(j_story, m_story)
            j_story["vocabulary"] = full_vocab
            j_story["ruby_paragraphs"] = ruby_paras
            elapsed = time.time() - t0
            log.info("✓ Enriched story %s in %.1fs (vocab: %d, ruby paras: %d)",
                     sid, elapsed, len(full_vocab), len(ruby_paras))
            return sid, j_story

        processed = 0
        with ThreadPoolExecutor(max_workers=self.workers) as executor:
            future_to_sid = {executor.submit(_translate_worker, sid): sid for sid in needed_sids}
            for future in as_completed(future_to_sid):
                sid = future_to_sid[future]
                processed += 1
                try:
                    sid, j_story = future.result()
                    if j_story:
                        merged_jp[sid] = j_story
                        log.info("[%d/%d] Finished story %s (%s)",
                                 processed, len(needed_sids), sid, j_story["title"][:30])
                except Exception as exc:
                    log.error("Failed translation task for story %s: %s", sid, exc)

                if processed % 5 == 0 or processed == len(needed_sids):
                    save_json(TRANSLATE_CACHE_FILE, merged_jp)

        save_json(TRANSLATE_CACHE_FILE, merged_jp)
        log.info("✓ Stage 2 Complete: %d total Japanese stories in cache.", len(merged_jp))
        return merged_jp

    # -----------------------------------------------------------------------
    # STAGE 3: Sentence Chunking Model
    # -----------------------------------------------------------------------
    def chunk_story(self, j_story: dict, m_story: dict) -> list[dict]:
        en_paras = j_story.get("english_paragraphs", [])
        ja_paras = j_story.get("japanese_paragraphs", [])
        ruby_paras = j_story.get("ruby_paragraphs", [])
        sid = j_story["id"]

        chunks = []
        global_idx = 0

        for p_idx, (en_p, ja_p) in enumerate(zip(en_paras, ja_paras)):
            # Segment sentences cleanly using the repaired segmentation logic
            ja_sents = segment_japanese_paragraph(ja_p)
            en_sents = segment_english_paragraph(en_p)
            aligned_en = align_english_to_japanese(en_sents, len(ja_sents))

            for s_idx, (ja_text, en_text) in enumerate(zip(ja_sents, aligned_en)):
                mock_s = {"japanese_paragraphs": [ja_text], "vocabulary": []}
                _, rp = jp_enricher.process_story(mock_s, m_story or {})
                ruby_html = rp[0] if rp else ja_text

                chunk = {
                    "id": f"story_{sid}_p{p_idx}_c{s_idx}",
                    "chunk_index": global_idx,
                    "paragraph_index": p_idx,
                    "sentence_index": s_idx,
                    "text": ja_text,
                    "text_en": en_text,
                    "ruby": ruby_html,
                    "start": 0.0,
                    "end": 0.0,
                    "duration": 0.0,
                }
                chunks.append(chunk)
                global_idx += 1

        return chunks

    def run_chunking(self) -> dict[str, dict]:
        log.info("=== STAGE 3: SENTENCE CHUNKING MODEL ===")
        m_stories = load_json(INGEST_CACHE_FILE, {})
        jp_stories = load_json(TRANSLATE_CACHE_FILE, {})

        updated_count = 0
        for sid, story in jp_stories.items():
            if story.get("has_chunk_audio") and story.get("chunks") and len(story["chunks"]) > 0:
                continue
            m_story = m_stories.get(sid, {})
            chunks = self.chunk_story(story, m_story)
            story["chunks"] = chunks
            story["total_chunks"] = len(chunks)
            story["has_chunk_audio"] = False
            updated_count += 1

        save_json(TRANSLATE_CACHE_FILE, jp_stories)
        log.info("✓ Stage 3 Complete: Chunked %d Japanese stories.", updated_count)
        return jp_stories

    # -----------------------------------------------------------------------
    # STAGE 4: Japanese Audio Narration (Nanami Neural) with Chunk Timestamps
    # -----------------------------------------------------------------------
    async def _synth_single_chunk(self, text: str) -> tuple[bytes, float]:
        clean_text = text.strip()
        if not clean_text or all(c in '。、！？.,!?-— "\'()（）「」『』' for c in clean_text):
            return b"", 0.0

        for attempt in range(1, 4):
            try:
                comm = edge_tts.Communicate(clean_text, VOICE_JA, rate=RATE_JA)
                audio = bytearray()
                dur_ticks = 0
                async for msg in comm.stream():
                    if msg["type"] == "audio":
                        audio.extend(msg["data"])
                    elif msg["type"] == "SentenceBoundary":
                        dur_ticks = msg["offset"] + msg["duration"]
                dur_s = dur_ticks / 1e7 if dur_ticks else len(audio) / (128 * 1024 / 8)
                return bytes(audio), round(dur_s, 3)
            except Exception as exc:
                wait_s = 2.0 * attempt
                if attempt < 3:
                    await asyncio.sleep(wait_s)
                else:
                    log.warning("Chunk synth failed: %s (text: %s)", exc, repr(clean_text[:20]))
                    return b"", 0.0

    async def synthesise_japanese_story(self, sid: str, story: dict, sem: asyncio.Semaphore) -> dict | None:
        slug = story["slug"]
        mp3_name = f"{sid}_{slug}.mp3"
        mp3_path = AUDIO_JP_DIR / mp3_name
        chunks = story.get("chunks", [])

        if not chunks:
            log.warning("Story %s has no chunks to synthesise", sid)
            return None

        joined_text = "\n".join(c["text"] for c in chunks)

        async with sem:
            for attempt in range(1, 4):
                try:
                    comm = edge_tts.Communicate(joined_text, VOICE_JA, rate=RATE_JA)

                    audio_bytes = bytearray()
                    boundaries = []

                    async for msg in comm.stream():
                        if msg["type"] == "audio":
                            audio_bytes.extend(msg["data"])
                        elif msg["type"] == "SentenceBoundary":
                            boundaries.append(msg)

                    updated_chunks = deepcopy(chunks)

                    # Exact 1-to-1 boundary match
                    if len(boundaries) == len(chunks):
                        for c, b in zip(updated_chunks, boundaries):
                            c["start"] = round(b["offset"] / 1e7, 3)
                            c["end"] = round((b["offset"] + b["duration"]) / 1e7, 3)
                            c["duration"] = round(b["duration"] / 1e7, 3)
                        total_dur = updated_chunks[-1]["end"] if updated_chunks else 0.0
                        mp3_path.write_bytes(audio_bytes)
                        log.info("✓ [%s] Streaming TTS ok: %d chunks, %.1fs, %d bytes",
                                 sid, len(chunks), total_dur, len(audio_bytes))
                    else:
                        # Boundary mismatch fallback: synthesize chunk-by-chunk and concatenate
                        log.info("⟳ [%s] Boundary mismatch (%d bounds vs %d chunks) — per-chunk synthesis fallback",
                                 sid, len(boundaries), len(chunks))
                        all_audio = bytearray()
                        cursor = 0.0
                        for c in updated_chunks:
                            chunk_text = c["text"].strip()
                            if not chunk_text:
                                c["start"] = round(cursor, 3)
                                c["end"] = round(cursor, 3)
                                c["duration"] = 0.0
                                continue
                            c_bytes, c_dur = await self._synth_single_chunk(chunk_text)
                            all_audio.extend(c_bytes)
                            c["start"] = round(cursor, 3)
                            c["end"] = round(cursor + c_dur, 3)
                            c["duration"] = round(c_dur, 3)
                            cursor += c_dur
                        total_dur = round(cursor, 3)
                        audio_bytes = all_audio
                        mp3_path.write_bytes(all_audio)
                        log.info("✓ [%s] Per-chunk fallback ok: %d chunks, %.1fs, %d bytes",
                                 sid, len(chunks), total_dur, len(all_audio))

                    updated_story = deepcopy(story)
                    updated_story["chunks"] = updated_chunks
                    updated_story["total_chunks"] = len(updated_chunks)
                    updated_story["audio_duration"] = total_dur
                    updated_story["has_chunk_audio"] = True

                    return {
                        "story": updated_story,
                        "mp3_name": mp3_name,
                        "mp3_bytes_len": len(audio_bytes),
                    }
                except Exception as exc:
                    wait_s = 4.0 * attempt
                    log.warning("TTS synth story %s attempt %d failed: %s (retry in %.1fs)",
                                sid, attempt, exc, wait_s)
                    await asyncio.sleep(wait_s)

        log.error("✗ Story %s FAILED audio synthesis after 3 attempts", sid)
        return None

    async def run_audio_ja_async(self, limit: int | None = None, sids: list[str] | None = None):
        log.info("=== STAGE 4: JAPANESE NANAMI NEURAL AUDIO SYNTHESIS ===")
        jp_stories = load_json(TRANSLATE_CACHE_FILE, {})
        audio_sizes = load_json(AUDIO_SIZES_FILE, {"japanese": {}, "mandarin": {}})

        target_sids = list(jp_stories.keys())
        if sids:
            target_sids = [sid for sid in target_sids if sid in sids]

        # Filter out already synthesized stories with valid chunks & mp3
        needed_sids = []
        for sid in target_sids:
            s = jp_stories[sid]
            mp3_path = AUDIO_JP_DIR / f"{sid}_{s['slug']}.mp3"
            has_timestamps = s.get("has_chunk_audio") and s.get("chunks") and s["chunks"][-1].get("end", 0) > 0
            if mp3_path.exists() and mp3_path.stat().st_size > 5000 and has_timestamps:
                continue
            needed_sids.append(sid)

        if limit:
            needed_sids = needed_sids[:limit]

        log.info("Stories needing Japanese audio synthesis: %d (Concurrency: %d workers max)",
                 len(needed_sids), self.workers)

        sem = asyncio.Semaphore(self.workers)
        tasks = [
            self.synthesise_japanese_story(sid, jp_stories[sid], sem)
            for sid in needed_sids
        ]

        completed_count = 0
        success_count = 0

        for coro in asyncio.as_completed(tasks):
            res = await coro
            completed_count += 1
            if res:
                success_count += 1
                updated_s = res["story"]
                sid = str(updated_s["id"])
                jp_stories[sid] = updated_s
                audio_sizes.setdefault("japanese", {})[res["mp3_name"]] = res["mp3_bytes_len"]

            if completed_count % 5 == 0 or completed_count == len(needed_sids):
                save_json(TRANSLATE_CACHE_FILE, jp_stories)
                save_json(AUDIO_SIZES_FILE, audio_sizes)
                log.info("Audio synthesis progress: %d/%d completed (%d succeeded)",
                         completed_count, len(needed_sids), success_count)

        save_json(TRANSLATE_CACHE_FILE, jp_stories)
        save_json(AUDIO_SIZES_FILE, audio_sizes)
        log.info("✓ Stage 4 Complete: Synthesized %d Japanese audio stories.", success_count)

    def run_audio_ja(self, limit: int | None = None, sids: list[str] | None = None):
        asyncio.run(self.run_audio_ja_async(limit=limit, sids=sids))

    # -----------------------------------------------------------------------
    # STAGE 5: Mandarin Audio (Download Libsyn / Synthesize Xiaoxiao Neural)
    # -----------------------------------------------------------------------
    def download_or_synthesize_mandarin_story(self, sid: str, story: dict) -> tuple[str, int] | None:
        slug = story["slug"]
        mp3_name = f"{sid}_{slug}.mp3"
        mp3_path = AUDIO_ZH_DIR / mp3_name

        if mp3_path.exists() and mp3_path.stat().st_size > 5000:
            return mp3_name, mp3_path.stat().st_size

        original_url = story.get("original_audio_url")
        if original_url:
            try:
                resp = self.session.get(original_url, timeout=30)
                if resp.status_code == 200 and len(resp.content) > 5000:
                    mp3_path.write_bytes(resp.content)
                    log.info("✓ [%s] Downloaded Libsyn MP3 (%d bytes)", sid, len(resp.content))
                    return mp3_name, len(resp.content)
            except Exception as exc:
                log.warning("[%s] Libsyn download failed (%s) — falling back to Xiaoxiao Neural", sid, exc)

        # Fallback to edge-tts Xiaoxiao Neural
        text = " ".join(story.get("simplified_paragraphs", []))
        if not text:
            return None

        async def _tts():
            comm = edge_tts.Communicate(text, VOICE_ZH, rate=RATE_ZH)
            await comm.save(str(mp3_path))

        try:
            asyncio.run(_tts())
            size = mp3_path.stat().st_size
            log.info("✓ [%s] Synthesized Xiaoxiao Neural MP3 (%d bytes)", sid, size)
            return mp3_name, size
        except Exception as exc:
            log.error("✗ [%s] Failed to synthesize Mandarin MP3: %s", sid, exc)
            return None

    def run_audio_zh(self, limit: int | None = None):
        log.info("=== STAGE 5: MANDARIN AUDIO (DOWNLOAD LIBSYN / XIAOXIAO NEURAL) ===")
        m_stories = load_json(INGEST_CACHE_FILE, {})
        audio_sizes = load_json(AUDIO_SIZES_FILE, {"japanese": {}, "mandarin": {}})

        needed_sids = []
        for sid, story in m_stories.items():
            mp3_name = f"{sid}_{story['slug']}.mp3"
            mp3_path = AUDIO_ZH_DIR / mp3_name
            if not mp3_path.exists() or mp3_path.stat().st_size < 5000:
                needed_sids.append(sid)

        if limit:
            needed_sids = needed_sids[:limit]

        log.info("Stories needing Mandarin audio: %d (Concurrency: %d workers max)",
                 len(needed_sids), self.workers)

        processed = 0
        with ThreadPoolExecutor(max_workers=self.workers) as executor:
            future_to_sid = {
                executor.submit(self.download_or_synthesize_mandarin_story, sid, m_stories[sid]): sid
                for sid in needed_sids
            }
            for future in as_completed(future_to_sid):
                sid = future_to_sid[future]
                processed += 1
                try:
                    res = future.result()
                    if res:
                        mp3_name, size = res
                        audio_sizes.setdefault("mandarin", {})[mp3_name] = size
                except Exception as exc:
                    log.error("Mandarin audio failed for %s: %s", sid, exc)

        save_json(AUDIO_SIZES_FILE, audio_sizes)
        log.info("✓ Stage 5 Complete: Mandarin audio ready.")

    # -----------------------------------------------------------------------
    # STAGE 6: Dual Synchronization & Catalog Assembly
    # -----------------------------------------------------------------------
    def run_sync(self):
        log.info("=== STAGE 6: DUAL SYNCHRONIZATION ACROSS DATASETS ===")
        m_stories = load_json(INGEST_CACHE_FILE, {})
        if not m_stories:
            m_stories = load_json(MANDARIN_DETAILS_FILE, {})

        jp_stories = load_json(TRANSLATE_CACHE_FILE, {})
        if not jp_stories:
            jp_stories = load_json(JAPANESE_DETAILS_FILE, {})

        existing_all = load_json(ALL_STORIES_FILE, [])
        existing_all_map = {str(item["id"]): item for item in existing_all}

        all_stories_catalog = []
        PUB_STORIES_JP.mkdir(parents=True, exist_ok=True)
        PUB_STORIES_ZH.mkdir(parents=True, exist_ok=True)

        # Match stories common to both Mandarin and Japanese
        common_sids = sorted(
            list(set(m_stories.keys()) & set(jp_stories.keys())),
            key=lambda x: int(x),
            reverse=True,
        )

        log.info("Synchronizing %d common stories across datasets...", len(common_sids))

        for sid in common_sids:
            m_story = m_stories[sid]
            j_story = jp_stories[sid]
            slug = m_story["slug"]
            hsk, jlpt = get_hsk_and_jlpt(m_story["level"], m_story.get("hsk_tags", []))

            # Base catalog item (Mandarin & Japanese ONLY, retain existing Russian if present)
            existing_item = existing_all_map.get(sid, {})
            cat_item = {
                "id": int(sid),
                "title": m_story["title"],
                "slug": slug,
                "url": f"/story/{slug}",
                "level": m_story["level"],
                "hsk": hsk,
                "hsk_tags": m_story.get("hsk_tags", [hsk]),
                "jlpt": jlpt,
                "categories": m_story.get("categories", [m_story["level"]]),
                "tags": m_story.get("tags", []),
                "image": m_story.get("image", ""),
                "audio": {
                    "mandarin": f"/audio/mandarin/{sid}_{slug}.mp3",
                    "japanese": f"/audio/japanese/{sid}_{slug}.mp3",
                },
                "mandarin": {
                    "character_preview": m_story.get("simplified_full", "")[:120],
                    "pinyin_preview": m_story.get("pinyin_full", "")[:120],
                    "vocab_count": len(m_story.get("vocabulary", [])),
                    "para_count": len(m_story.get("simplified_paragraphs", [])),
                },
                "japanese": {
                    "title": j_story.get("japanese_title", j_story["title"]),
                    "character_preview": "".join(j_story.get("japanese_paragraphs", []))[:120],
                    "reading_preview": "".join(j_story.get("reading_paragraphs", []))[:120],
                    "vocab_count": len(j_story.get("vocabulary", [])),
                    "para_count": len(j_story.get("japanese_paragraphs", [])),
                },
            }

            # Retain legacy Russian data for original 206 stories only (do not add to new ones)
            if "russian" in existing_item and existing_item.get("russian"):
                cat_item["russian"] = existing_item["russian"]
                cat_item["audio"]["russian"] = existing_item["audio"].get("russian", "")
                cat_item["torfl"] = existing_item.get("torfl", "A1")

            all_stories_catalog.append(cat_item)

            # Dual-sync individual public story JSONs
            save_json(PUB_STORIES_ZH / f"{sid}.json", m_story)
            save_json(PUB_STORIES_JP / f"{sid}.json", j_story)

        # Save main JSON files
        save_json(ALL_STORIES_FILE, all_stories_catalog)
        save_json(MANDARIN_DETAILS_FILE, m_stories)
        save_json(JAPANESE_DETAILS_FILE, jp_stories)

        # Standalone PWA bundles
        save_json(LANG_STANDALONE_DIR / "mandarin" / "stories.json", list(m_stories.values()))
        save_json(LANG_STANDALONE_DIR / "japanese" / "stories.json", list(jp_stories.values()))

        with open(LANG_STANDALONE_DIR / "stories_mandarin.js", "w", encoding="utf-8") as f:
            f.write("window.MANDARIN_STORIES = " + json.dumps(list(m_stories.values()), ensure_ascii=False) + ";")

        with open(LANG_STANDALONE_DIR / "stories_japanese.js", "w", encoding="utf-8") as f:
            f.write("window.JAPANESE_STORIES = " + json.dumps(list(jp_stories.values()), ensure_ascii=False) + ";")

        log.info("✓ Stage 6 Complete: %d stories synchronized in all_stories.json, public/, and PWA bundles.",
                 len(all_stories_catalog))

    # -----------------------------------------------------------------------
    # STAGE 7: Cloudflare R2 Audio Synchronization
    # -----------------------------------------------------------------------
    def run_upload_r2(self, lang: str | None = None):
        import subprocess
        log.info("=== STAGE 7: UPLOADING AUDIO ASSETS TO CLOUDFLARE R2 ===")
        cmd = ["node", str(PROJECT_ROOT / "scripts" / "upload-to-r2.mjs")]
        if lang:
            cmd.append(lang)
        subprocess.run(cmd, check=True)
        log.info("✓ Cloudflare R2 Upload Complete.")

    # -----------------------------------------------------------------------
    # Continuous Auto-Batch Runner (Until All 902 Stories Complete)
    # -----------------------------------------------------------------------
    def run_continuous(self, batch_size: int = 50, upload_r2: bool = True):
        log.info("=== STARTING CONTINUOUS PIPELINE UNTIL ALL 902 STORIES ARE COMPLETE ===")
        iteration = 1
        while True:
            m_stories = load_json(INGEST_CACHE_FILE, {})
            jp_stories = load_json(TRANSLATE_CACHE_FILE, {})

            needed_sids = [sid for sid in m_stories if sid not in jp_stories or not jp_stories[sid].get("has_chunk_audio")]
            if not needed_sids:
                log.info("🎉 ALL 902 STORIES FULLY COMPLETED!")
                self.run_sync()
                if upload_r2:
                    self.run_upload_r2()
                self.print_status()
                break

            log.info("\n>>> ITERATION %d: %d stories remaining to complete. Running batch of %d... <<<",
                     iteration, len(needed_sids), batch_size)
            self.run_translate(limit=batch_size)
            self.run_chunking()
            self.run_audio_ja(limit=batch_size)
            self.run_sync()
            if upload_r2:
                try:
                    self.run_upload_r2()
                except Exception as exc:
                    log.warning("R2 upload warning: %s", exc)
            self.print_status()
            iteration += 1

    # -----------------------------------------------------------------------
    # Status Reporter
    # -----------------------------------------------------------------------
    def print_status(self):
        m_stories = load_json(INGEST_CACHE_FILE, {})
        jp_stories = load_json(TRANSLATE_CACHE_FILE, {})
        all_stories = load_json(ALL_STORIES_FILE, [])

        jp_audio_count = len(list(AUDIO_JP_DIR.glob("*.mp3")))
        zh_audio_count = len(list(AUDIO_ZH_DIR.glob("*.mp3")))

        jp_chunked = sum(1 for s in jp_stories.values() if s.get("has_chunk_audio"))

        print("\n" + "=" * 60)
        print("          POLYGLOT PIPELINE PROGRESS & STATUS")
        print("=" * 60)
        print(f"Target Total (MandarinBean Graded Readers): 902")
        print(f"Mandarin Stories Ingested:                 {len(m_stories)} / 902")
        print(f"Japanese Stories Translated & Enriched:    {len(jp_stories)} / 902")
        print(f"Japanese Stories with Nanami Audio Chunks: {jp_chunked} / 902")
        print(f"Japanese MP3 Files on Disk:                {jp_audio_count}")
        print(f"Mandarin MP3 Files on Disk:                {zh_audio_count}")
        print(f"All Stories Synchronized Catalog:          {len(all_stories)} / 902")
        print("=" * 60 + "\n")


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Polyglot Unified Production Pipeline")
    parser.add_argument("--stage", choices=["all", "continuous", "ingest", "translate", "chunk", "audio_ja", "audio_zh", "sync", "r2", "status"],
                        default="status", help="Pipeline stage to execute")
    parser.add_argument("--limit", type=int, default=None, help="Limit number of stories to process")
    parser.add_argument("--workers", type=int, default=2, help="Number of concurrent workers (max: 2)")
    parser.add_argument("--sid", nargs="+", help="Specific story IDs to process")
    parser.add_argument("--upload-r2", action="store_true", help="Upload audio files to Cloudflare R2")
    args = parser.parse_args()

    pipeline = PolyglotPipeline(workers=args.workers)

    if args.stage == "status":
        pipeline.print_status()
    elif args.stage == "continuous":
        pipeline.run_continuous(batch_size=args.limit or 50, upload_r2=args.upload_r2)
    elif args.stage == "ingest":
        pipeline.run_ingest(limit=args.limit)
        pipeline.print_status()
    elif args.stage == "translate":
        pipeline.run_translate(limit=args.limit)
        pipeline.print_status()
    elif args.stage == "chunk":
        pipeline.run_chunking()
        pipeline.print_status()
    elif args.stage == "audio_ja":
        pipeline.run_audio_ja(limit=args.limit, sids=args.sid)
        pipeline.print_status()
    elif args.stage == "audio_zh":
        pipeline.run_audio_zh(limit=args.limit)
        pipeline.print_status()
    elif args.stage == "sync":
        pipeline.run_sync()
        if args.upload_r2:
            pipeline.run_upload_r2()
        pipeline.print_status()
    elif args.stage == "r2":
        pipeline.run_upload_r2()
        pipeline.print_status()
    elif args.stage == "all":
        pipeline.run_ingest(limit=args.limit)
        pipeline.run_translate(limit=args.limit)
        pipeline.run_chunking()
        pipeline.run_audio_ja(limit=args.limit, sids=args.sid)
        pipeline.run_audio_zh(limit=args.limit)
        pipeline.run_sync()
        if args.upload_r2:
            pipeline.run_upload_r2()
        pipeline.print_status()


if __name__ == "__main__":
    main()
