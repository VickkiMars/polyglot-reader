import { useState, useEffect } from "react";
import type {
  Language,
  StoryCatalogItem,
  PlayCatalogItem,
  VocabularyItem,
  StoryProgressRecord,
  PlayProgressRecord,
  SavedVocabItem,
  VocabMasteryStatus,
  DailyActivityRecord,
  UserProgressStore,
} from "@/types";

export const PROGRESS_STORAGE_KEY = "polyglot_user_progress_v1";

export interface LevelProgressSummary {
  level: string;
  completed: number;
  inProgress: number;
  unread: number;
  total: number;
  percentage: number;
}

export interface StreakMetrics {
  currentStreak: number;
  longestStreak: number;
  activeToday: boolean;
  totalActiveDays: number;
  recentDays: DailyActivityRecord[];
}

export interface LanguageOverviewStats {
  language: Language;
  completedCount: number;
  inProgressCount: number;
  unreadCount: number;
  totalStories: number;
  overallPercentage: number;
  storyListenedSeconds: number;
  playListenedSeconds: number;
  totalListenedSeconds: number;
  learningVocabCount: number;
  masteredVocabCount: number;
  totalVocabCount: number;
  totalVocabLookups: number;
  levelBreakdown: LevelProgressSummary[];
  playsSummary: {
    rehearsedPlaysCount: number;
    completedPlaysCount: number;
    completedScenesCount: number;
    totalScenesCount: number;
  };
}

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDurationHuman(totalSeconds: number): string {
  const safeSecs = Number.isFinite(totalSeconds) && totalSeconds > 0 ? Math.floor(totalSeconds) : 0;
  if (safeSecs === 0) return "0m";
  if (safeSecs < 60) return `${safeSecs}s`;
  const totalMins = Math.floor(safeSecs / 60);
  if (totalMins < 60) {
    const remSecs = safeSecs % 60;
    return remSecs > 0 ? `${totalMins}m ${remSecs}s` : `${totalMins}m`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function createEmptyStore(): UserProgressStore {
  return {
    version: 1,
    stories: {},
    plays: {},
    vocabulary: {},
    dailyActivity: {},
  };
}

function isRecordActive(day: DailyActivityRecord | undefined): boolean {
  if (!day) return false;
  return (
    day.secondsListened > 0 ||
    day.storiesCompleted > 0 ||
    day.storiesOpened > 0 ||
    day.vocabInteracted > 0
  );
}

function parseDateKeyToUtcMidnight(dateKey: string): number {
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return NaN;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export class ProgressManager {
  private store: UserProgressStore = createEmptyStore();
  private listeners: Set<(store: UserProgressStore) => void> = new Set();
  private initialized = false;

  constructor() {
    this.loadFromStorage();
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (e) => {
        if (e.key === PROGRESS_STORAGE_KEY) {
          this.loadFromStorage();
          this.notifyListeners();
        }
      });
    }
  }

  public loadFromStorage(): void {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          this.store = {
            version: 1,
            stories: parsed.stories && typeof parsed.stories === "object" ? parsed.stories : {},
            plays: parsed.plays && typeof parsed.plays === "object" ? parsed.plays : {},
            vocabulary: parsed.vocabulary && typeof parsed.vocabulary === "object" ? parsed.vocabulary : {},
            dailyActivity: parsed.dailyActivity && typeof parsed.dailyActivity === "object" ? parsed.dailyActivity : {},
          };
          this.initialized = true;
          return;
        }
      }
    } catch (e) {
      console.warn("Failed to parse saved progress store:", e);
    }
    this.store = createEmptyStore();
    this.initialized = true;
  }

  private persistAndNotify(): void {
    this.store = {
      ...this.store,
      stories: { ...this.store.stories },
      plays: { ...this.store.plays },
      vocabulary: { ...this.store.vocabulary },
      dailyActivity: { ...this.store.dailyActivity },
    };
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(this.store));
      } catch (e) {
        console.warn("Failed to write progress store to localStorage:", e);
      }
    }
    this.notifyListeners();
  }

  private notifyListeners(): void {
    this.listeners.forEach((fn) => {
      try {
        fn(this.store);
      } catch (err) {
        console.error("Progress listener error:", err);
      }
    });
  }

  public subscribe(fn: (store: UserProgressStore) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public getStore(): UserProgressStore {
    if (!this.initialized && typeof window !== "undefined") {
      this.loadFromStorage();
    }
    return this.store;
  }

  private ensureDailyRecord(dateKey: string = getLocalDateKey()): DailyActivityRecord {
    const existing = this.store.dailyActivity[dateKey];
    if (existing) {
      const copy = { ...existing };
      this.store.dailyActivity[dateKey] = copy;
      return copy;
    }
    const fresh: DailyActivityRecord = {
      date: dateKey,
      secondsListened: 0,
      storiesCompleted: 0,
      storiesOpened: 0,
      vocabInteracted: 0,
    };
    this.store.dailyActivity[dateKey] = fresh;
    return fresh;
  }

  public getStoryKey(language: Language, storyId: number): string {
    return `${language}:${storyId}`;
  }

  public getStoryProgress(language: Language, storyId: number): StoryProgressRecord | undefined {
    return this.store.stories[this.getStoryKey(language, storyId)];
  }

  /**
   * Record that a story was opened in the reader.
   * Transitions unread -> in_progress (min 5%) and increments today's storiesOpened.
   */
  public markStoryOpened(
    language: Language,
    storyId: number,
    dateOverride?: string
  ): StoryProgressRecord {
    const key = this.getStoryKey(language, storyId);
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const daily = this.ensureDailyRecord(dateKey);
    daily.storiesOpened += 1;

    const existing = this.store.stories[key];
    if (!existing) {
      const created: StoryProgressRecord = {
        storyId,
        language,
        status: "in_progress",
        lastAudioPosition: 0,
        audioDuration: 0,
        completionPercentage: 5,
        listenedSeconds: 0,
        timesCompleted: 0,
        firstOpenedAt: nowIso,
        lastAccessedAt: nowIso,
      };
      this.store.stories[key] = created;
      this.persistAndNotify();
      return created;
    }

    const updated: StoryProgressRecord = {
      ...existing,
      status: existing.status === "completed" ? "completed" : "in_progress",
      completionPercentage:
        existing.status === "completed"
          ? 100
          : Math.max(existing.completionPercentage || 0, 5),
      lastAccessedAt: nowIso,
    };
    this.store.stories[key] = updated;
    this.persistAndNotify();
    return updated;
  }

  /**
   * Update audio playback position and cumulative listening time.
   * Automatically marks the story completed when currentTime / duration >= 0.95 (for valid duration > 0).
   */
  public updateAudioProgress(
    language: Language,
    storyId: number,
    currentTime: number,
    duration: number,
    deltaListenedSeconds: number = 0,
    dateOverride?: string
  ): StoryProgressRecord {
    const key = this.getStoryKey(language, storyId);
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();

    const validDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    const validCurrent = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    const validDelta =
      Number.isFinite(deltaListenedSeconds) && deltaListenedSeconds > 0
        ? deltaListenedSeconds
        : 0;

    const existing = this.store.stories[key];
    const base: StoryProgressRecord = existing
      ? { ...existing }
      : {
          storyId,
          language,
          status: "in_progress",
          lastAudioPosition: 0,
          audioDuration: 0,
          completionPercentage: 5,
          listenedSeconds: 0,
          timesCompleted: 0,
          firstOpenedAt: nowIso,
          lastAccessedAt: nowIso,
        };

    base.lastAccessedAt = nowIso;
    if (validDuration > 0) {
      base.audioDuration = validDuration;
      base.lastAudioPosition = Math.min(validCurrent, validDuration);
    } else if (validCurrent > 0) {
      base.lastAudioPosition = validCurrent;
    }

    if (validDelta > 0) {
      base.listenedSeconds = Math.round((base.listenedSeconds + validDelta) * 10) / 10;
      const daily = this.ensureDailyRecord(dateKey);
      daily.secondsListened = Math.round((daily.secondsListened + validDelta) * 10) / 10;
    }

    if (validDuration > 0) {
      const ratio = Math.min(1, Math.max(0, validCurrent / validDuration));
      const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));

      if (ratio >= 0.95) {
        if (base.status !== "completed") {
          base.status = "completed";
          base.timesCompleted += 1;
          base.completedAt = nowIso;
          const daily = this.ensureDailyRecord(dateKey);
          daily.storiesCompleted += 1;
        }
        base.completionPercentage = 100;
      } else if (base.status === "completed") {
        base.completionPercentage = 100;
      } else {
        base.status = "in_progress";
        base.completionPercentage = Math.max(base.completionPercentage || 5, pct);
      }
    } else {
      base.completionPercentage = Math.min(
        100,
        Math.max(0, Number.isFinite(base.completionPercentage) ? base.completionPercentage : 5)
      );
    }

    this.store.stories[key] = base;
    this.persistAndNotify();
    return base;
  }

  /**
   * Manually toggle or force story completion status.
   */
  public toggleStoryCompleted(
    language: Language,
    storyId: number,
    forceCompleted?: boolean,
    dateOverride?: string
  ): StoryProgressRecord {
    const key = this.getStoryKey(language, storyId);
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const existing = this.store.stories[key];

    const targetCompleted =
      forceCompleted !== undefined ? forceCompleted : existing?.status !== "completed";

    if (targetCompleted) {
      const wasCompleted = existing?.status === "completed";
      const updated: StoryProgressRecord = {
        storyId,
        language,
        status: "completed",
        lastAudioPosition: existing?.lastAudioPosition || 0,
        audioDuration: existing?.audioDuration || 0,
        completionPercentage: 100,
        listenedSeconds: existing?.listenedSeconds || 0,
        timesCompleted: (existing?.timesCompleted || 0) + (wasCompleted ? 0 : 1),
        firstOpenedAt: existing?.firstOpenedAt || nowIso,
        lastAccessedAt: nowIso,
        completedAt: nowIso,
      };
      if (!wasCompleted) {
        const daily = this.ensureDailyRecord(dateKey);
        daily.storiesCompleted += 1;
      }
      this.store.stories[key] = updated;
      this.persistAndNotify();
      return updated;
    } else {
      const partialPct =
        existing && existing.audioDuration > 0
          ? Math.min(90, Math.max(10, Math.round((existing.lastAudioPosition / existing.audioDuration) * 100)))
          : 10;
      const updated: StoryProgressRecord = {
        storyId,
        language,
        status: "in_progress",
        lastAudioPosition: existing?.lastAudioPosition || 0,
        audioDuration: existing?.audioDuration || 0,
        completionPercentage: partialPct,
        listenedSeconds: existing?.listenedSeconds || 0,
        timesCompleted: existing?.timesCompleted || 0,
        firstOpenedAt: existing?.firstOpenedAt || nowIso,
        lastAccessedAt: nowIso,
        completedAt: undefined,
      };
      this.store.stories[key] = updated;
      this.persistAndNotify();
      return updated;
    }
  }

  /**
   * Record theatrical play rehearsal time and optional scene completion.
   */
  public recordPlayProgress(
    playId: string,
    totalScenes: number,
    sceneNumber: number,
    deltaListenedSeconds: number = 0,
    markSceneCompleted: boolean = false,
    dateOverride?: string
  ): PlayProgressRecord {
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const validDelta =
      Number.isFinite(deltaListenedSeconds) && deltaListenedSeconds > 0
        ? deltaListenedSeconds
        : 0;

    const existing = this.store.plays[playId];
    const completedScenesSet = new Set<number>(existing?.completedScenes || []);
    if (markSceneCompleted && sceneNumber > 0) {
      completedScenesSet.add(sceneNumber);
    }

    const updated: PlayProgressRecord = {
      playId,
      completedScenes: Array.from(completedScenesSet).sort((a, b) => a - b),
      totalScenes: Math.max(1, totalScenes || existing?.totalScenes || 1),
      listenedSeconds: Math.round(((existing?.listenedSeconds || 0) + validDelta) * 10) / 10,
      lastSceneIndex: Math.max(0, sceneNumber - 1),
      lastAccessedAt: nowIso,
    };

    if (validDelta > 0) {
      const daily = this.ensureDailyRecord(dateKey);
      daily.secondsListened = Math.round((daily.secondsListened + validDelta) * 10) / 10;
    }

    this.store.plays[playId] = updated;
    this.persistAndNotify();
    return updated;
  }

  /**
   * Toggle completion of a specific play scene.
   */
  public togglePlaySceneCompleted(
    playId: string,
    totalScenes: number,
    sceneNumber: number,
    dateOverride?: string
  ): PlayProgressRecord {
    const existing = this.store.plays[playId];
    const completedScenesSet = new Set<number>(existing?.completedScenes || []);
    if (completedScenesSet.has(sceneNumber)) {
      completedScenesSet.delete(sceneNumber);
    } else {
      completedScenesSet.add(sceneNumber);
      const daily = this.ensureDailyRecord(dateOverride || getLocalDateKey());
      daily.storiesCompleted += 1;
    }

    const updated: PlayProgressRecord = {
      playId,
      completedScenes: Array.from(completedScenesSet).sort((a, b) => a - b),
      totalScenes: Math.max(1, totalScenes || existing?.totalScenes || 1),
      listenedSeconds: existing?.listenedSeconds || 0,
      lastSceneIndex: Math.max(0, sceneNumber - 1),
      lastAccessedAt: new Date().toISOString(),
    };
    this.store.plays[playId] = updated;
    this.persistAndNotify();
    return updated;
  }

  public getPlayProgress(playId: string): PlayProgressRecord | undefined {
    return this.store.plays[playId];
  }

  public getVocabKey(language: Language, word: string): string {
    return `${language}:${word.trim()}`;
  }

  public getVocabItem(language: Language, word: string): SavedVocabItem | undefined {
    if (!word || !word.trim()) return undefined;
    return this.store.vocabulary[this.getVocabKey(language, word)];
  }

  /**
   * Automatically log a word lookup from the reader tooltip.
   * Preserves 'mastered' status if the word was already mastered (AC-2.2).
   */
  public recordVocabLookup(
    language: Language,
    item: {
      word: string;
      pinyin?: string;
      reading?: string;
      translation: string;
      level?: string;
    },
    storyId?: number,
    storyTitle?: string,
    dateOverride?: string
  ): SavedVocabItem | null {
    const cleanWord = item?.word?.trim();
    if (!cleanWord) return null;

    const key = this.getVocabKey(language, cleanWord);
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const daily = this.ensureDailyRecord(dateKey);
    daily.vocabInteracted += 1;

    const existing = this.store.vocabulary[key];
    if (existing) {
      const updated: SavedVocabItem = {
        ...existing,
        pinyin: item.pinyin || existing.pinyin,
        reading: item.reading || existing.reading,
        translation: item.translation || existing.translation,
        level: item.level || existing.level,
        storyId: storyId ?? existing.storyId,
        storyTitle: storyTitle || existing.storyTitle,
        lookupCount: existing.lookupCount + 1,
        lastReviewedAt: nowIso,
      };
      this.store.vocabulary[key] = updated;
      this.persistAndNotify();
      return updated;
    }

    const created: SavedVocabItem = {
      key,
      word: cleanWord,
      language,
      pinyin: item.pinyin,
      reading: item.reading,
      translation: item.translation || "",
      level: item.level,
      status: "learning",
      lookupCount: 1,
      storyId,
      storyTitle,
      firstSeenAt: nowIso,
      lastReviewedAt: nowIso,
    };
    this.store.vocabulary[key] = created;
    this.persistAndNotify();
    return created;
  }

  /**
   * Set a vocabulary item's mastery status ('learning', 'mastered', or null to remove).
   */
  public setVocabMastery(
    language: Language,
    item: {
      word: string;
      pinyin?: string;
      reading?: string;
      translation: string;
      level?: string;
    },
    status: VocabMasteryStatus | null,
    storyId?: number,
    storyTitle?: string,
    dateOverride?: string
  ): SavedVocabItem | null {
    const cleanWord = item?.word?.trim();
    if (!cleanWord) return null;

    const key = this.getVocabKey(language, cleanWord);
    if (status === null) {
      if (this.store.vocabulary[key]) {
        delete this.store.vocabulary[key];
        this.persistAndNotify();
      }
      return null;
    }

    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const daily = this.ensureDailyRecord(dateKey);
    daily.vocabInteracted += 1;

    const existing = this.store.vocabulary[key];
    const updated: SavedVocabItem = {
      key,
      word: cleanWord,
      language,
      pinyin: item.pinyin || existing?.pinyin,
      reading: item.reading || existing?.reading,
      translation: item.translation || existing?.translation || "",
      level: item.level || existing?.level,
      status,
      lookupCount: existing?.lookupCount || 1,
      storyId: storyId ?? existing?.storyId,
      storyTitle: storyTitle || existing?.storyTitle,
      firstSeenAt: existing?.firstSeenAt || nowIso,
      lastReviewedAt: nowIso,
    };

    this.store.vocabulary[key] = updated;
    this.persistAndNotify();
    return updated;
  }

  /**
   * Bulk-mark all vocabulary items in a story as mastered.
   */
  public markStoryVocabMastered(
    language: Language,
    vocabList: VocabularyItem[],
    storyId: number,
    storyTitle: string,
    dateOverride?: string
  ): number {
    if (!Array.isArray(vocabList) || vocabList.length === 0) return 0;
    const nowIso = new Date().toISOString();
    const dateKey = dateOverride || getLocalDateKey();
    const daily = this.ensureDailyRecord(dateKey);

    let count = 0;
    for (const v of vocabList) {
      const rawWord = v.word || (v as unknown as { word_simplified?: string }).word_simplified || "";
      const cleanWord = rawWord.trim();
      if (!cleanWord) continue;

      const key = this.getVocabKey(language, cleanWord);
      const existing = this.store.vocabulary[key];
      const level =
        language === "russian"
          ? v.torfl
            ? `ТРКИ ${v.torfl}`
            : v.hsk
            ? `ТРКИ ${v.hsk}`
            : undefined
          : language === "japanese"
          ? v.jlpt
            ? `JLPT ${v.jlpt}`
            : undefined
          : v.hsk;

      this.store.vocabulary[key] = {
        key,
        word: cleanWord,
        language,
        pinyin: v.pinyin || v.reading || existing?.pinyin,
        reading: v.reading || v.pinyin || existing?.reading,
        translation: v.translation || existing?.translation || "",
        level: level || existing?.level,
        status: "mastered",
        lookupCount: existing?.lookupCount || 1,
        storyId: storyId ?? existing?.storyId,
        storyTitle: storyTitle || existing?.storyTitle,
        firstSeenAt: existing?.firstSeenAt || nowIso,
        lastReviewedAt: nowIso,
      };
      count++;
    }

    if (count > 0) {
      daily.vocabInteracted += count;
      this.persistAndNotify();
    }
    return count;
  }

  /**
   * Compute current streak, longest streak, and 14-day recent activity window.
   */
  public getStreakMetrics(
    referenceDate: Date = new Date(),
    storeOverride: UserProgressStore = this.store
  ): StreakMetrics {
    const todayKey = getLocalDateKey(referenceDate);
    const yesterdayDate = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - 1);
    const yesterdayKey = getLocalDateKey(yesterdayDate);

    const activeDateKeys = Object.keys(storeOverride.dailyActivity)
      .filter((k) => isRecordActive(storeOverride.dailyActivity[k]))
      .sort();

    const activeSet = new Set(activeDateKeys);
    const activeToday = activeSet.has(todayKey);

    // Calculate longest streak across all historical active days
    let longestStreak = 0;
    let run = 0;
    let prevUtc: number | null = null;
    for (const dateKey of activeDateKeys) {
      const currUtc = parseDateKeyToUtcMidnight(dateKey);
      if (isNaN(currUtc)) continue;
      if (prevUtc !== null && Math.round((currUtc - prevUtc) / 86400000) === 1) {
        run += 1;
      } else {
        run = 1;
      }
      if (run > longestStreak) {
        longestStreak = run;
      }
      prevUtc = currUtc;
    }

    // Calculate current streak ending today or yesterday
    let currentStreak = 0;
    let cursorDate: Date | null = null;
    if (activeToday) {
      cursorDate = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
    } else if (activeSet.has(yesterdayKey)) {
      cursorDate = yesterdayDate;
    }

    while (cursorDate) {
      const k = getLocalDateKey(cursorDate);
      if (activeSet.has(k)) {
        currentStreak += 1;
        cursorDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate() - 1);
      } else {
        break;
      }
    }

    // Build 14-day window ending today (chronological order: oldest -> today)
    const recentDays: DailyActivityRecord[] = [];
    for (let offset = 13; offset >= 0; offset--) {
      const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - offset);
      const k = getLocalDateKey(d);
      const rec = storeOverride.dailyActivity[k];
      recentDays.push(
        rec
          ? { ...rec }
          : {
              date: k,
              secondsListened: 0,
              storiesCompleted: 0,
              storiesOpened: 0,
              vocabInteracted: 0,
            }
      );
    }

    return {
      currentStreak,
      longestStreak,
      activeToday,
      totalActiveDays: activeDateKeys.length,
      recentDays,
    };
  }

  /**
   * Compute full language overview statistics including proficiency level breakdown.
   */
  public getLanguageOverview(
    language: Language,
    storiesCatalog: StoryCatalogItem[],
    playsCatalog: PlayCatalogItem[] = [],
    storeOverride: UserProgressStore = this.store
  ): LanguageOverviewStats {
    let completedCount = 0;
    let inProgressCount = 0;
    let storyListenedSeconds = 0;

    for (const story of storiesCatalog) {
      const rec = storeOverride.stories[this.getStoryKey(language, story.id)];
      if (rec) {
        storyListenedSeconds += rec.listenedSeconds || 0;
        if (rec.status === "completed") {
          completedCount += 1;
        } else if (rec.status === "in_progress") {
          inProgressCount += 1;
        }
      }
    }

    const totalStories = storiesCatalog.length;
    const unreadCount = Math.max(0, totalStories - completedCount - inProgressCount);
    const overallPercentage =
      totalStories > 0 ? Math.min(100, Math.round((completedCount / totalStories) * 100)) : 0;

    // Proficiency levels per language track
    const levelLabels =
      language === "mandarin"
        ? ["HSK1", "HSK2", "HSK3", "HSK4", "HSK5", "HSK6"]
        : language === "japanese"
        ? ["N5", "N4", "N3", "N2", "N1"]
        : ["A1", "A2", "B1", "B2", "C1", "C2"];

    const levelBreakdown: LevelProgressSummary[] = levelLabels.map((lvl) => {
      const lowerLvl = lvl.toLowerCase();
      const matchingStories = storiesCatalog.filter((story) => {
        if (language === "mandarin") {
          return (
            story.hsk_tags?.some((t) => t.toLowerCase().includes(lowerLvl)) ||
            story.hsk?.toLowerCase().replace(/\s+/g, "") === lowerLvl
          );
        }
        if (language === "japanese") {
          return story.jlpt?.toLowerCase() === lowerLvl;
        }
        return (
          story.torfl?.toLowerCase() === lowerLvl ||
          story.hsk_tags?.some((t) => t.toLowerCase() === lowerLvl)
        );
      });

      let lvlCompleted = 0;
      let lvlInProgress = 0;
      for (const s of matchingStories) {
        const rec = storeOverride.stories[this.getStoryKey(language, s.id)];
        if (rec?.status === "completed") lvlCompleted += 1;
        else if (rec?.status === "in_progress") lvlInProgress += 1;
      }
      const lvlTotal = matchingStories.length;
      const lvlUnread = Math.max(0, lvlTotal - lvlCompleted - lvlInProgress);
      const percentage = lvlTotal > 0 ? Math.min(100, Math.round((lvlCompleted / lvlTotal) * 100)) : 0;

      return {
        level: lvl,
        completed: lvlCompleted,
        inProgress: lvlInProgress,
        unread: lvlUnread,
        total: lvlTotal,
        percentage,
      };
    });

    // Vocabulary stats for language
    let learningVocabCount = 0;
    let masteredVocabCount = 0;
    let totalVocabLookups = 0;

    for (const item of Object.values(storeOverride.vocabulary)) {
      if (item.language !== language) continue;
      totalVocabLookups += item.lookupCount || 1;
      if (item.status === "mastered") {
        masteredVocabCount += 1;
      } else {
        learningVocabCount += 1;
      }
    }

    // Play rehearsal stats (applicable to Japanese track)
    let playListenedSeconds = 0;
    let rehearsedPlaysCount = 0;
    let completedPlaysCount = 0;
    let completedScenesCount = 0;
    const totalScenesCount = playsCatalog.reduce((acc, p) => acc + (p.scene_count || 0), 0);

    if (language === "japanese") {
      for (const play of playsCatalog) {
        const pRec = storeOverride.plays[play.id];
        if (pRec) {
          playListenedSeconds += pRec.listenedSeconds || 0;
          if (pRec.listenedSeconds > 0 || pRec.completedScenes.length > 0) {
            rehearsedPlaysCount += 1;
          }
          completedScenesCount += pRec.completedScenes.length;
          if (play.scene_count > 0 && pRec.completedScenes.length >= play.scene_count) {
            completedPlaysCount += 1;
          }
        }
      }
    }

    return {
      language,
      completedCount,
      inProgressCount,
      unreadCount,
      totalStories,
      overallPercentage,
      storyListenedSeconds: Math.round(storyListenedSeconds),
      playListenedSeconds: Math.round(playListenedSeconds),
      totalListenedSeconds: Math.round(storyListenedSeconds + playListenedSeconds),
      learningVocabCount,
      masteredVocabCount,
      totalVocabCount: learningVocabCount + masteredVocabCount,
      totalVocabLookups,
      levelBreakdown,
      playsSummary: {
        rehearsedPlaysCount,
        completedPlaysCount,
        completedScenesCount,
        totalScenesCount,
      },
    };
  }

  /**
   * Export entire progress store as formatted JSON string.
   */
  public exportJson(): string {
    return JSON.stringify(this.store, null, 2);
  }

  /**
   * Validate and import a JSON progress backup without corrupting state on invalid input.
   */
  public importJson(rawJson: string): { success: boolean; error?: string } {
    if (!rawJson || typeof rawJson !== "string") {
      return { success: false, error: "Empty backup payload." };
    }
    try {
      const parsed = JSON.parse(rawJson);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        typeof parsed.stories !== "object" ||
        parsed.stories === null ||
        Array.isArray(parsed.stories) ||
        typeof parsed.vocabulary !== "object" ||
        parsed.vocabulary === null ||
        Array.isArray(parsed.vocabulary) ||
        typeof parsed.dailyActivity !== "object" ||
        parsed.dailyActivity === null ||
        Array.isArray(parsed.dailyActivity)
      ) {
        return {
          success: false,
          error: "Invalid backup schema: expected stories, vocabulary, and dailyActivity maps.",
        };
      }

      this.store = {
        version: 1,
        stories: parsed.stories,
        plays: parsed.plays && typeof parsed.plays === "object" && !Array.isArray(parsed.plays) ? parsed.plays : {},
        vocabulary: parsed.vocabulary,
        dailyActivity: parsed.dailyActivity,
      };
      this.persistAndNotify();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Malformed JSON string.";
      return { success: false, error: msg };
    }
  }

  /**
   * Reset all progress (used for testing or user-initiated reset).
   */
  public resetAll(): void {
    this.store = createEmptyStore();
    this.persistAndNotify();
  }
}

export const progressManager = new ProgressManager();

export function useProgressStore(): UserProgressStore {
  // Start with an empty store so SSR and initial client hydration render identically,
  // then hydrate from localStorage inside useEffect.
  const [store, setStore] = useState<UserProgressStore>(() => createEmptyStore());

  useEffect(() => {
    setStore(progressManager.getStore());
    return progressManager.subscribe((updated) => {
      setStore(updated);
    });
  }, []);

  return store;
}
