# freebie-radar-overseas

GitHub Actions acts as the overseas collector for a local **freebie-radar** instance.

```text
GitHub Actions (overseas network)
  every 2h: fetch RSS/API -> data/overseas.json -> commit

Local machine
  pull raw JSON -> POST /api/ingest -> radar DB -> AI -> image -> QQ
```

No VPS and no local proxy are required. The local radar never accepts inbound
connections from GitHub.

## 1. Configure radar

Add an ingest token to the radar `.env`:

```env
INGEST_TOKEN=<random-token>
```

Create one custom source for the collector:

```http
POST /api/sources
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{"name":"Overseas Collector","url":"https://www.ozbargain.com.au/feed","intervalSec":7200}
```

The generated id is normally `rss-overseas`; set it as
`OVERSEAS_SOURCE_ID` if it differs.

## 2. Local puller

```bash
OVERSEAS_URL=https://raw.githubusercontent.com/BinaryBOOMErCattttt/reebie-radar-overseasseek/main/data/overseas.json \
RADAR_URL=http://127.0.0.1:8788 \
INGEST_TOKEN=<random-token> \
OVERSEAS_SOURCE_ID=rss-overseas \
node scripts/pull-overseas.mjs
```

Run it from Windows Task Scheduler every 15–30 minutes.

## 3. Manual workflow

GitHub → Actions → `overseas-collect` → Run workflow.

## Notes

- GitHub scheduled jobs are batch jobs, not real-time; minimum interval is 5
  minutes, but this workflow uses 2 hours.
- A scheduled workflow may be delayed or disabled after long repo inactivity.
- If a source starts failing, check `data/status.json` committed by the workflow.
