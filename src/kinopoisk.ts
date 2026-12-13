// Minimal client for the Kinopoisk Unofficial API (https://kinopoiskapiunofficial.tech).
// The API key is passed in from the Worker's environment; it is never hard-coded.

const BASE_URL = "https://kinopoiskapiunofficial.tech";

export class KinopoiskError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "KinopoiskError";
  }
}

type Named<K extends string> = Record<K, string>;

export interface FilmSummary {
  kinopoisk_id: number;
  imdb_id: string | null;
  title_ru: string | null;
  title_en: string | null;
  title_original: string | null;
  year: number | null;
  type: string | null;
  genres: string[];
  countries: string[];
  rating_kinopoisk: number | null;
  rating_imdb: number | null;
  kinopoisk_url: string;
  imdb_url: string | null;
}

export interface FilmDetails extends FilmSummary {
  slogan: string | null;
  short_description: string | null;
  description: string | null;
  length_minutes: number | null;
  age_limit: string | null;
  rating_kinopoisk_votes: number | null;
  rating_imdb_votes: number | null;
  poster_url: string | null;
  start_year: number | null;
  end_year: number | null;
  completed: boolean | null;
}

export interface SearchResult {
  total: number | null;
  pages: number | null;
  page: number;
  films: FilmSummary[];
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const kpUrl = (id: number) => `https://www.kinopoisk.ru/film/${id}/`;
const imdbUrl = (id: string | null | undefined) => (id ? `https://www.imdb.com/title/${id}/` : null);

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && !v.includes("%")) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function names<K extends string>(list: unknown, key: K): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((x) => (x && typeof x === "object" ? (x as Named<K>)[key] : undefined))
    .filter((x): x is string => typeof x === "string" && x !== "");
}

/** "1:52" -> 112, "112" -> 112 */
function lengthMinutes(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  const m = v.match(/^(\d+):(\d{2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return num(v);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw API JSON
type Raw = any;

function summaryFromV22(f: Raw): FilmSummary {
  const id = Number(f.kinopoiskId);
  return {
    kinopoisk_id: id,
    imdb_id: str(f.imdbId),
    title_ru: str(f.nameRu),
    title_en: str(f.nameEn),
    title_original: str(f.nameOriginal),
    year: num(f.year),
    type: str(f.type),
    genres: names(f.genres, "genre"),
    countries: names(f.countries, "country"),
    rating_kinopoisk: num(f.ratingKinopoisk),
    rating_imdb: num(f.ratingImdb),
    kinopoisk_url: kpUrl(id),
    imdb_url: imdbUrl(f.imdbId),
  };
}

function summaryFromKeywordSearch(f: Raw): FilmSummary {
  const id = Number(f.filmId ?? f.kinopoiskId);
  return {
    kinopoisk_id: id,
    imdb_id: null, // this endpoint does not return it; use get_film for it
    title_ru: str(f.nameRu),
    title_en: str(f.nameEn),
    title_original: null,
    year: num(f.year),
    type: str(f.type),
    genres: names(f.genres, "genre"),
    countries: names(f.countries, "country"),
    rating_kinopoisk: num(f.rating),
    rating_imdb: null,
    kinopoisk_url: kpUrl(id),
    imdb_url: null,
  };
}

export class KinopoiskClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = (i, init) => fetch(i, init),
  ) {
    if (!apiKey) throw new KinopoiskError("KINOPOISK_API_KEY is not set on the server.");
  }

  private async get(path: string, params: Record<string, string | number | undefined> = {}): Promise<Raw> {
    const url = new URL(path, BASE_URL);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const res = await this.fetchImpl(url.toString(), {
      headers: { "X-API-KEY": this.apiKey, "Content-Type": "application/json" },
    });
    if (!res.ok) {
      const messages: Record<number, string> = {
        401: "Kinopoisk rejected the API key (401). Check KINOPOISK_API_KEY.",
        402: "The Kinopoisk API daily request limit is used up (402). Try again tomorrow.",
        404: "Kinopoisk has no film with that id (404).",
        429: "Too many requests to Kinopoisk right now (429). Try again in a moment.",
      };
      throw new KinopoiskError(messages[res.status] ?? `Kinopoisk API error ${res.status}.`, res.status);
    }
    return res.json();
  }

  /** Fuzzy search by title or keywords, ranked by Kinopoisk. */
  async searchByKeyword(keyword: string, page = 1): Promise<SearchResult> {
    const data = await this.get("/api/v2.1/films/search-by-keyword", { keyword, page });
    return {
      total: num(data.searchFilmsCountResult),
      pages: num(data.pagesCount),
      page,
      films: Array.isArray(data.films) ? data.films.map(summaryFromKeywordSearch) : [],
    };
  }

  /** Filtered search (year range, type, order). */
  async searchFiltered(opts: {
    keyword?: string;
    yearFrom?: number;
    yearTo?: number;
    type?: string;
    order?: string;
    imdbId?: string;
    page?: number;
  }): Promise<SearchResult> {
    const page = opts.page ?? 1;
    const data = await this.get("/api/v2.2/films", {
      keyword: opts.keyword,
      yearFrom: opts.yearFrom,
      yearTo: opts.yearTo,
      type: opts.type,
      order: opts.order,
      imdbId: opts.imdbId,
      page,
    });
    return {
      total: num(data.total),
      pages: num(data.totalPages),
      page,
      films: Array.isArray(data.items) ? data.items.map(summaryFromV22) : [],
    };
  }

  async getFilm(id: number): Promise<FilmDetails> {
    const f = await this.get(`/api/v2.2/films/${id}`);
    const base = summaryFromV22(f);
    return {
      ...base,
      kinopoisk_url: str(f.webUrl) ?? base.kinopoisk_url,
      slogan: str(f.slogan),
      short_description: str(f.shortDescription),
      description: str(f.description),
      length_minutes: lengthMinutes(f.filmLength),
      age_limit: str(f.ratingAgeLimits)?.replace(/^age/, "") ?? null,
      rating_kinopoisk_votes: num(f.ratingKinopoiskVoteCount),
      rating_imdb_votes: num(f.ratingImdbVoteCount),
      poster_url: str(f.posterUrl),
      start_year: num(f.startYear),
      end_year: num(f.endYear),
      completed: typeof f.completed === "boolean" ? f.completed : null,
    };
  }
}
