export type Language = "mandarin" | "japanese" | "russian";

export interface StoryCatalogItem {
  id: number;
  title: string;
  slug: string;
  url: string;
  level: string;
  hsk: string;
  hsk_tags: string[];
  jlpt: string;
  torfl?: string;
  categories: string[];
  tags: string[];
  image: string;
  audio: {
    mandarin: string;
    japanese: string;
    russian?: string;
  };
  mandarin: {
    character_preview: string;
    pinyin_preview: string;
    vocab_count: number;
    para_count: number;
  };
  japanese: {
    title: string;
    character_preview: string;
    reading_preview: string;
    vocab_count: number;
    para_count: number;
  };
  russian?: {
    title: string;
    character_preview: string;
    reading_preview: string;
    vocab_count: number;
    para_count: number;
  };
}

export interface VocabularyItem {
  word: string;
  pinyin?: string;
  reading?: string;
  translation: string;
  hsk?: string;
  jlpt?: string;
  torfl?: string;
  lemma?: string;
  grammar?: string;
}

export interface StoryChunk {
  id: string;
  chunk_index: number;
  paragraph_index: number;
  sentence_index: number;
  text: string;
  text_en: string;
  ruby: string;
  reading?: string;
  romaji?: string;
  transliteration?: string;
  start: number;
  end: number;
  duration: number;
  vocab_ids?: string[];
}

export interface StoryDetail {
  id: number;
  title: string;
  japanese_title?: string;
  russian_title?: string;
  level: string;
  torfl_level?: string;
  hsk_tags: string[];
  slug: string;
  audio_url: string;
  english_paragraphs: string[];
  english_full: string;
  simplified_paragraphs?: string[];
  traditional_paragraphs?: string[];
  pinyin_paragraphs?: string[];
  japanese_paragraphs?: string[];
  reading_paragraphs?: string[];
  russian_paragraphs?: string[];
  ruby_paragraphs?: string[];
  chunks?: StoryChunk[];
  total_chunks?: number;
  audio_duration?: number;
  has_chunk_audio?: boolean;
  vocabulary: VocabularyItem[];
}

export type ProgressFilterStatus = "all" | "unread" | "in_progress" | "completed";

export interface FilterState {
  search: string;
  level: string;
  language: Language;
  selectedHsk: string[];
  selectedJlpt: string[];
  selectedTorfl: string[];
  audioOnly: boolean;
  progressStatus?: ProgressFilterStatus;
}

export interface PlayChunk {
  id: string;
  chunk_index: number;
  type: "dialogue" | "stage_direction";
  speaker: string;
  speaker_en: string;
  direction_ja: string;
  direction_en: string;
  text_ja: string;
  text_en: string;
  ruby: string;
  romaji?: string;
  ruby_romaji?: string;
  start: number;
  end: number;
  duration: number;
}

export interface PlayScene {
  id: number;
  scene_number: number;
  title_ja: string;
  title_en: string;
  description_ja: string;
  description_en: string;
  audio_url: string;
  duration: number;
  chunk_count: number;
  dialogue_count: number;
  chunks: PlayChunk[];
}

export interface PlayCharacter {
  name_ja: string;
  name_en: string;
  role_description: string;
  voice: string;
  gender: string;
}

export interface PlayMetadata {
  id: string;
  title_ja: string;
  title_en: string;
  author_ja: string;
  author_en: string;
  year: number;
  jlpt_level: string;
  category: string;
  characters: PlayCharacter[];
  setting: {
    time_ja: string;
    time_en: string;
    place_ja: string;
    place_en: string;
  };
  synopsis_en: string;
  synopsis_ja: string;
  total_scenes: number;
  total_lines: number;
  scenes: PlayScene[];
}

export interface PlayCatalogItem {
  id: string;
  title_ja: string;
  title_en: string;
  author_ja: string;
  author_en: string;
  year: number;
  jlpt_level: string;
  scene_count: number;
  total_chunks: number;
  total_duration: number;
  cover_image: string;
  summary: string;
}

export type StoryProgressStatus = "unread" | "in_progress" | "completed";

export interface StoryProgressRecord {
  storyId: number;
  language: Language;
  status: StoryProgressStatus;
  lastAudioPosition: number;
  audioDuration: number;
  completionPercentage: number;
  listenedSeconds: number;
  timesCompleted: number;
  firstOpenedAt: string;
  lastAccessedAt: string;
  completedAt?: string;
}

export interface PlayProgressRecord {
  playId: string;
  completedScenes: number[];
  totalScenes: number;
  listenedSeconds: number;
  lastSceneIndex: number;
  lastAccessedAt: string;
}

export type VocabMasteryStatus = "learning" | "mastered";

export interface SavedVocabItem {
  key: string;
  word: string;
  language: Language;
  pinyin?: string;
  reading?: string;
  translation: string;
  level?: string;
  status: VocabMasteryStatus;
  lookupCount: number;
  storyId?: number;
  storyTitle?: string;
  firstSeenAt: string;
  lastReviewedAt: string;
}

export interface DailyActivityRecord {
  date: string;
  secondsListened: number;
  storiesCompleted: number;
  storiesOpened: number;
  vocabInteracted: number;
}

export interface UserProgressStore {
  version: number;
  stories: Record<string, StoryProgressRecord>;
  plays: Record<string, PlayProgressRecord>;
  vocabulary: Record<string, SavedVocabItem>;
  dailyActivity: Record<string, DailyActivityRecord>;
}


