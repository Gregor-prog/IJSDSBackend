import { Router } from "express";
import authenticate from "../../middleware/auth.js";
import { authorize } from "../../middleware/auth.js";
import { list, getOne, create, update, syncOneToSheets, syncAllToSheets } from "./submissions.controller.js";
import {
  upload,
  uploadToSupabase,
} from "../../middleware/fileInterceptor.middleware.js";
import { requireSubmissionsOpen, submissionsStatus } from "../../lib/submissionsWindow.js";

const router = Router();

// Public: is IJSDS accepting new submissions? (Read by the website's Submit page.)
router.get("/status", submissionsStatus);

router.use(authenticate);

router.get("/", list);
router.get("/:id", getOne);
// New submissions are refused while closed, before the file is uploaded.
router.post("/", requireSubmissionsOpen, upload.single("file"), uploadToSupabase, create);
router.patch("/:id", update);
router.post("/sync-all-to-sheets", authorize("editor", "admin"), syncAllToSheets);
router.post("/:id/sync-sheets", authorize("editor", "admin"), syncOneToSheets);

export default router;
