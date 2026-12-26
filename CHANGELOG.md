# Changelog

## 1.1.2 (2026-12-26)

- A noindex is read as Google reads it: `none` counts, `max-image-preview: none` does
  not, and neither does an `X-Robots-Tag` rule for another crawler (`otherbot: noindex`). Only a file without an
  Indexability column is read this way; Screaming Frog's own answer still comes first.

## 1.1.1 (2026-12-25)

- A file that cannot be read says so in one line and exits with code 2. It ended in
  a Node stack trace.

## 1.1.0 (2026-12-25)

Checked against 211 Screaming Frog exports published on GitHub.

- German and French exports are read. Screaming Frog translates its column names
  with its interface, and these files were refused. Spanish and Italian are read
  in part, with a note.
- Exports from older versions, with an `Internal - All` line above the header,
  are read.
- Response times with a decimal comma (`0,173`) are read. They came out as null.
- Files separated by semicolons or tabs, and files Excel saved in its own
  encoding, are read. `decodeCsv` is new in the library.
- A crawl export with no column name we know says to set Screaming Frog to
  English.

## 1.0.0 — 2026-09-29

Initial release.

- `sf-import <internal_all.csv>`: converts a Screaming Frog Internal export
  to a Crawl Cove crawl export (crawlcove-export-spec 1.0.0, validated in
  the test suite with the spec's own schema).
- Header matching by normalised alias, so old and new Frog column spellings
  both work; every mapped, unmapped and ignored column is reported
  (`--mapping` for the JSON form).
- Derives `finalUrl`/`redirectHops` from Redirect URL, `fetchError` from the
  Frog's Status text, `indexable` from Indexability (or from status + robots
  when the column is absent), `responseTimeMs` from seconds.
- Recognises a Java-serialised `.seospiderconfig` and refuses it with a
  pointer to the README's configuration mapping table.
