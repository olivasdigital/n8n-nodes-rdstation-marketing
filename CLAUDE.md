# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build        # Compile TypeScript to dist/ and copy icons via gulp
npm run dev          # TypeScript compiler in watch mode
npm run lint         # ESLint on nodes/, credentials/, and package.json
npm run lintfix      # ESLint with --fix
npm run format       # Prettier formatting on nodes/ and credentials/
```

There are no tests configured in this project.

Before publishing, `prepublishOnly` runs build + lint automatically.

## Architecture

This is an n8n community node package integrating with the RD Station Marketing API. The compiled output in `dist/` is what n8n actually loads — always run `npm run build` after changes.

### Key files

- **`nodes/RdStationMarketing/RdStationMarketing.node.ts`** — Main node: defines all resources (Contact, Event, Segmentation), their operations and UI parameters, and the `execute()` method that routes each item to the appropriate API call.
- **`nodes/RdStationMarketing/GenericFunctions.ts`** — All API plumbing: `rdStationApiRequest()` (single call), `rdStationApiRequestAllItems()` (pagination), error formatting, input validation (`validateEmail`, `validateUUID`), and data transformation (`prepareLeadData`, `keysToSnakeCase`).
- **`credentials/RdStationMarketingOAuth2Api.credentials.ts`** — OAuth2 credential definition pointing to RD Station's auth endpoints.

### How n8n finds the node

`package.json` has an `"n8n"` key listing the compiled credential and node paths under `dist/`. That's the registration contract with n8n.

### Execution flow

`execute()` iterates over input items, reads `resource` and `operation` parameters, validates inputs, and calls `rdStationApiRequest()`. All results include `pairedItem` for n8n's itemIndex tracking. Errors are either thrown or collected depending on `continueOnFail()`.

### API base

All requests go to `https://api.rd.services`. The `rdStationApiRequest()` helper handles OAuth2 token injection and translates RD Station error shapes (including arrays of validation errors) into readable messages via `formatRDStationError()`.

### Adding a new resource or operation

1. Add parameter definitions in `RdStationMarketing.node.ts` (follow the existing `displayOptions.show` pattern for conditional visibility).
2. Add the handler branch inside `execute()`.
3. Add any new API helpers to `GenericFunctions.ts`.
4. Run `npm run build && npm run lint` before committing.

### Custom fields

RD Station custom fields use a `cf_` prefix. `prepareLeadData()` adds this prefix automatically if missing. Dynamic custom field options are loaded via `getContactCustomFields()` which calls `/platform/contacts/fields`.

### Tags

Tags must be lowercase and are comma-separated in the UI. `normalizeTags()` splits, lowercases, and deduplicates them before sending to the API.
