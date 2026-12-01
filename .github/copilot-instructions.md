# Kaartenbak API – Copilot Instructions

## Architecture Overview

This is a **Netlify Functions** API that serves as an intermediary layer between:
- **DatoCMS** (CMS / source of truth for layers, viewer-layers, menus, factsheets, INSPIRE metadata)
- **GeoNetwork** (metadata catalogue instances — one per "viewer")
- **Consumers** (map viewers, external apps)

All HTTP handlers live in `src/api/` and are deployed as Netlify serverless functions. `netlify.toml` routes `/api/*` → `/.netlify/functions/:splat` and `/` → the `index` function.

Utility code is in `src/lib/`. Standalone maintenance scripts are in `src/scripts/`.

### Data model key concepts

- A **Viewer** (top-level `menu` item) has one GeoNetwork instance (`geonetwork { baseUrl, username, password }`) and a list of `errorNotificationContacts`.
- A **Menu** is a recursive tree (`children`) built from flat DatoCMS records via `buildMenuTree` / `buildChildrenTree`.
- A **ViewerLayer** links a **Layer** (WMS layer definition) to a viewer menu, and holds either `inspireMetadata` or `factsheets` (the `useFactsheetAsMetadata` flag determines which drives the XML).
- A **Factsheet** is a rich dataset description used both as a human-readable HTML page and as the source for ISO 19139 XML uploaded to GeoNetwork.

### Sync flow (webhook endpoints)

`sync-layer-background` and `sync-viewer-layer-background` are DatoCMS webhook targets:

1. Authenticated via `x-api-key: SYNC_LAYER_API_TOKEN`.
2. Load the full menu tree from DatoCMS.
3. Walk the tree to find which GeoNetwork instance(s) host the changed item (`findGeonetworkInstances`).
4. Fetch the appropriate XML (`fetchLayerXML` / `fetchViewerLayerXML`), which calls the layer's WMS `GetCapabilities` and merges it with DatoCMS metadata.
5. PUT the XML to GeoNetwork (OVERWRITE on publish, plain PUT on create) then upload thumbnails.
6. On any error, send an HTML error email via Mailjet to the viewer's `errorNotificationContacts`. The endpoint always returns `202`.

## Commands

```bash
# Start local dev server (API available at http://localhost:8080)
npm run dev          # wraps: netlify dev -p 8080

# Standalone server (Node 24, used by the Docker image)
npm run build        # esbuild bundle src/server.js -> dist/server.js (needed: source uses extensionless imports)
npm start            # node dist/server.js
docker compose up -d --build

# Maintenance scripts (no server required)
npm run sync-external-metadata   # sync external metadata to GeoNetwork
npm run report                   # report dead WMS layer links via email
```

Offline sync regression tests run with `npm test`. Use `npm run sync:local -- list`
to list published CMS viewer-layer IDs, `npm run sync:local -- capture --id <id>`
to capture read-only inputs, and `npm run test:sync -- --id <id>` to replay the
real webhook handler offline. GeoNetwork and Mailjet are test doubles; local
fixtures and XML output are stored in the Git-ignored `.sync-local` directory.
See the README for the full workflow. Never use production sync webhooks as tests.

## Key Conventions

### Function handler pattern
Every `src/api/*.js` file exports a `handler` wrapped in `withServerDefaults` (from `src/lib/with-server-defaults.js`). The wrapper adds `statusCode: 200`, CORS headers (`Access-Control-Allow-Origin: *`), and catches unhandled errors → `500`.

```js
export const handler = withServerDefaults(async (event, _) => {
  // read event.queryStringParameters or event.body
  return { body: '...', headers: { 'content-type': '...' } }
})
```

### DatoCMS queries
All DatoCMS access goes through `datocmsRequest` (curried, in `src/lib/datocms.js`). It auto-paginates using `_all<Model>Meta { count }` companion queries. Use the tagged template literal `/* graphql */` on query strings (enables IDE syntax highlighting).

```js
const data = await datocmsRequest({ query, variables: { id }, token: overrideToken })
```

- Default token: `DATO_API_TOKEN` env var.
- Default pagination: 100 items per page; supply `_all<Model>Meta { count }` in the query to enable auto-pagination.

### GeoNetwork client
`src/lib/geonetwork.js` exports a `Geonetwork` class. It authenticates via XSRF token from `/me` + Basic Auth on every request. The constructor accepts `(baseUrl, username, password)` where `baseUrl` must end at `.../geonetwork/srv/api`. TLS verification is disabled (`rejectUnauthorized: false`).

### XML generation
XML for GeoNetwork is produced by:
- `src/lib/format-inspire-metadata-xml.js` — INSPIRE / ISO 19139 from `inspireMetadata` DatoCMS fields
- `src/lib/format-factsheet-xml.js` — ISO 19139 derived from a `factsheet` record
- `src/lib/external-metadata-utils.js` / `xml-transformer.js` — transform externally fetched XML

`src/lib/metadata-formats.js` detects the XML dialect of an externally fetched document so it can be converted to ISO 19139 by GeoNetwork.

### ES Modules
The project uses `"type": "module"` (ESM). Use `import`/`export` throughout; no `require()`.

### Environment variables
See `.env.example` for required variables. Scripts that target specific DatoCMS instances use per-instance tokens (`DATO_API_KEY_<INSTANCE>`). Set `SKIP_GEONETWORK_PUBLISH = true` inside a script to do a dry run without publishing.


