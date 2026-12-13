# kinopoisk-mcp

A small remote MCP server that lets Claude look up films and series on Kinopoisk, through the
[Kinopoisk Unofficial API](https://kinopoiskapiunofficial.tech). It runs as a Cloudflare Worker
(free plan is enough) and speaks MCP over Streamable HTTP, so you can add it in Claude as a
custom connector.

## Tools

| Tool | What it does |
| --- | --- |
| `search_films` | Search by title or keywords (ru/en). Optional `year_from`, `year_to`, `type` (`FILM`, `TV_SERIES`, `MINI_SERIES`, `TV_SHOW`), `page`. |
| `get_film` | Full card for a Kinopoisk id: titles, year, length, Kinopoisk and IMDb ratings, genres, countries, age limit, slogan, description, Kinopoisk/IMDb ids and links. |
| `find_by_imdb_id` | Find the Kinopoisk entry for an IMDb id like `tt0816692`. |

All tools are read-only.

## Secrets

The server needs two secrets. Neither is ever stored in the code or the repo.

- `KINOPOISK_API_KEY`: your key from kinopoiskapiunofficial.tech.
- `MCP_PATH_SECRET`: a long random string (24+ characters) that guards the endpoint, so strangers
  can't spend your daily API quota. Without it the server refuses all MCP requests.

The endpoint is only reachable at `/mcp/<MCP_PATH_SECRET>` (or `/mcp` with
`Authorization: Bearer <MCP_PATH_SECRET>` for clients that support headers). A wrong or missing
secret gets a plain 404. Treat the full URL like a password.

## Deploy

Needs Node 20+ and a Cloudflare account.

```sh
npm install
npx wrangler login
npx wrangler deploy
```

Then set the secrets (each command prompts for the value, so it doesn't land in shell history):

```sh
npx wrangler secret put KINOPOISK_API_KEY
openssl rand -hex 32   # copy the output, use it as the path secret
npx wrangler secret put MCP_PATH_SECRET
```

Wrangler prints your Worker address, for example `https://kinopoisk-mcp.<your-subdomain>.workers.dev`.
Your connector URL is:

```
https://kinopoisk-mcp.<your-subdomain>.workers.dev/mcp/<MCP_PATH_SECRET>
```

Quick check (should list three tools):

```sh
curl -s -X POST "https://kinopoisk-mcp.<your-subdomain>.workers.dev/mcp/<MCP_PATH_SECRET>" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Add it to Claude

1. In Claude, open **Settings > Connectors** (shown as **Plugins** or **Connections** in some apps).
2. Choose **Add custom connector**.
3. Name it `Kinopoisk` and paste the connector URL from above. Leave the OAuth fields empty.
4. Save, then turn it on in a chat and ask something like "найди фильм Брат 1997 на Кинопоиске".

To rotate the path secret, run `npx wrangler secret put MCP_PATH_SECRET` again and update the URL
in Claude.

## Notes

- This is an unofficial project and is not affiliated with Kinopoisk or Yandex. Data comes from the
  Kinopoisk Unofficial API; follow its terms and request limits.
- Each person who deploys it uses their own API key and their own Cloudflare account.

## Develop

```sh
cp .dev.vars.example .dev.vars   # fill in real values; .dev.vars is git-ignored
npm run dev                      # local server on http://localhost:8787
npm run typecheck
npm test                         # offline tests against a mocked Kinopoisk API, no key needed
```

## How it works

- `src/index.ts`: Worker entry, secret check, stateless Streamable HTTP transport (JSON responses).
- `src/server.ts`: the MCP tools.
- `src/kinopoisk.ts`: API client; turns Kinopoisk responses into compact, consistent JSON.

Each request builds a fresh MCP server, so there is no session state and no Durable Objects.

## License

MIT, see [LICENSE](LICENSE).
