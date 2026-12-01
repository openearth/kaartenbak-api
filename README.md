# Kaartenbak API

API layer on top of [Kaartenbak CMS](https://ihm-kaarten-bak.admin.datocms.com/), using [Netlify functions](https://docs.netlify.com/functions/overview/).

## Run locally 

- **Prerequisites:** [Node.js](https://nodejs.org/) 24 LTS (see `.nvmrc`).

```bash
git clone <repository-url>
cd kaartenbak-api
npm install
```

Copy environment variables and fill in your values:

```bash
cp .env.example .env
```

Required for the API and scripts (see `.env.example`):

- `DATO_API_TOKEN` — Dato CMS API token (used by default for GraphQL).
- `SYNC_LAYER_API_TOKEN` — Secret for webhook endpoints `sync-layer-background` and `sync-viewer-layer-background`.
- For sync scripts: `DATO_API_KEY_NL2120`, `DATO_API_KEY_OPENEARTH_RWS_VIEWER` (or whichever instances you use).
- For GeoNetwork sync and record-register: `GEONETWORK_API_USERNAME`, `GEONETWORK_API_PASSWORD` (if used by your Dato/GeoNetwork setup).
- For feedback and error emails: `MAILJET_API_TOKEN`, `MAILJET_API_SECRET`, `MAILJET_FROM_EMAIL`.

Start the Netlify dev server (API and redirects):

```bash
netlify dev
```

 The API is then available at **http://localhost:8080**. For example:

- http://localhost:8080/
- http://localhost:8080/api/factsheet?id=…&format=html
- http://localhost:8080/api/search?viewer=…&query=…

Scripts do not require the dev server. Run them from the project root:

```bash
npm run sync-external-metadata
npm run report
```

## Run as a standalone server (Docker)

The handlers in `src/api` can also run outside Netlify. `src/server.js` is a small
Node HTTP server that maps requests to the handlers:

| Path | Handler |
|---|---|
| `/` | `src/api/index.js` |
| `/api/<name>` (also `/.netlify/functions/<name>`) | `src/api/<name>.js` |
| `/api/*-background` | Answers `202` immediately and keeps running the handler, like Netlify background functions |
| `/healthz` | Returns `ok` (container health check) |

The source uses extensionless imports, which plain Node ESM cannot resolve, so
`npm run build` bundles the source into `dist/server.js` with esbuild (npm packages
stay external), as Netlify does.

```bash
npm run build
node --env-file=.env --enable-source-maps dist/server.js   # http://localhost:8080
```

### Docker

The API reads a single `DATO_API_TOKEN`, so each DatoCMS project needs its own
instance. `docker-compose.yml` runs the same image twice, each with its own env file:

| Service | DatoCMS project | Env file | Host port |
|---|---|---|---|
| `nl2120` | NL2120 | `.env.nl2120` | `127.0.0.1:8080` |
| `rws` | openearth-rws-viewer | `.env.rws` | `127.0.0.1:8081` |

```bash
cp .env.example .env.nl2120   # fill in the values; never bake secrets into the image
cp .env.example .env.rws
chmod 600 .env.nl2120 .env.rws
docker compose up -d --build
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8081/healthz
docker compose logs -f rws
```

Each env file needs `DATO_API_TOKEN` (for that project), its own
`SYNC_LAYER_API_TOKEN` (for example `openssl rand -hex 32`) and the `MAILJET_*`
values. `DATO_API_KEY_*` and `GEONETWORK_API_*` are not used by the server.

The image runs `node dist/server.js` on Node 24 as the non-root `node` user, with
production dependencies only. `docker-compose.yml` binds the ports to `127.0.0.1`
only, so the API is reachable through the reverse proxy and not directly.
An example nginx configuration with one site per instance is in
`docs/nginx-kaartenbak-api.conf`.

> **Warning:** a self-hosted instance with production credentials writes to the
> real GeoNetwork catalogues and sends real error emails when its sync endpoints
> are called. Use a different `SYNC_LAYER_API_TOKEN` per environment and do not
> point DatoCMS webhooks at a test instance unless that is intended.

## Test sync locally without GeoNetwork

The repository skill `test-local-sync` guides Copilot through this workflow.
After adding it to an existing CLI session, run `/skills reload`. For example,
ask: "Use the /test-local-sync skill to test my abstract changes with the
Depth decomposed peat layer." The npm commands below also work without Copilot.

The simulator runs the real `sync-viewer-layer-background` handler, XML formatters,
capabilities parser, and thumbnail flow. DatoCMS and HTTP responses are captured
once; GeoNetwork and Mailjet are replaced with local test doubles. It never
publishes records, deletes real records, or sends real emails. No local Netlify
server or GeoNetwork installation is required.

List **all published viewer-layer records** using `DATO_API_TOKEN` from `.env`:

```text
npm run sync:local -- list
npm run sync:local -- list --viewer viewer
```

The table shows layer names, viewer names, metadata types, underlying layer IDs,
and **viewerLayerId** values. Use a viewer-layer ID for capture and replay, not
the underlying layer ID. Viewer names are the CMS menu names; the NL2120 viewer
in the currently configured CMS is named `viewer`.

Capture any selected record, for example Depth decomposed peat:

```text
npm run sync:local -- capture --id KuX79AU0RC-gZ-ahq0xWCA
```

Capture performs read-only GraphQL queries and GET requests for capabilities,
external metadata, and thumbnails. It uses published CMS data, not draft data.
GeoNetwork credentials and notification recipients are not fetched; dummy values
are substituted. Resource redirects fail explicitly rather than following an
unexpected destination.

The fixture is saved to `.sync-local\fixtures\<viewer-layer-id>.json`.
Existing fixtures are not overwritten: rename the specific fixture if you want
to capture a fresh baseline. Captured data and generated output are ignored by Git.

After changing application code, replay without any network access or credentials:

```text
npm run test:sync -- --id KuX79AU0RC-gZ-ahq0xWCA
npm run test:sync -- --id KuX79AU0RC-gZ-ahq0xWCA --event publish
npm run test:sync -- --all
npm run sync:local -- list --offline
```

The default event is `update`; `create` and `publish` are also supported. The
fixture's `scenario.viewerRecordExists` and `scenario.layerRecordExists` values
control simulated record existence and legacy-record migration.

Inspect `.sync-local\output\<viewer-layer-id>\record-1.xml` and `operations.json`.
Multiple destinations produce additional numbered XML files. Operations include
the webhook payload, handler logs, intended uploads, thumbnail operations, legacy
deletions, and intercepted error notifications. Output is saved even if checks
fail; consult `operations.json` for uploads from the current run.

Checks require an actual XML upload, valid XML, the correct record ID and
create/overwrite request, no sync errors or notifications, and an exact match
against the fixture's expected abstract and spatial fields. HTTP `202` by itself
does not mean the test passed.

The initial expected result is captured from the current code: **inspect the
baseline XML before accepting it**. To simulate a CMS edit, change
`cms[].data.viewerLayer.layer.description` in the metadata response and update
`expected.abstract` to the independently expected plain text. Do not update the
expectation merely to make a failing test pass. New CMS query shapes or resource
URLs require a new capture rather than silently making live requests during replay.
Records without metadata or a GeoNetwork association fail explicitly.

Run the committed offline regression tests before pushing:

```text
npm test
```

These cover HTML conversion, blank descriptions, CDATA terminators,
create/update/publish, preserved capabilities values, thumbnail operations,
legacy migration, and failure detection. The harness uses Node's experimental VM
modules (the command supplies the flag), so Node prints an experimental warning.
It is a controlled test runner, not a security sandbox for untrusted code. It does
not validate GeoNetwork's schema acceptance or catalogue rendering; those require
a staging GeoNetwork instance.

## API Endpoints

| Path | Method | Description |
|------|--------|-------------|
| `/` | GET | Returns an overview of all factsheets in HTML. |
| `/api/factsheet` | GET | Returns factsheet details. Query params: `id` (required), `format` (`html` or `json`). See [details](#get-apifactsheet). |
| `/api/layer` | GET | Returns layer metadata. Query params: `id` (layer id), `format` (`xml` or `json`). See [details](#get-apilayer). |
| `/api/viewer-layer` | GET | Returns viewer-layer metadata (external or generated). Query params: `id` (viewer layer id), `format` (`xml` or `json`). See [details](#get-apiviewer-layer). |
| `/api/search` | GET | Returns layers of a viewer matching a search query (JSON). Query params: `viewer` (viewer name), `query` (search string). See [details](#get-apisearch). |
| `/api/record-register` | GET | Returns the GeoNetwork record URL for a record. Query params: `record` (record id), `viewer` (viewer name). See [details](#get-apirecord-register). |
| `/api/feedback` | POST | Submits feedback: validates viewer/menu/layer, finds feedback contacts, sends email via Mailjet. Body (JSON): `viewer`, `menuOrLayerId`, `name`, `email`, `feedback`, `shareUrl`. See [details](#post-apifeedback). |
| `/api/sync-layer-background` | POST | Dato CMS webhook for **Layer**. Syncs layer metadata and thumbnails to GeoNetwork. See [Layer sync](#layer-sync-sync-layer-background) below. |
| `/api/sync-viewer-layer-background` | POST | Dato CMS webhook for **Viewer layer** and **Menu (viewer)**. Syncs viewer-layer metadata and thumbnails to GeoNetwork. See [Viewer layer sync](#viewer-layer-sync-sync-viewer-layer-background) below. |

Webhook endpoints (`sync-layer-background`, `sync-viewer-layer-background`) require header `x-api-key` equal to `SYNC_LAYER_API_TOKEN`.

### Endpoint details

All error responses share the same shape: `{ "error": "<message>" }`, with the status codes shown below.

#### `GET /api/factsheet`

Request:

```
GET /api/factsheet?id=123456&format=json
```

- `id` (required) — DatoCMS factsheet item id.
- `format` (required) — `html` or `json`.

Responses:

- `200` — `format=json`: the factsheet record as JSON (raw DatoCMS fields, e.g. `title`, `samenvatting`, `themas`, …). `format=html`: a rendered HTML page.
- `404` — missing `id`/`format` query parameter.
- `400` — `format` is not `html`/`json`.

#### `GET /api/layer`

Request:

```
GET /api/layer?id=123456&format=xml
```

- `id` (required) — DatoCMS layer item id.
- `format` (required) — `xml` or `json`.

Responses:

- `200` — the generated ISO 19139/INSPIRE (or factsheet-derived) metadata XML for the layer, or its JSON-converted (`xml-js` compact) equivalent when `format=json`.
- `404` — missing `id`/`format` query parameter.
- `400` — `format` is not `xml`/`json`.

#### `GET /api/viewer-layer`

Request:

```
GET /api/viewer-layer?id=789012&format=xml
```

- `id` (required) — DatoCMS viewer-layer item id.
- `format` (required) — `xml` or `json`.

Responses:

- `200` — the generated (or external) metadata XML for the viewer-layer, or its JSON equivalent when `format=json`.
- `404` — missing `id`/`format` query parameter, or no metadata (`factsheets`/`inspireMetadata`/external URL) exists for this viewer-layer (`{ "error": "No metadata found for this layer" }`).
- `400` — `format` is not `xml`/`json`.

For both `/api/layer` and `/api/viewer-layer`, INSPIRE-derived XML combines the linked INSPIRE dataset's abstract with the CMS layer's description, separated by a blank line. The description is converted from HTML to plain text, preserving paragraph and line breaks and decoding HTML entities; the CMS record is not changed. Missing or blank layer descriptions are omitted. WMS capabilities are still fetched for CRS, geographic bounding box, and spatial representation information, but their abstract is not used. Factsheet-derived abstracts are unchanged.

#### `GET /api/search`

Request:

```
GET /api/search?viewer=Kaartenbak&query=bodem
```

- `viewer` (required) — the viewer's `name` in DatoCMS.
- `query` (required) — search term, matched case-insensitively against layer `name`, `description` and `indexableWfsProperties` keywords.

Response body (`200`):

```json
[
  { "id": "123456", "name": "Bodemkaart", "description": "…" }
]
```

- `404` — missing `viewer`/`query` query parameter, or viewer not found (`{ "error": "viewer not found" }`).

#### `GET /api/record-register`

Request:

```
GET /api/record-register?record=abc-123&viewer=Kaartenbak
```

- `record` (required) — the GeoNetwork record id/uuid.
- `viewer` (required) — the viewer's `name` in DatoCMS (used to resolve the correct GeoNetwork instance).

Response body (`200`):

```json
{ "url": "https://<geonetwork-base-url>/geonetwork/srv/dut/catalog.search#/metadata/abc-123" }
```

- `404` — missing `record`/`viewer` query parameter, viewer not found, no GeoNetwork instance registered for the record, or the record doesn't exist in GeoNetwork.

#### `POST /api/feedback`

Request body (JSON):

```json
{
  "viewer": "Kaartenbak",
  "menuOrLayerId": "123456",
  "name": "Jane Doe",
  "email": "jane@example.com",
  "feedback": "This layer is missing data for 2024.",
  "shareUrl": "https://viewer.example.com/share/abc"
}
```

- `viewer` (required) — the viewer's `name` in DatoCMS.
- `menuOrLayerId` (required) — id of the menu/folder/layer the feedback is about.
- `name` (required) — sender's display name.
- `email` (required) — must pass `email-validator`.
- `feedback` (required) — the feedback text.
- `shareUrl` (optional) — link included in the notification email.

Responses:

- `200` — feedback emailed (via Mailjet) to the resolved feedback contacts (no body).
- `400` — a required field is missing, or `email` is invalid.
- `404` — viewer, menu/layer, or feedback contacts not found.

#### Webhook endpoints (`sync-layer-background`, `sync-viewer-layer-background`)

Both require the header `x-api-key: <SYNC_LAYER_API_TOKEN>` and a DatoCMS webhook-shaped JSON body, e.g.:

```json
{
  "entity": { "id": "123456", "type": "item" },
  "event_type": "publish",
  "related_entities": [
    {
      "id": "789",
      "type": "item_type",
      "attributes": { "api_key": "viewer_layer" }
    }
  ]
}
```

- `event_type` — one of `create`, `update`, `publish` (drives whether GeoNetwork gets a `PUT` create or an `OVERWRITE` publish).
- `related_entities[].attributes.api_key` (`sync-viewer-layer-background` only) — used to distinguish `viewer_layer`, `menu`, and `inspire_dataset` webhooks.

Responses:

- `202` — always returned once the payload is accepted; sync happens asynchronously and failures are emailed to the viewer's `errorNotificationContacts`, not returned as an HTTP error.
- `401` — missing/incorrect `x-api-key` header.

## How synchronising DatoCMS Kaartenbak to GeoNetwork works

![Synchronising layer](/docs/sync-layer.svg)

### Layer sync (`sync-layer-background`)

Triggered when a **Layer** is created or published in Dato CMS. The handler receives the webhook payload (e.g. `entity.id` = layer id, `event_type` = `create` or `publish`). It loads the menu tree, finds every GeoNetwork instance that uses that layer, fetches the layer XML (from factsheet/INSPIRE metadata), and creates or overwrites the record (and thumbnails) in each GeoNetwork. On failure, it sends error emails to the viewer’s `errorNotificationContacts`.

### Viewer layer sync (`sync-viewer-layer-background`)

Triggered when a **Viewer layer**, **Menu (viewer)**, **Layer**, or **Inspire Dataset** is created, updated, or published in Dato CMS. It inspects `related_entities` to get the item type.

- **Viewer layer** (`viewer_layer`): finds GeoNetwork instances for that viewer layer, fetches the viewer-layer XML (external metadata or generated), then creates or updates the record and thumbnails in each GeoNetwork (create/update/publish).
- **Menu (viewer)** (`menu`): finds all viewer layers under that viewer and runs the same viewer-layer sync for each.
- **Inspire Dataset** (`inspire_dataset`): finds all viewer layers whose `inspireMetadata` references the changed dataset and runs the same viewer-layer sync for each. The DatoCMS webhook must include `inspire_dataset` in its item-type filter.
- **Layer** (`layer`): finds all viewer layers that reference the changed layer and runs the same sync for each. Viewer-layers without a GeoNetwork destination are skipped.

On failure, it sends error emails to the viewer’s `errorNotificationContacts`. The endpoint always returns `202`; errors are logged and emailed, not returned as 5xx.

#### Sync logging

`sync-viewer-layer-background` writes errors and one `[LOG] Sync finished` summary
for each accepted webhook call. The summary includes the request ID, changed
record ID, model, event, total duration and outcomes for each viewer-layer and
GeoNetwork destination, including the layer title when metadata was generated.
This is the CMS layer name, not necessarily the title of factsheet or external
metadata. Skipped viewer-layers include a reason. Failed outcomes
include the failed step and error; XML and thumbnail results are recorded
separately, so a thumbnail failure does not hide an earlier successful XML upload.

`completed` means the work finished; check skipped outcomes to see whether anything
was uploaded. `unconfirmed` means GeoNetwork returned no processing report, so
the upload cannot be confirmed. A processing report that rejects metadata is
treated as a sync failure, even with HTTP 200. Error notifications remain enabled.
Thumbnail cleanup warnings and runtime warnings may still appear. Summaries are
not persistent storage, and cannot be emitted if the process is killed or a request
never finishes. This does not change logging for `sync-layer-background`.

## External metadata synchronization

External metadata (e.g. from other GeoNetwork instances) is synchronized by the script in `src/scripts/sync-external-metadata.js`, scheduled via GitHub Actions.

### How it works

1. Connects to each configured Dato CMS instance (see `instances` in the script).
2. Retrieves the menu structure with viewer layers and external metadata URLs.
3. For each entry with an external metadata URL:
   - Fetches the metadata XML from the source URL.
   - Transforms it (adds thumbnails, links, replaces IDs).
   - Uploads the result to the destination GeoNetwork instance.

If one item fails, the script logs the error and continues with the rest.

### Running the script

```bash
npm run sync-external-metadata
```

Or directly:

```bash
node src/scripts/sync-external-metadata.js
```

Requires a `.env` with the relevant `DATO_API_KEY_*` (and optionally Mailjet secrets for error notifications). Set `SKIP_GEONETWORK_PUBLISH = true` in the script to run without publishing to GeoNetwork (e.g. for testing).

### Automated scheduling

GitHub Action `.github/workflows/sync-external-metadata.yml`:

- Runs daily at midnight (cron: `0 0 * * *`).
- Can be triggered manually via `workflow_dispatch`.
- Uses Node.js 20 and requires the Dato CMS API keys as GitHub secrets.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run sync-external-metadata` | Runs `src/scripts/sync-external-metadata.js`: syncs external metadata from configured Dato instances to GeoNetwork (see above). |
| `npm run report` | Runs `src/scripts/report-dead-layer-links.js`: builds the menu tree, finds dead WMS/layer links, filters them, and emails a report to `deadLinksReportContacts` per viewer. |

## GitHub Actions

| Workflow | Description |
|----------|-------------|
| `sync-external-metadata.yml` | Runs the external metadata sync script on a schedule and/or via manual trigger. |
| `dead-layer-links-reporter.yml` | Dead layer links reporter; currently commented out (TODO). When enabled, runs `npm run report` on a schedule. |
