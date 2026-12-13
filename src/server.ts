import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { KinopoiskClient, KinopoiskError } from "./kinopoisk.js";

const FILM_TYPES = ["FILM", "TV_SERIES", "MINI_SERIES", "TV_SHOW", "ALL"] as const;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown) {
  const message =
    err instanceof KinopoiskError ? err.message : `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/** Builds a fresh MCP server with the Kinopoisk tools. One per request (stateless). */
export function buildServer(client: KinopoiskClient): McpServer {
  const server = new McpServer({ name: "kinopoisk", version: "1.0.0" });

  server.registerTool(
    "search_films",
    {
      title: "Search films on Kinopoisk",
      description:
        "Search Kinopoisk for films and series by title or keywords (Russian or English). " +
        "Optionally narrow by release year range or type. Returns Kinopoisk ids, titles, year, " +
        "genres, ratings and links. Use get_film with a kinopoisk_id for the full card.",
      inputSchema: {
        query: z.string().min(1).describe("Title or keywords, e.g. 'Брат' or 'Interstellar'"),
        year_from: z.number().int().min(1888).max(2100).optional().describe("Earliest release year"),
        year_to: z.number().int().min(1888).max(2100).optional().describe("Latest release year"),
        type: z.enum(FILM_TYPES).optional().describe("Limit to films, series, etc."),
        page: z.number().int().min(1).max(50).optional().describe("Results page, 1-based"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, year_from, year_to, type, page }) => {
      try {
        const filtered = year_from !== undefined || year_to !== undefined || (type && type !== "ALL");
        const result = filtered
          ? await client.searchFiltered({ keyword: query, yearFrom: year_from, yearTo: year_to, type, page, order: "NUM_VOTE" })
          : await client.searchByKeyword(query, page ?? 1);
        return ok(result);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_film",
    {
      title: "Get a film's details from Kinopoisk",
      description:
        "Full details for one film or series by its Kinopoisk id: titles (ru/en/original), year, length, " +
        "Kinopoisk and IMDb ratings with vote counts, genres, countries, age limit, slogan, description, " +
        "and Kinopoisk/IMDb ids and links. The id is the number in a kinopoisk.ru/film/<id>/ link.",
      inputSchema: {
        kinopoisk_id: z.number().int().positive().describe("Kinopoisk film id, e.g. 41519"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ kinopoisk_id }) => {
      try {
        return ok(await client.getFilm(kinopoisk_id));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "find_by_imdb_id",
    {
      title: "Find a Kinopoisk film by IMDb id",
      description: "Look up the Kinopoisk entry for an IMDb id such as tt0816692.",
      inputSchema: {
        imdb_id: z.string().regex(/^tt\d{5,10}$/).describe("IMDb id, e.g. tt0816692"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ imdb_id }) => {
      try {
        return ok(await client.searchFiltered({ imdbId: imdb_id }));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
