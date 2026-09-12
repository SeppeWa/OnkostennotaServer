import multer from "multer";

export const MAX_TICKET_PHOTOS = 8;

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: MAX_TICKET_PHOTOS,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_TYPES.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error("Alleen jpg, png, webp of heic zijn toegelaten."));
  },
});

const collectFiles = (req) => {
  const files = [];
  if (Array.isArray(req.files)) {
    files.push(...req.files);
  } else if (req.files && typeof req.files === "object") {
    files.push(...(req.files.fotos || []), ...(req.files.foto || []));
  }
  if (req.file) files.push(req.file);
  return files;
};

export const uploadTicket = (req, res, next) => {
  upload.fields([
    { name: "fotos", maxCount: MAX_TICKET_PHOTOS },
    { name: "foto", maxCount: MAX_TICKET_PHOTOS },
  ])(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "Elke foto mag maximaal 8 MB zijn." });
      }
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_COUNT") {
        return res
          .status(400)
          .json({ message: `Maximum ${MAX_TICKET_PHOTOS} foto's per onkost.` });
      }
      return res.status(400).json({ message: err.message || "Ongeldige foto." });
    }

    req.ticketFiles = collectFiles(req);
    if (req.ticketFiles.length > MAX_TICKET_PHOTOS) {
      return res
        .status(400)
        .json({ message: `Maximum ${MAX_TICKET_PHOTOS} foto's per onkost.` });
    }

    next();
  });
};
