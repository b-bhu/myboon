# Latest Updates timeline

`GET /latest-updates/timeline` returns `{ updates, nextCursor }` with the existing Feed fields, images, assets, actions and charts. The public timeline includes readable live updates from active entities up to database time. Results run newest first by publication time, then descending ID. Multiple reports on the same subject are separate entries. There is no default time window.

| Optional parameter | Meaning |
| --- | --- |
| `entitySlug` | Exact canonical Stories subject, 1–128 lowercase ASCII letters, digits or interior hyphens. Use `nvidia` for NVIDIA, even on reports without asset tags. No ticker translation, tag matching or text search. |
| `from` | Include reports published at or after this instant. |
| `to` | Exclude reports published at or after this instant. |
| `limit` | Default 12. Safe unsigned decimal integers clamp to 1–30. Other values use the default. |
| `cursor` | Opaque continuation from the previous response. Stop when `nextCursor` is null. |
| `ids` | Separate lookup by up to 30 comma-separated UUIDs. Cannot accompany a cursor or any subject or time filter. |

Use the subject and either bound independently or together. Missing bounds are open. Both bounds require `from < to`. Supply a valid UTC calendar date and time in `YYYY-MM-DDTHH:mm:ssZ` form, optionally with one to six fractional digits before the zone. Years range from 0001 to 9999. You can replace `Z` with `+00:00` if the plus sign is URL-encoded as `%2B`.

Keep the same subject and bounds on every page, including any omissions. Parameter order, equivalent UTC spellings and page size may change. Start over without a cursor when changing filters. Existing global cursors work only without filters.

An unknown valid subject or empty interval returns HTTP 200 with `{"updates":[],"nextCursor":null}`. Invalid, empty or repeated subject, time or cursor parameters, incompatible IDs and mismatched cursors return HTTP 400 with a JSON `error` string. A timeline or media read failure returns HTTP 500 with `{"error":"Unable to load latest updates"}`.

## Examples

Set `BASE` to the API origin without a trailing slash. The first request is subject-only, the second covers one hour across subjects, and the last two page through Bitcoin reports in that hour. The continuation example uses an equivalent UTC spelling and a different limit. It requires Node.js and runs only if another page exists.

```sh
T="$BASE/latest-updates/timeline"
curl -fsS "$T?entitySlug=nvidia"
curl -fsS "$T?from=2026-12-17T10:00:00Z&to=2026-12-17T11:00:00Z"
FIRST=$(curl -fsS "$T?entitySlug=bitcoin&from=2026-12-17T10:00:00Z&to=2026-12-17T11:00:00Z&limit=2")
printf '%s\n' "$FIRST"
CUR=$(printf '%s' "$FIRST" | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).nextCursor ?? ""')
if [ -n "$CUR" ]; then
  curl -fsS -G "$T" \
    --data-urlencode "cursor=$CUR" --data-urlencode 'limit=3' \
    --data-urlencode 'to=2026-12-17T11:00:00.000000+00:00' \
    --data-urlencode 'entitySlug=bitcoin' --data-urlencode 'from=2026-12-17T10:00:00.0Z'
fi
```