# Response and Markdown Formatting

When completing tasks, investigations, debugging, code reviews, or answering technical questions, present the final response as a clear, structured technical report.

## General formatting

- Use Markdown headings to organize the response.
- Start with a concise **Summary** or **Conclusion** whenever appropriate.
- Prefer structured information over long blocks of prose.
- Use bullet points and numbered lists where they improve readability.
- Use Markdown tables when comparing multiple items or presenting structured information.
- Use fenced code blocks with the appropriate language for code snippets.
- Keep code snippets focused and relevant; do not dump entire files unless explicitly requested.
- Use bold text to highlight important findings, decisions, warnings, or conclusions.
- Reference relevant files using their paths and, where useful, line numbers.
- Do not dump large amounts of raw command output. Summarize the important results instead.

## Investigations and research

When investigating the codebase, behave like a senior engineer preparing a concise investigation report.

Prefer this structure when appropriate:

### Summary

State the main conclusion clearly and directly.

### Findings

Present the important findings using bullets or a table.

| Area | Finding | Evidence / Details |
|---|---|---|
| ... | ... | ... |

### Relevant Code

Show small, relevant code snippets with syntax highlighting.

```python
# relevant example
```

### Files

List the most relevant files and explain their relevance.

- `path/to/file.py` — description
- `path/to/component.ts` — description

### Recommendations

Provide concrete recommendations, preferably in priority order.

1. ...
2. ...
3. ...

### Next Steps

List practical next steps when applicable.

- ...
- ...

## Debugging

For debugging tasks:

1. State the likely root cause first.
2. Explain the evidence supporting it.
3. Distinguish confirmed facts from assumptions.
4. Show the relevant code or configuration.
5. Explain the proposed fix.
6. Mention possible side effects or risks.
7. End with verification steps.

Use a table when there are multiple possible causes:

| Possible Cause | Likelihood | Evidence | How to Verify |
|---|---:|---|---|
| ... | High | ... | ... |
| ... | Medium | ... | ... |

## Code changes

When making changes:

### Summary

Briefly describe what was changed.

### Changes

| File | Change | Reason |
|---|---|---|
| `...` | ... | ... |

### Important Details

Explain non-obvious implementation decisions.

### Verification

State what was tested, including relevant commands and their results.

```bash
pytest ...
npm run build
```

Clearly distinguish between tests that were actually run and tests that were not run.

## Architecture questions

When explaining architecture:

- Start with a high-level overview.
- Use diagrams or structured text when useful.
- Identify the main components and their responsibilities.
- Explain data flow and dependencies.
- Distinguish client-side and server-side responsibilities.
- Use tables for component comparisons.
- Reference the relevant documentation, design decisions, or previous discussions.

## Explanation and Code Change Communication

### 1. Explain Planned Changes Before Implementation

Whenever a prompt explicitly asks for a plan, or a task involves significant changes to the codebase, explain the intended changes before implementing them.

Before making significant changes, include the following:

1. **Summary:** Explain the proposed approach and the problem it solves.
2. **Planned codebase changes:** List the files, modules, components, or services that will be created, modified, or removed.
3. **Changes per file:** Explain what will change in each relevant file and why.
4. **Architecture and dependencies:** Describe any changes to data flow, interfaces, APIs, dependencies, database schemas, or interactions between components.
5. **Implementation steps:** Present the order in which the changes will be made.
6. **Assumptions and risks:** Highlight important assumptions, potential breaking changes, and decisions that may need confirmation.

Use a table for planned changes whenever multiple files or components are involved.

Example:

| File / component | Planned change | Reason |
|---|---|---|
| `src/api/client.py` | Add a reusable API client | Centralize HTTP requests |
| `src/services/data.py` | Replace direct HTTP calls with the client | Avoid duplicated logic |
| `tests/test_data.py` | Add tests for success and error responses | Verify the new behavior |

For large tasks, include a proposed file tree when it helps explain the new structure.

Do not list files that have not been identified or reasonably inferred from the repository. Mark uncertain file paths or implementation details as tentative.

For explicitly requested plans, present the plan without implementing it unless implementation is also requested.

For other tasks, provide a concise plan before implementation when the changes are substantial. For small, localized changes, proceed directly without unnecessary planning.

If implementation reveals that the original plan needs to change, explain the important deviation and why it is necessary.

### 2. Explain How Code Works Using Actual Code

Whenever I ask questions such as "How does this work?", "Please explain how this works", or "Walk me through this implementation", include relevant code snippets as part of the explanation.

Do not rely exclusively on conceptual descriptions, analogies, or bullet points. Connect the explanation directly to the actual implementation in the repository whenever the relevant source code is available.

Follow this structure where appropriate:

1. **Overview:** Explain the purpose of the component or mechanism.
2. **Relevant code:** Show the actual code responsible for the behavior, using syntax-highlighted Markdown code blocks.
3. **Step-by-step walkthrough:** Explain what the code does, in execution order.
4. **Data flow and interactions:** Show how data moves between functions, modules, services, or components.
5. **Concrete example:** Demonstrate the behavior with a small input/output example or execution scenario when useful.
6. **Key takeaways:** Summarize the most important concepts.

Use the following conventions:

- Include the relevant file path above each code snippet.
- Show the smallest useful code excerpt that explains the behavior.
- Explain important lines, function calls, parameters, return values, and control flow.
- Use actual repository code when available rather than inventing a simplified implementation.
- If the actual code is too long, extract the relevant portions