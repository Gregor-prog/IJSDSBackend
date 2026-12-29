// Moves specific published articles back to production so their PDF can be rebuilt.
//
// Why: in late December 2026 OpenAI retired gpt-5 / gpt-5-mini, so Stage 6 AI copyedit and
// layout planning failed (HTTP 404) and papers went out with a fallback PDF. This script takes
// the papers listed in TARGET_DOIS out of public view and returns them to the Production page.
//
// What it changes, per article, in one transaction:
//   articles.status             published -> accepted   (listed on the Production page again)
//   manuscripts.current_state   PUBLISHED -> ACCEPTED   (approving a new proof moves it on to READY_FOR_RELEASE)
//   manuscripts.published_at    -> null
//   workflow_audit_log          one row per article recording the change and the reason
// It does not touch the DOI, Crossref records, files, production runs or publication_date.
//
// Usage (from the IJSDSBackend folder):
//   node scripts/unpublish-for-pdf-rebuild.js              dry run: shows what would change
//   node scripts/unpublish-for-pdf-rebuild.js --apply      makes the change and writes a backup
//   node scripts/unpublish-for-pdf-rebuild.js --restore <backup.json>   puts the papers back exactly as they were
//
// After the rebuild: run Stage 6 again in Production, approve the new proof, then release the
// article ("Release now"). Release sets a new publication_date; the old one is kept in the backup.

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import pg from "pg";

// The papers to revert, by Crossref DOI. Edit this list only.
const TARGET_DOIS = [
  "10.67007/ijsds-2026-v3_i1_015", // Budget Execution and Fiscal Accountability in Nigeria's Sports Sector (AI copyedit and layout failed)
];

const REASON = "Returned to production to rebuild the PDF: Stage 6 AI copyedit/layout failed (OpenAI model retired)";
const BACKUP_DIR = path.join(os.homedir(), "Documents", "IJSDS_unpublish_backups");

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const RESTORE = args.includes("--restore") ? args[args.indexOf("--restore") + 1] : null;

const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
});

const loadTargets = async () => {
  const { rows } = await client.query(
    `select a.id, a.title, a."crossrefDoi" as doi, a.status, a.publication_date, a.volume, a.issue,
            m.id as manuscript_id, m.current_state, m.published_at, s.id as submission_id
       from articles a
       left join submissions s on s.article_id = a.id
       left join manuscripts m on m.submission_id = s.id
      where a."crossrefDoi" = any($1)
      order by a."crossrefDoi"`,
    [TARGET_DOIS],
  );
  return rows;
};

const show = (r) =>
  `${r.doi}  article=${r.status}  manuscript=${r.current_state ?? "none"}  "${String(r.title).slice(0, 70)}"`;

const unpublish = async () => {
  const rows = await loadTargets();
  const found = new Set(rows.map((r) => r.doi));
  const missing = TARGET_DOIS.filter((d) => !found.has(d));
  if (missing.length) throw new Error(`No article found for: ${missing.join(", ")}`);

  const ids = rows.map((r) => r.id);
  if (new Set(ids).size !== rows.length) throw new Error("An article has more than one submission; stop and check by hand.");
  const notPublished = rows.filter((r) => r.status !== "published");
  if (notPublished.length) throw new Error(`Not published, refusing to touch:\n  ${notPublished.map(show).join("\n  ")}`);
  const badState = rows.filter((r) => r.manuscript_id && r.current_state !== "PUBLISHED");
  if (badState.length) throw new Error(`Manuscript not in PUBLISHED state:\n  ${badState.map(show).join("\n  ")}`);

  console.log(`${rows.length} article(s) targeted:`);
  rows.forEach((r) => console.log("  " + show(r)));
  console.log("\nWill set: article status -> accepted, manuscript PUBLISHED -> ACCEPTED, manuscript published_at -> null.");

  if (!APPLY) {
    console.log("\nDry run only. Nothing changed. Re-run with --apply to make the change.");
    return;
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const backupFile = path.join(BACKUP_DIR, `unpublish-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(backupFile, JSON.stringify({ reason: REASON, created_at: new Date().toISOString(), rows }, null, 2));
  console.log(`\nBackup written: ${backupFile}`);

  await client.query("begin");
  try {
    for (const r of rows) {
      const a = await client.query(
        `update articles set status = 'accepted', updated_at = now() where id = $1 and status = 'published'`,
        [r.id],
      );
      if (a.rowCount !== 1) throw new Error(`Article ${r.doi} changed while running; rolled back.`);
      if (r.manuscript_id) {
        await client.query(
          `update manuscripts set current_state = 'ACCEPTED', published_at = null, updated_at = now()
            where id = $1 and current_state = 'PUBLISHED'`,
          [r.manuscript_id],
        );
      }
      if (r.submission_id) {
        await client.query(
          `insert into workflow_audit_log (submission_id, old_status, new_status, change_reason, metadata)
           values ($1, 'PUBLISHED', 'ACCEPTED', $2, $3)`,
          [r.submission_id, REASON, JSON.stringify({ script: "unpublish-for-pdf-rebuild", doi: r.doi, backup: path.basename(backupFile) })],
        );
      }
    }
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  }

  const after = await loadTargets();
  console.log("\nDone. Now:");
  after.forEach((r) => console.log("  " + show(r)));
};

const restore = async (file) => {
  const { rows } = JSON.parse(fs.readFileSync(file, "utf8"));
  console.log(`Restoring ${rows.length} article(s) from ${file}`);
  await client.query("begin");
  try {
    for (const r of rows) {
      await client.query(`update articles set status = $2, publication_date = $3, updated_at = now() where id = $1`, [r.id, r.status, r.publication_date]);
      if (r.manuscript_id) {
        await client.query(`update manuscripts set current_state = $2, published_at = $3, updated_at = now() where id = $1`, [r.manuscript_id, r.current_state, r.published_at]);
      }
      if (r.submission_id) {
        await client.query(
          `insert into workflow_audit_log (submission_id, old_status, new_status, change_reason, metadata) values ($1, 'ACCEPTED', $2, $3, $4)`,
          [r.submission_id, r.current_state ?? "PUBLISHED", "Restored after unpublish-for-pdf-rebuild", JSON.stringify({ doi: r.doi, backup: path.basename(file) })],
        );
      }
    }
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
  (await loadTargets()).forEach((r) => console.log("  " + show(r)));
};

await client.connect();
try {
  if (RESTORE) await restore(RESTORE);
  else await unpublish();
} catch (e) {
  console.error("\nStopped:", e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
