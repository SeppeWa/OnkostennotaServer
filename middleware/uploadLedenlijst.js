import multer from "multer";

const ALLOWED_TYPES = new Set([
  "application/vnd.ms-excel",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  "application/octet-stream",
]);

const ALLOWED_EXT = /\.(xlsx|xlsm|xls|xlsb)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const okType = ALLOWED_TYPES.has(file.mimetype);
    const okName = ALLOWED_EXT.test(file.originalname || "");
    if (okType || okName) {
      cb(null, true);
      return;
    }
    cb(new Error("Alleen Excel-bestanden (.xlsx of .xlsm) zijn toegelaten."));
  },
});

export const uploadLedenlijst = (req, res, next) => {
  upload.single("bestand")(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return res
          .status(400)
          .json({ message: "De Excel mag maximaal 15 MB zijn." });
      }
      return res.status(400).json({ message: err.message || "Ongeldig bestand." });
    }
    next();
  });
};
