# PitchIQ

Rehearse a slide deck out loud and get AI coaching on every slide.

Upload a `.pptx`, present it in the browser, and PitchIQ records what you said and how long you
spent on each slide. Gemini then compares that with the slide text and your speaker notes and
returns a scored report, slide by slide. You can ask the coach follow-up questions about it.

![PitchIQ start page](docs/landing.png)

## What it does

- Reads slides in presentation order, skips hidden slides, and picks up speaker notes
- Live transcript, word count and per-slide timing
- Filler-word tracking with a list you can edit, in 15 speech languages
- Report with an overall score, strengths, improvements, and feedback for each slide
- Follow-up chat grounded in your report

## Run it

You need Node 20.19+ and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
npm run setup
cp backend/.env.example backend/.env      # then set GEMINI_API_KEY

npm --prefix backend run dev              # terminal 1, http://localhost:4000
npm --prefix frontend run dev             # terminal 2, open http://localhost:5173
```

### Docker

One container serves both the app and the API:

```bash
docker build -t pitchiq .
docker run -p 4000:4000 -e GEMINI_API_KEY=your_key pitchiq
# open http://localhost:4000
```

Browsers only allow microphone access on `localhost` or over HTTPS, so put a public deployment
behind HTTPS.

### Frontend and backend on different hosts

1. Deploy `backend/` with `GEMINI_API_KEY`, and set `ALLOWED_ORIGINS` to the frontend's URL.
2. Deploy `frontend/` (`vercel.json` is included) with `VITE_API_BASE` set to the backend's URL.

## Configuration

Backend settings are environment variables. All are optional except the key.

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | required | Stays on the server and is never sent to the browser |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Any Gemini model that supports `generateContent` |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.6-flash,gemini-3.5-flash-lite` | Tried in order when a model is slow, busy or retired; set empty for none |
| `GEMINI_BASE_URL` | Google's API | Point at a proxy or a mock |
| `GEMINI_TIMEOUT_MS` | `60000` | Time allowed per model |
| `GEMINI_HEDGE_MS` | `25000` | Start the next model as well after this long without an answer; the first answer wins. Both requests may be billed |
| `ALLOWED_ORIGINS` | none | Comma-separated origins allowed to call the API cross-origin |
| `STATIC_DIR` | none | Folder of the built frontend to serve (set in the Docker image) |
| `PORT` | `4000` | Listen port |
| `TRUST_PROXY` | `1` | Number of reverse proxies in front, used for per-IP rate limits |
| `MAX_UPLOAD_MB` / `MAX_SLIDES` | `50` / `150` | Deck limits |
| `CHAT_MAX_QUESTIONS` | `10` | Follow-up questions per report |
| `RATE_ANALYSE_PER_HOUR` / `RATE_CHAT_PER_HOUR` | `30` / `200` | Per-IP limits |
| `RATE_GLOBAL_PER_15M` | `300` | Per-IP limit across all requests |
| `LOG_LEVEL` | `info` | `info`, `warn`, `error` or `silent` |

## Privacy

- Decks are parsed in memory. The server does not store decks, transcripts or reports.
- Slide text, notes, transcripts and the presenter's name are sent to the Gemini API.
- Speech recognition uses the browser's Web Speech API. In Chrome, audio is processed by Google.
- The camera is a local preview only and is never recorded or uploaded.

## Limitations

- Speech recognition needs a browser with the Web Speech API, such as Chrome, Edge or Safari.
- There are no user accounts. Rate limits are per IP and held in memory, so add authentication
  before offering a public instance on your own API key.
- Slide images are not analysed, only text and speaker notes.

## Tests

```bash
npm ci && npm run setup
npm test                                  # backend and frontend unit/API tests
npx playwright install chromium
npm run e2e                               # full browser flow against a mock Gemini server
```

## License

[MIT](LICENSE)
