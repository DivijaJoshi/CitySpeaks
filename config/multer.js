import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs';
import AppError from '../utils/AppError.js';
import { dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const upload_dir = path.join(__dirname, '..', 'uploads');

//create folder if doesn't exist
if (!fs.existsSync(upload_dir)) fs.mkdirSync(upload_dir);

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, upload_dir);
    },
    filename: function (req, file, cb) {
        cb(null, `${uuidv4()}${path.extname(file.originalname)}`);
    },
});

function fileFilter(req, file, cb) {
    // Accept only images
    const allowed = ['image/jpeg', 'image/png', 'image/jpg'];
    if (allowed.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new AppError('Only JPG, JPEG and PNG files are allowed', 400), false);
    }
}

export const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB
        files: 3, // Maximum number of files
    },
});
