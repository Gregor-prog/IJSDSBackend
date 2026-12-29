// Whether IJSDS is accepting new manuscript submissions.
//
// Controlled by the system_settings row `submissions_open` (setting_value true / false).
// If the row is missing or unreadable, submissions are treated as CLOSED, so a database
// problem can never reopen them by accident. Reopen with:
//   update system_settings set setting_value = 'true', updated_at = now() where setting_key = 'submissions_open';
// Revisions of existing manuscripts are not affected.
import prisma from "../config/prisma.js";

export const SUBMISSIONS_SETTING_KEY = "submissions_open";
export const SUBMISSIONS_CLOSED_MESSAGE =
  "IJSDS is not accepting new submissions at this time. Authors with a manuscript already under consideration can continue as normal.";

let cache = null;
const CACHE_MS = 30_000;

const truthy = (v) => v === true || v === "true" || (v && typeof v === "object" && v.open === true);

export const isSubmissionsOpen = async () => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.open;
  let open = false;
  try {
    const row = await prisma.systemSetting.findUnique({ where: { setting_key: SUBMISSIONS_SETTING_KEY } });
    open = truthy(row?.setting_value);
  } catch (e) {
    console.error("[submissions] could not read submissions_open, treating as closed:", e.message);
  }
  cache = { at: Date.now(), open };
  return open;
};

export const resetSubmissionsWindowCache = () => {
  cache = null;
};

/** Express middleware: rejects new submissions while closed (before any file is uploaded). */
export const requireSubmissionsOpen = async (req, res, next) => {
  if (await isSubmissionsOpen()) return next();
  return res.status(403).json({ success: false, code: "SUBMISSIONS_CLOSED", message: SUBMISSIONS_CLOSED_MESSAGE });
};

/** Public status for the website's Submit page. */
export const submissionsStatus = async (_req, res) => {
  const open = await isSubmissionsOpen();
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, data: { open, message: open ? null : SUBMISSIONS_CLOSED_MESSAGE } });
};
